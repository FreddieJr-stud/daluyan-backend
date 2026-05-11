"""Ridership data ingestion and segment enrichment.

Phase 1: Parse Excel → DuckDB `ridership` table.
Phase 2: Join ridership events to segments → `segment_ridership` table.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, time
from pathlib import Path

import duckdb
import openpyxl
import polars as pl

logger = logging.getLogger(__name__)

MAX_PASSENGER_CAPACITY = 40  # Dalary rated capacity (excluding crew)


# ---------------------------------------------------------------------------
# Phase 1 – Parsing & ingestion
# ---------------------------------------------------------------------------

# Station orders for Total-only distribution
_DOWNSTREAM_STATIONS = ["Guadalupe", "Hulo", "Lambingan", "PUP", "Quinta", "Escolta"]
_UPSTREAM_STATIONS = list(reversed(_DOWNSTREAM_STATIONS))
_STATION_ORD = {s: i for i, s in enumerate(_DOWNSTREAM_STATIONS)}
_TOTAL_ONLY_SHEET = "Total only (Jan 14 - Feb 26)"

_EMPTY_SCHEMA = {
    "date": pl.Date,
    "trip_time": pl.Time,
    "station": pl.Utf8,
    "latitude": pl.Float64,
    "longitude": pl.Float64,
    "loading": pl.Int32,
    "unloading": pl.Int32,
}


def parse_ridership_excel(path: Path) -> pl.DataFrame:
    """Parse the ridership Excel workbook (Summarized + Total-only sheets).

    Returns a DataFrame with columns:
        date (date), trip_time (time), station (str),
        latitude (float | None), longitude (float | None),
        loading (int), unloading (int)

    The Summarized sheet provides per-station detail for 29 days.
    The Total-only sheet provides daily direction totals for 30 additional days,
    which are distributed across stations using the average boarding pattern
    from the Summarized data.

    Raises ValueError if the Summarized sheet is missing.
    """
    wb = openpyxl.load_workbook(path, data_only=True)

    summarized = _parse_summarized_sheet(wb)
    total_only = _parse_total_only_sheet(wb, summarized)

    if total_only is not None and not total_only.is_empty():
        return pl.concat([summarized, total_only]).sort(["date", "trip_time"])
    return summarized


def _parse_summarized_sheet(wb: openpyxl.Workbook) -> pl.DataFrame:
    """Parse the Summarized sheet into per-station ridership events."""
    if "Summarized" not in wb.sheetnames:
        raise ValueError("No 'Summarized' sheet found in workbook")

    ws = wb["Summarized"]
    records: list[dict] = []

    for row in ws.iter_rows(min_row=2, values_only=True):  # skip header
        if row[0] is None:
            continue

        date_val, time_val, station, lat, lon, loading, unloading = row[:7]

        # --- date ---
        if isinstance(date_val, datetime):
            d: date = date_val.date()
        elif isinstance(date_val, date):
            d = date_val
        else:
            continue

        # Fix data-entry error: the crew logged Nov/Dec dates with year 2026
        # instead of 2025.  The ferry's data collection started in Nov 2025,
        # so any Nov or Dec date in 2026 is off-by-one.
        if d.year == 2026 and d.month >= 11:
            d = d.replace(year=2025)

        # --- time ---
        if not isinstance(time_val, time):
            continue

        # --- station ---
        if not station or not isinstance(station, str):
            continue

        records.append(
            {
                "date": d,
                "trip_time": time_val,
                "station": station.strip(),
                "latitude": float(lat) if lat is not None else None,
                "longitude": float(lon) if lon is not None else None,
                "loading": int(loading) if loading else 0,
                "unloading": int(unloading) if unloading else 0,
            }
        )

    if not records:
        return pl.DataFrame(schema=_EMPTY_SCHEMA)

    return pl.DataFrame(records).sort(["date", "trip_time"])


def _parse_total_only_sheet(
    wb: openpyxl.Workbook, summarized: pl.DataFrame
) -> pl.DataFrame | None:
    """Parse the Total-only sheet and generate synthetic per-station events.

    Distributes daily direction totals across stations using the average
    boarding/alighting pattern computed from the Summarized data.
    Synthetic trip_times are assigned (08:00+ downstream, 09:00+ upstream,
    10 min spacing per station).
    """
    if _TOTAL_ONLY_SHEET not in wb.sheetnames:
        logger.info("No '%s' sheet found — skipping", _TOTAL_ONLY_SHEET)
        return None

    if summarized.is_empty():
        logger.warning("No Summarized data to compute distributions — skipping Total-only")
        return None

    dist = _compute_distributions(summarized)
    ws = wb[_TOTAL_ONLY_SHEET]
    records: list[dict] = []

    for row in ws.iter_rows(values_only=True):
        d = row[0]
        if d is None or not hasattr(d, "strftime"):
            continue
        if isinstance(d, datetime):
            d = d.date()
        elif not isinstance(d, date):
            continue

        ds_total = float(row[1] or 0)
        us_total = float(row[2] or 0)

        # Downstream events (synthetic times starting at 08:00)
        for i, station in enumerate(_DOWNSTREAM_STATIONS):
            b_frac, a_frac = dist["downstream"].get(station, (0.0, 0.0))
            records.append({
                "date": d,
                "trip_time": _offset_time(8, 0, i * 10),
                "station": station,
                "latitude": None,
                "longitude": None,
                "loading": round(ds_total * b_frac),
                "unloading": round(ds_total * a_frac),
            })

        # Upstream events (synthetic times starting at 09:00)
        for i, station in enumerate(_UPSTREAM_STATIONS):
            b_frac, a_frac = dist["upstream"].get(station, (0.0, 0.0))
            records.append({
                "date": d,
                "trip_time": _offset_time(9, 0, i * 10),
                "station": station,
                "latitude": None,
                "longitude": None,
                "loading": round(us_total * b_frac),
                "unloading": round(us_total * a_frac),
            })

    if not records:
        return None

    logger.info("Total-only sheet: generated %d synthetic events", len(records))
    return pl.DataFrame(records).sort(["date", "trip_time"])


def _offset_time(hour: int, minute: int, offset_min: int) -> time:
    """Create a time object offset by the given minutes."""
    total_min = hour * 60 + minute + offset_min
    return time(total_min // 60, total_min % 60)


def _compute_distributions(
    df: pl.DataFrame,
) -> dict[str, dict[str, tuple[float, float]]]:
    """Compute per-station boarding/alighting fractions per direction.

    Infers direction from station visit order within each day:
    increasing station order = downstream, decreasing = upstream.
    """
    ds_board: dict[str, float] = {s: 0.0 for s in _DOWNSTREAM_STATIONS}
    ds_alight: dict[str, float] = {s: 0.0 for s in _DOWNSTREAM_STATIONS}
    us_board: dict[str, float] = {s: 0.0 for s in _DOWNSTREAM_STATIONS}
    us_alight: dict[str, float] = {s: 0.0 for s in _DOWNSTREAM_STATIONS}

    for d in df["date"].unique().sort().to_list():
        day = df.filter(pl.col("date") == d).sort("trip_time")

        prev_ord: int | None = None
        direction = "downstream"

        for ev in day.iter_rows(named=True):
            station = ev["station"]
            if station not in _STATION_ORD:
                continue

            curr_ord = _STATION_ORD[station]
            if prev_ord is not None:
                if curr_ord < prev_ord:
                    direction = "upstream"
                elif curr_ord > prev_ord:
                    direction = "downstream"

            loading = ev["loading"]
            unloading = ev["unloading"]

            if direction == "downstream":
                ds_board[station] += loading
                ds_alight[station] += unloading
            else:
                us_board[station] += loading
                us_alight[station] += unloading

            prev_ord = curr_ord

    result: dict[str, dict[str, tuple[float, float]]] = {
        "downstream": {},
        "upstream": {},
    }

    ds_b_total = sum(ds_board.values()) or 1.0
    ds_a_total = sum(ds_alight.values()) or 1.0
    us_b_total = sum(us_board.values()) or 1.0
    us_a_total = sum(us_alight.values()) or 1.0

    for s in _DOWNSTREAM_STATIONS:
        result["downstream"][s] = (
            ds_board[s] / ds_b_total,
            ds_alight[s] / ds_a_total,
        )
        result["upstream"][s] = (
            us_board[s] / us_b_total,
            us_alight[s] / us_a_total,
        )

    return result


def compute_pob(df: pl.DataFrame) -> pl.DataFrame:
    """Compute *passengers_on_board* for every ridership event.

    POB is tracked per calendar day in chronological order.
    At each station stop: passengers alight first, then new ones board.
    The result is clamped to [0, MAX_PASSENGER_CAPACITY] to absorb minor
    data-entry errors in the human-recorded sheets.

    Returns the input DataFrame with an added `passengers_on_board` column.
    """
    if df.is_empty():
        return df.with_columns(pl.lit(0).cast(pl.Int32).alias("passengers_on_board"))

    all_dates = df.get_column("date").unique().sort()
    results: list[pl.DataFrame] = []

    for d in all_dates.to_list():
        group = df.filter(pl.col("date") == d).sort("trip_time")
        pob = 0
        pob_values: list[int] = []

        for row in group.iter_rows(named=True):
            pob = pob - row["unloading"] + row["loading"]
            pob = max(0, min(MAX_PASSENGER_CAPACITY, pob))
            pob_values.append(pob)

        results.append(
            group.with_columns(
                pl.Series("passengers_on_board", pob_values, dtype=pl.Int32)
            )
        )

    return pl.concat(results).sort(["date", "trip_time"])


# ---------------------------------------------------------------------------
# DuckDB helpers (called by storage._init_schema and here)
# ---------------------------------------------------------------------------


def ensure_ridership_tables(db: duckdb.DuckDBPyConnection) -> None:
    """Create ridership tables in DuckDB if they do not already exist."""
    db.execute("""
        CREATE TABLE IF NOT EXISTS ridership (
            date         DATE    NOT NULL,
            trip_time    TIME    NOT NULL,
            station      VARCHAR NOT NULL,
            latitude     DOUBLE,
            longitude    DOUBLE,
            loading      INTEGER NOT NULL DEFAULT 0,
            unloading    INTEGER NOT NULL DEFAULT 0,
            passengers_on_board INTEGER,
            PRIMARY KEY (date, trip_time, station)
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS segment_ridership (
            segment_id          VARCHAR PRIMARY KEY,
            passengers_on_board INTEGER,
            passengers_boarded  INTEGER,
            passengers_alighted INTEGER,
            passenger_load_ratio DOUBLE
        )
    """)


def ingest_ridership(db: duckdb.DuckDBPyConnection, df: pl.DataFrame) -> int:
    """Upsert ridership events into the `ridership` table.

    Idempotent: running twice on the same data produces the same result.
    Returns the number of rows inserted/replaced.
    """
    ensure_ridership_tables(db)

    if df.is_empty():
        return 0

    count = 0
    for row in df.iter_rows(named=True):
        db.execute(
            """
            INSERT OR REPLACE INTO ridership
              (date, trip_time, station, latitude, longitude,
               loading, unloading, passengers_on_board)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                row["date"],
                row["trip_time"],
                row["station"],
                row.get("latitude"),
                row.get("longitude"),
                row["loading"],
                row["unloading"],
                row.get("passengers_on_board"),
            ],
        )
        count += 1

    logger.info("Ridership: inserted/replaced %d events", count)
    return count


