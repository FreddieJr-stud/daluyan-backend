"""Debug script: compare old vs new segmentation on March data.

Usage:
  cd backend && source venv/Scripts/activate
  cd ..
  python debug_segmentation.py
"""

from __future__ import annotations

import sys
from datetime import datetime
from pathlib import Path

# Add backend to path so we can import app modules
sys.path.insert(0, str(Path(__file__).parent / "backend"))

from app.core.ingestion import ingest_csv
from app.core.stations import STATION_BY_NAME, STATIONS, classify_direction, haversine_m, station_within_geofence
from app.core.segmentation import segment_trips as segment_trips_old, _compute_station_distances, TripSegment, FerryState
from app.config import settings

import polars as pl

# ── New segmentation logic (the one that broke things) ──────────────────────

SPEED_MOVING_KN = 2.0
SPEED_STOPPED_KN = 1.0
SPEED_ARRIVING_KN = 3.0
ARRIVING_DWELL_S = 3.0
DOCKED_DWELL_S = 30.0
MIDROUTE_STOP_S = 60.0
HEADING_REVERSAL_DEG = 90.0


def _heading_diff(h1: float, h2: float) -> float:
    diff = abs(h1 - h2) % 360
    return min(diff, 360 - diff)


def segment_trips_new(df: pl.DataFrame, verbose: bool = False) -> list[TripSegment]:
    """New segmentation with debug output."""
    if df.is_empty():
        return []

    df = df.sort("timestamp")
    df = _compute_station_distances(df)

    speeds = df["speed_over_ground"].to_list()
    timestamps = df["timestamp"].to_list()
    geofences = df["in_geofence"].to_list()
    headings = df["heading"].to_list() if "heading" in df.columns else [0.0] * len(speeds)

    state = FerryState.DOCKED
    segments: list[TripSegment] = []
    segment_counter = 0

    departure_station: str = ""
    departure_time: datetime | None = None
    departure_row: int = 0
    last_geofence: str = ""
    stopped_since: datetime | None = None
    visited_other_station: bool = False
    arriving_entry_heading: float = 0.0

    if geofences[0]:
        last_geofence = geofences[0]
        departure_station = geofences[0]

    prev_state = state
    for i in range(len(speeds)):
        speed = speeds[i]
        ts = timestamps[i]
        gf = geofences[i]
        heading = headings[i]

        if state == FerryState.DOCKED:
            if speed >= SPEED_MOVING_KN:
                if gf:
                    departure_station = gf
                    departure_time = ts
                    departure_row = i
                    state = FerryState.DEPARTING
                    visited_other_station = False
                else:
                    departure_station = last_geofence or "unknown"
                    departure_time = ts
                    departure_row = i
                    state = FerryState.IN_TRANSIT
                    visited_other_station = False
            if gf:
                last_geofence = gf

        elif state == FerryState.DEPARTING:
            if not gf:
                state = FerryState.IN_TRANSIT
                stopped_since = None
            elif speed < SPEED_STOPPED_KN:
                state = FerryState.DOCKED
                if gf:
                    last_geofence = gf

        elif state == FerryState.IN_TRANSIT:
            can_arrive = False
            if gf and gf != departure_station:
                can_arrive = True
                visited_other_station = True
            elif gf and gf == departure_station and visited_other_station:
                can_arrive = True

            if can_arrive:
                state = FerryState.ARRIVING
                stopped_since = None
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif speed < SPEED_STOPPED_KN:
                if stopped_since is None:
                    stopped_since = ts
                else:
                    elapsed = (ts - stopped_since).total_seconds()
                    if elapsed >= MIDROUTE_STOP_S:
                        state = FerryState.STOPPED_MIDROUTE
            else:
                stopped_since = None

        elif state == FerryState.ARRIVING:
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
                        segment_counter += 1
                        dep_stn = STATION_BY_NAME.get(departure_station)
                        arr_stn = STATION_BY_NAME.get(gf)
                        direction = classify_direction(dep_stn, arr_stn) if dep_stn and arr_stn else "unknown"
                        seg = TripSegment(
                            segment_id=f"trip_{segment_counter:03d}",
                            departure_station=departure_station,
                            arrival_station=gf,
                            direction=direction,
                            departure_time=departure_time,
                            arrival_time=ts,
                            row_start=departure_row,
                            row_end=i,
                        )
                        segments.append(seg)
                        if verbose:
                            print(f"  [NEW] TRIP {seg.segment_id}: {seg.departure_station} -> {seg.arrival_station} ({direction}) via DWELL")

                        state = FerryState.DOCKED
                        departure_station = gf
                        last_geofence = gf
                        stopped_since = None
                        visited_other_station = False
            elif heading_reversed and gf:
                segment_counter += 1
                dep_stn = STATION_BY_NAME.get(departure_station)
                arr_stn = STATION_BY_NAME.get(gf)
                direction = classify_direction(dep_stn, arr_stn) if dep_stn and arr_stn else "unknown"
                seg = TripSegment(
                    segment_id=f"trip_{segment_counter:03d}",
                    departure_station=departure_station,
                    arrival_station=gf,
                    direction=direction,
                    departure_time=departure_time,
                    arrival_time=ts,
                    row_start=departure_row,
                    row_end=i,
                )
                segments.append(seg)
                if verbose:
                    hdiff = _heading_diff(heading, arriving_entry_heading)
                    print(f"  [NEW] TRIP {seg.segment_id}: {seg.departure_station} -> {seg.arrival_station} ({direction}) via HEADING REVERSAL (diff={hdiff:.0f}°)")

                state = FerryState.DEPARTING
                departure_station = gf
                departure_time = ts
                departure_row = i
                last_geofence = gf
                stopped_since = None
                visited_other_station = False
            elif not gf:
                state = FerryState.IN_TRANSIT
                stopped_since = None

        elif state == FerryState.STOPPED_MIDROUTE:
            if speed >= SPEED_MOVING_KN:
                state = FerryState.IN_TRANSIT
                stopped_since = None
            elif gf and gf != departure_station:
                state = FerryState.ARRIVING
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif gf and gf == departure_station and visited_other_station:
                state = FerryState.ARRIVING
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0

        if verbose and state != prev_state:
            extra = f" gf={gf}" if gf else ""
            print(f"  row {i:6d} | {ts} | spd={speed:5.1f} hdg={heading:5.1f} | {prev_state.value:>16} -> {state.value:<16}{extra}")
        prev_state = state

    # Handle incomplete trip at end
    if state in (FerryState.IN_TRANSIT, FerryState.ARRIVING, FerryState.DEPARTING) and departure_time:
        arrival = geofences[-1] if geofences[-1] else "unknown"
        dep_stn = STATION_BY_NAME.get(departure_station)
        arr_stn = STATION_BY_NAME.get(arrival)
        direction = classify_direction(dep_stn, arr_stn) if dep_stn and arr_stn else "unknown"
        segment_counter += 1
        seg = TripSegment(
            segment_id=f"trip_{segment_counter:03d}",
            departure_station=departure_station,
            arrival_station=arrival,
            direction=direction,
            departure_time=departure_time,
            arrival_time=timestamps[-1],
            row_start=departure_row,
            row_end=len(speeds) - 1,
        )
        segments.append(seg)
        if verbose:
            print(f"  [NEW] TRIP {seg.segment_id}: {seg.departure_station} -> {seg.arrival_station} (INCOMPLETE)")

    return segments


