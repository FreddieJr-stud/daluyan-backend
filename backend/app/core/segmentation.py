"""Auto-segmentation engine using GPS geofencing and speed thresholds.

Implements a finite state machine (FSM) that detects individual trip segments
from continuous 1 Hz telemetry data logged by M/B Dalaray's onboard data logger.

State Machine Overview
----------------------
The ferry transitions through five states:

    DOCKED ──(speed > 2 kn in geofence)──> DEPARTING
    DEPARTING ──(left geofence)──> IN_TRANSIT
    IN_TRANSIT ──(entered new geofence OR returned to departure)──> ARRIVING
    ARRIVING ──(speed < 3 kn for > 3 s, OR heading reversal >= 90°)──> DOCKED
    IN_TRANSIT ──(speed < 1 kn for > 60 s outside geofence)──> STOPPED_MIDROUTE

Fix History (Mar 6-7, 2026, commits 035e06e, ccb7904)
------------------------------------------------------
The original state machine missed quick turnarounds because it required:
  - Speed < 1 kn (nearly stationary) to detect arrival
  - 30 s dwell inside a station geofence
  - No return-to-departure tracking (round trips counted as one segment)

This was fixed by:
  1. Relaxing arrival speed threshold: 1.0 kn -> 3.0 kn
  2. Reducing dwell time: 30 s -> 3 s (quick turnarounds complete in seconds)
  3. Adding heading reversal detection (>= 90° change = turnaround)
  4. Adding visited_other_station flag for return-to-departure trips

Result: 727 -> 861 segments (+18.4%), later 946 with new data (907 usable).
See TRAINING_LOG.md "Trip Segmentation Fix (Mar 6-7, 2026)" for full details.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum

import polars as pl

from app.core.stations import (
    STATION_BY_NAME,
    STATIONS,
    Station,
    classify_direction,
    haversine_m,
    station_within_geofence,
)


class FerryState(str, Enum):
    DOCKED = "docked"
    DEPARTING = "departing"
    IN_TRANSIT = "in_transit"
    ARRIVING = "arriving"
    STOPPED_MIDROUTE = "stopped_midroute"


# ── Thresholds ──────────────────────────────────────────────────────────
# These values were tuned against 162 operational CSVs (85 dates) and
# manually verified on the four highest-change dates (Oct 28, Nov 5/11/12).
#
SPEED_MOVING_KN = 2.0       # Above this = ferry is underway (triggers DEPARTING)
SPEED_STOPPED_KN = 1.0      # Below this = ferry is stationary (DOCKED / STOPPED_MIDROUTE)
SPEED_ARRIVING_KN = 3.0     # Arrival speed — ferry slowing in a geofence counts as arriving.
                             # Was 1.0 kn before fix; raised to 3.0 because the ferry often
                             # slows to ~2-3 kn at a station, reverses, and departs without
                             # fully stopping. (Mar 7, 2026)
DOCKED_DWELL_S = 30.0       # Unused legacy constant (kept for reference). The old state
                             # machine required 30 s of near-zero speed to confirm arrival,
                             # which missed all quick turnarounds.
ARRIVING_DWELL_S = 3.0      # Dwell time inside a station geofence to confirm arrival.
                             # Reduced from 30 s -> 3 s because quick turnarounds at
                             # intermediate stations complete in seconds. (Mar 7, 2026)
MIDROUTE_STOP_S = 60.0      # Time stopped outside any geofence before entering STOPPED_MIDROUTE
HEADING_REVERSAL_DEG = 90.0  # Heading change threshold for turnaround detection.
                              # Added Mar 7, 2026. If the ferry's heading changes >= 90°
                              # while inside a station geofence, that indicates a turnaround
                              # — the trip is complete even without a full speed/dwell stop.


@dataclass
class TripSegment:
    """A single detected trip between two stations."""

    segment_id: str
    departure_station: str
    arrival_station: str
    direction: str
    departure_time: datetime | None = None
    arrival_time: datetime | None = None
    row_start: int = 0
    row_end: int = 0
    intermediate_stops: list[str] = field(default_factory=list)


def _compute_station_distances(df: pl.DataFrame) -> pl.DataFrame:
    """Add columns for distance to each station and nearest station info."""
    lats = df["latitude"].to_list()
    lons = df["longitude"].to_list()

    nearest_names = []
    nearest_dists = []
    in_geofence = []

    for lat, lon in zip(lats, lons):
        best_name = ""
        best_dist = float("inf")

        for station in STATIONS:
            dist = haversine_m(lat, lon, station.latitude, station.longitude)
            if dist < best_dist:
                best_dist = dist
                best_name = station.name

        nearest_names.append(best_name)
        nearest_dists.append(best_dist)

        stn = station_within_geofence(lat, lon)
        in_geofence.append(stn.name if stn else "")

    return df.with_columns(
        pl.Series("nearest_station", nearest_names),
        pl.Series("nearest_station_dist_m", nearest_dists),
        pl.Series("in_geofence", in_geofence),
    )


def _heading_diff(h1: float, h2: float) -> float:
    """Compute the absolute angular difference between two headings (0-180)."""
    diff = abs(h1 - h2) % 360
    return min(diff, 360 - diff)


def _complete_trip(
    departure_station: str,
    arrival_station: str,
    departure_time: datetime | None,
    arrival_time: datetime,
    departure_row: int,
    arrival_row: int,
    segment_counter: int,
) -> TripSegment:
    """Create a TripSegment with proper direction classification."""
    dep_stn = STATION_BY_NAME.get(departure_station)
    arr_stn = STATION_BY_NAME.get(arrival_station)

    direction = "unknown"
    if dep_stn and arr_stn:
        direction = classify_direction(dep_stn, arr_stn)

    return TripSegment(
        segment_id=f"trip_{segment_counter:03d}",
        departure_station=departure_station,
        arrival_station=arrival_station,
        direction=direction,
        departure_time=departure_time,
        arrival_time=arrival_time,
        row_start=departure_row,
        row_end=arrival_row,
    )


def segment_trips(df: pl.DataFrame) -> list[TripSegment]:
    """Detect trip segments from a time-sorted telemetry DataFrame.

    Implements a state machine:
      DOCKED → DEPARTING (speed > 2kn while inside geofence)
      DEPARTING → IN_TRANSIT (left geofence)
      IN_TRANSIT → ARRIVING (entered a new geofence, or returned to departure
                              after visiting another station)
      ARRIVING → DOCKED (speed < 3kn in geofence for > 3s, OR heading reversal)
      IN_TRANSIT → STOPPED_MIDROUTE (speed < 1kn for > 60s outside geofence)
    """
    if df.is_empty():
        return []

    # Ensure sorted by timestamp
    df = df.sort("timestamp")

    # Add station distance info
    df = _compute_station_distances(df)

    speeds = df["speed_over_ground"].to_list()
    timestamps = df["timestamp"].to_list()
    geofences = df["in_geofence"].to_list()
    headings = df["heading"].to_list() if "heading" in df.columns else [0.0] * len(speeds)

    state = FerryState.DOCKED
    segments: list[TripSegment] = []
    segment_counter = 0

    # ── Trip tracking state ────────────────────────────────────────────
    departure_station: str = ""
    departure_time: datetime | None = None
    departure_row: int = 0
    last_geofence: str = ""             # most recent geofence the ferry was in
    stopped_since: datetime | None = None
    visited_other_station: bool = False  # True once the ferry enters a geofence that
                                         # is NOT the departure station. This enables
                                         # return-to-departure detection: the ferry can
                                         # "arrive" back at its departure station only if
                                         # it visited another station first (prevents
                                         # false triggers when loitering near departure).
                                         # Added Mar 7, 2026.
    arriving_entry_heading: float = 0.0  # Heading when entering ARRIVING state, used
                                         # to detect heading reversals (turnarounds).
                                         # Added Mar 7, 2026.

    # Initialize: find initial station
    if geofences[0]:
        last_geofence = geofences[0]
        departure_station = geofences[0]

    for i in range(len(speeds)):
        speed = speeds[i]
        ts = timestamps[i]
        gf = geofences[i]
        heading = headings[i]

        if state == FerryState.DOCKED:
            if speed >= SPEED_MOVING_KN:
                # Ferry starting to move
                if gf:
                    departure_station = gf
                    departure_time = ts
                    departure_row = i
                    state = FerryState.DEPARTING
                    visited_other_station = False
                else:
                    # Moving but not in a geofence — treat as already in transit
                    departure_station = last_geofence or "unknown"
                    departure_time = ts
                    departure_row = i
                    state = FerryState.IN_TRANSIT
                    visited_other_station = False
            if gf:
                last_geofence = gf

        elif state == FerryState.DEPARTING:
            if not gf:
                # Left the geofence — now in transit
                state = FerryState.IN_TRANSIT
                stopped_since = None
            elif speed < SPEED_STOPPED_KN:
                # Stopped again before leaving — back to docked
                state = FerryState.DOCKED
                if gf:
                    last_geofence = gf

        elif state == FerryState.IN_TRANSIT:
            # ── Arrival detection (two valid conditions) ────────────
            can_arrive = False
            if gf and gf != departure_station:
                # Case 1: Entered a DIFFERENT station's geofence — standard arrival
                can_arrive = True
                visited_other_station = True
            elif gf and gf == departure_station and visited_other_station:
                # Case 2: Returned to DEPARTURE station after visiting another.
                # Without visited_other_station guard, the ferry would falsely
                # "arrive" every time it loitered near its departure geofence.
                # This was added Mar 7, 2026 to handle round-trip detection
                # (e.g., Napindan -> Escolta -> Napindan = two trips, not one).
                can_arrive = True

            if can_arrive:
                state = FerryState.ARRIVING
                stopped_since = None
                # Record heading at entry for turnaround detection
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif speed < SPEED_STOPPED_KN:
                # Might be stopping mid-route
                if stopped_since is None:
                    stopped_since = ts
                else:
                    elapsed = (ts - stopped_since).total_seconds()
                    if elapsed >= MIDROUTE_STOP_S:
                        state = FerryState.STOPPED_MIDROUTE
            else:
                stopped_since = None

        elif state == FerryState.ARRIVING:
            # ── Trip completion: two independent triggers ───────────
            # 1. Speed-dwell: speed < 3 kn in geofence for > 3 s
            # 2. Heading reversal: heading changed >= 90° from entry heading
            # Either one completes the trip. The heading reversal path was
            # added Mar 7, 2026 for turnarounds where the ferry never fully
            # slows down — it enters a geofence, reverses, and accelerates
            # away in under 3 seconds.
            heading_reversed = False
            if (speed > 0.5 and arriving_entry_heading > 0
                    and _heading_diff(heading, arriving_entry_heading) >= HEADING_REVERSAL_DEG):
                heading_reversed = True

            if gf and speed < SPEED_ARRIVING_KN:
                if stopped_since is None:
                    stopped_since = ts
                else:
                    elapsed = (ts - stopped_since).total_seconds()
                    if elapsed >= ARRIVING_DWELL_S:
                        # Trip complete (speed-dwell trigger)
                        segment_counter += 1
                        segments.append(_complete_trip(
                            departure_station, gf, departure_time, ts,
                            departure_row, i, segment_counter,
                        ))

                        # Reset for next trip
                        state = FerryState.DOCKED
                        departure_station = gf
                        last_geofence = gf
                        stopped_since = None
                        visited_other_station = False
            elif heading_reversed and gf:
                # Trip complete (heading reversal trigger — turnaround at station)
                segment_counter += 1
                segments.append(_complete_trip(
                    departure_station, gf, departure_time, ts,
                    departure_row, i, segment_counter,
                ))

                # Reset — ferry is now heading away from this station
                state = FerryState.DEPARTING
                departure_station = gf
                departure_time = ts
                departure_row = i
                last_geofence = gf
                stopped_since = None
                visited_other_station = False
            elif not gf:
                # Left the geofence without stopping — back to transit
                state = FerryState.IN_TRANSIT
                stopped_since = None

        elif state == FerryState.STOPPED_MIDROUTE:
            if speed >= SPEED_MOVING_KN:
                # Resumed moving
                state = FerryState.IN_TRANSIT
                stopped_since = None
            elif gf and gf != departure_station:
                # Drifted into a station geofence
                state = FerryState.ARRIVING
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif gf and gf == departure_station and visited_other_station:
                # Returned to departure station
                state = FerryState.ARRIVING
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0

    # Handle incomplete trip at end of data (ferry still in transit)
    if state in (FerryState.IN_TRANSIT, FerryState.ARRIVING, FerryState.DEPARTING) and departure_time:
        # Find the last known geofence
        arrival = geofences[-1] if geofences[-1] else "unknown"

        direction = "unknown"
        dep_stn = STATION_BY_NAME.get(departure_station)
        arr_stn = STATION_BY_NAME.get(arrival)
        if dep_stn and arr_stn:
            direction = classify_direction(dep_stn, arr_stn)

        segment_counter += 1
        segment = TripSegment(
            segment_id=f"trip_{segment_counter:03d}",
            departure_station=departure_station,
            arrival_station=arrival,
            direction=direction,
            departure_time=departure_time,
            arrival_time=timestamps[-1],
            row_start=departure_row,
            row_end=len(speeds) - 1,
        )
        segments.append(segment)

    return segments


def extract_segment_data(df: pl.DataFrame, segment: TripSegment) -> pl.DataFrame:
    """Extract the telemetry rows for a given trip segment."""
    return df.slice(segment.row_start, segment.row_end - segment.row_start + 1)