# ---------------------------------------------------------------------------
# Phase 2 – Segment enrichment
# ---------------------------------------------------------------------------

_MATCH_WINDOW_SECONDS = 5400  # 90 minutes — generous for human-logged times


def enrich_segments_with_ridership(db: duckdb.DuckDBPyConnection) -> int:
    """Populate `segment_ridership` by joining segments to ridership events.

    For each segment, finds the ridership event at the *departure station*
    whose recorded time is closest to the segment's departure_time (within
    90 minutes). The `passengers_on_board` from that event reflects how many
    passengers were on the ferry when it left that stop.

    Similarly, `passengers_alighted` is pulled from the closest event at the
    *arrival station* near arrival_time.

    Returns the number of segments that were successfully matched.
    """
    ensure_ridership_tables(db)

    segs = db.execute(
        """SELECT segment_id, departure_station, arrival_station,
                  departure_time, arrival_time
           FROM segments"""
    ).fetchall()

    if not segs:
        logger.info("Ridership enrichment: no segments found, skipping")
        return 0

    ridership_rows = db.execute(
        """SELECT date, trip_time, station,
                  loading, unloading, passengers_on_board
           FROM ridership"""
    ).fetchall()

    if not ridership_rows:
        logger.info("Ridership enrichment: no ridership data, skipping")
        return 0

    # Build lookup: (date, station) → list of (trip_time, loading, unloading, pob)
    lookup: dict[tuple, list[tuple]] = {}
    for r_date, r_time, r_station, r_load, r_unload, r_pob in ridership_rows:
        key = (r_date, r_station)
        lookup.setdefault(key, []).append((r_time, r_load, r_unload, r_pob))

    enriched = 0

    for seg_id, dep_stn, arr_stn, dep_ts, arr_ts in segs:
        if dep_ts is None:
            continue

        dep_dt = _to_datetime(dep_ts)
        if dep_dt is None:
            continue

        seg_date = dep_dt.date()
        dep_time = dep_dt.time()

        pob = _closest_pob(lookup, seg_date, dep_stn, dep_time)
        boarded = _closest_loading(lookup, seg_date, dep_stn, dep_time)
        alighted: int | None = None

        if arr_ts is not None:
            arr_dt = _to_datetime(arr_ts)
            if arr_dt is not None:
                alighted = _closest_unloading(lookup, seg_date, arr_stn, arr_dt.time())

        load_ratio = (pob / MAX_PASSENGER_CAPACITY) if pob is not None else None

        db.execute(
            """
            INSERT OR REPLACE INTO segment_ridership
              (segment_id, passengers_on_board, passengers_boarded,
               passengers_alighted, passenger_load_ratio)
            VALUES (?, ?, ?, ?, ?)
            """,
            [seg_id, pob, boarded, alighted, load_ratio],
        )

        if pob is not None:
            enriched += 1

    logger.info("Ridership enrichment: matched %d / %d segments", enriched, len(segs))
    return enriched