# ── Main ────────────────────────────────────────────────────────────────────

def main():
    raw_dir = settings.raw_dir
    march_dir = Path(__file__).parent / "march_data"

    # Find March operational CSVs
    if march_dir.exists():
        csv_files = sorted(march_dir.glob("*.csv"))
    else:
        csv_files = sorted(raw_dir.glob("202603*.csv"))

    csv_files = [f for f in csv_files if "_off" not in f.name]

    if not csv_files:
        print("No March CSV files found!")
        return

    # Group by date
    from collections import defaultdict
    date_files: dict[str, list[Path]] = defaultdict(list)
    for f in csv_files:
        date = f"{f.name[:4]}-{f.name[4:6]}-{f.name[6:8]}"
        date_files[date].append(f)

    print(f"Found {len(csv_files)} files across {len(date_files)} dates\n")
    print("=" * 80)

    for date in sorted(date_files.keys()):
        files = date_files[date]
        print(f"\n{'=' * 80}")
        print(f"DATE: {date} ({len(files)} files: {', '.join(f.name for f in files)})")
        print("=" * 80)

        # Ingest and combine
        dfs = []
        for f in files:
            output = ingest_csv(f)
            if output.result.status == "success" and output.df is not None:
                print(f"  Ingested {f.name}: {len(output.df)} valid rows")
                dfs.append(output.df)
            else:
                print(f"  FAILED {f.name}: {output.result.error}")

        if not dfs:
            print("  No valid data for this date!")
            continue

        combined = pl.concat(dfs).sort("timestamp")
        print(f"  Combined: {len(combined)} rows, time range: {combined['timestamp'][0]} to {combined['timestamp'][-1]}")

        # Run OLD segmentation
        old_segs = segment_trips_old(combined)
        print(f"\n  OLD segmentation: {len(old_segs)} segments")
        for s in old_segs:
            print(f"    {s.segment_id}: {s.departure_station} -> {s.arrival_station} ({s.direction})")

        # Run NEW segmentation with verbose output
        print(f"\n  NEW segmentation (verbose):")
        new_segs = segment_trips_new(combined, verbose=True)
        print(f"  NEW segmentation: {len(new_segs)} segments")
        for s in new_segs:
            print(f"    {s.segment_id}: {s.departure_station} -> {s.arrival_station} ({s.direction})")

        # Summary
        diff = len(new_segs) - len(old_segs)
        status = "OK" if diff == 0 else f"DIFF: {diff:+d}"
        print(f"\n  >>> {status} (old={len(old_segs)}, new={len(new_segs)})")


if __name__ == "__main__":
    main()