# ---------------------------------------------------------------------------
# Private helpers
# ---------------------------------------------------------------------------


def _to_datetime(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value)
        except ValueError:
            return None
    return None


def _time_diff_seconds(t1: time, t2: time) -> float:
    """Absolute difference between two time objects in seconds (same day)."""
    d1 = datetime(2000, 1, 1, t1.hour, t1.minute, t1.second)
    d2 = datetime(2000, 1, 1, t2.hour, t2.minute, t2.second)
    return abs((d1 - d2).total_seconds())


def _best_event(
    lookup: dict[tuple, list[tuple]],
    seg_date: date,
    station: str,
    ref_time: time,
) -> tuple | None:
    """Return the ridership event at (seg_date, station) closest to ref_time
    within _MATCH_WINDOW_SECONDS, or None."""
    events = lookup.get((seg_date, station), [])
    if not events:
        return None
    best = min(events, key=lambda e: _time_diff_seconds(e[0], ref_time))
    if _time_diff_seconds(best[0], ref_time) <= _MATCH_WINDOW_SECONDS:
        return best
    return None


def _closest_pob(
    lookup: dict, seg_date: date, station: str, ref_time: time
) -> int | None:
    ev = _best_event(lookup, seg_date, station, ref_time)
    return ev[3] if ev is not None else None  # pob is index 3


def _closest_loading(
    lookup: dict, seg_date: date, station: str, ref_time: time
) -> int | None:
    ev = _best_event(lookup, seg_date, station, ref_time)
    return ev[1] if ev is not None else None  # loading is index 1


def _closest_unloading(
    lookup: dict, seg_date: date, station: str, ref_time: time
) -> int | None:
    ev = _best_event(lookup, seg_date, station, ref_time)
    return ev[2] if ev is not None else None  # unloading is index 2
