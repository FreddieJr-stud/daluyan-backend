"""Pipeline orchestrator — coordinates upload → ingestion → weather → segmentation → stats → storage."""

from __future__ import annotations

import logging
import re
import uuid
from pathlib import Path

import polars as pl

from app.config import settings
from app.core.ingestion import ingest_csv, combine_am_pm, IngestionOutput
from app.core.segmentation import segment_trips, TripSegment, extract_segment_data
from app.core.stations import station_within_geofence
from app.core.statistics import compute_all_stats, compute_daily_summary, compute_motion_state_energy
from app.core.storage import save_to_parquet, register_file, get_db, delete_date_data
from app.core.weather import fetch_and_store_weather, get_segment_weather
from app.models.statistics import (
    SegmentStatistics, DailySummary, MotionStateEnergy,
    SegmentComparisonRow, ComparisonResponse,
    SOCTimeseriesPoint, DateSOCTimeseries,
)
from app.models.telemetry import PipelineJob, PipelineStatus, IngestionResult
from app.models.weather import WeatherSummary, SegmentWeather

logger = logging.getLogger(__name__)

# In-memory job store (replace with Redis/DB for production)
_jobs: dict[str, PipelineJob] = {}

# In-memory cache of processed data (segment -> df, stats)
_segment_cache: dict[str, dict] = {}
_telemetry_cache: dict[str, pl.DataFrame] = {}
_stats_cache: dict[str, list[SegmentStatistics]] = {}
_daily_cache: dict[str, DailySummary] = {}
_weather_cache: dict[str, WeatherSummary | None] = {}


def rehydrate_caches() -> None:
    """Rebuild in-memory caches from persisted DuckDB data on server start.

    This allows the server to restart without losing access to previously
    processed data — no re-upload needed.
    """
    from app.core.storage import get_processed_dates

    dates = get_processed_dates()
    if not dates:
        logger.info("No processed dates found — skipping cache rehydration")
        return

    logger.info("Rehydrating caches for %d date(s): %s", len(dates), dates)

    db = get_db()
    for date in dates:
        try:
            # Query segments + statistics joined
            rows = db.execute(
                """SELECT s.segment_id, s.departure_station, s.arrival_station, s.direction,
                          st.distance_km, st.motor_energy_kwh, st.soc_energy_kwh,
                          st.hv_battery_energy_kwh, st.energy_economy_kwh_per_km,
                          st.avg_speed, st.min_speed, st.max_speed, st.mode_speed,
                          st.avg_power, st.min_power, st.max_power, st.mode_power,
                          st.avg_port_power, st.avg_stbd_power, st.duration_seconds,
                          st.first_soc, st.last_soc, st.first_hv_capacity, st.last_hv_capacity
                FROM segments s
                LEFT JOIN segment_statistics st ON s.segment_id = st.segment_id
                WHERE s.segment_id LIKE ?
                ORDER BY s.departure_time""",
                [f"{date}%"],
            ).fetchall()

            if not rows:
                continue

            columns = [desc[0] for desc in db.description]
            stats: list[SegmentStatistics] = []
            for row in rows:
                d = dict(zip(columns, row))
                # Strip date prefix from segment_id: "2026-02-09_trip_1" → "trip_1"
                full_id = d["segment_id"]
                short_id = full_id[len(date) + 1:] if full_id.startswith(date + "_") else full_id

                stats.append(SegmentStatistics(
                    segment_id=short_id,
                    departure_station=d["departure_station"] or "",
                    arrival_station=d["arrival_station"] or "",
                    direction=d["direction"] or "",
                    distance_km=d["distance_km"] or 0.0,
                    motor_energy_kwh=d["motor_energy_kwh"] or 0.0,
                    soc_energy_kwh=d["soc_energy_kwh"] or 0.0,
                    hv_battery_energy_kwh=d["hv_battery_energy_kwh"] or 0.0,
                    energy_economy_kwh_per_km=d["energy_economy_kwh_per_km"],
                    avg_speed=d["avg_speed"] or 0.0,
                    min_speed=d["min_speed"] or 0.0,
                    max_speed=d["max_speed"] or 0.0,
                    mode_speed=d["mode_speed"] or 0.0,
                    avg_power=d["avg_power"] or 0.0,
                    min_power=d["min_power"] or 0.0,
                    max_power=d["max_power"] or 0.0,
                    mode_power=d["mode_power"] or 0.0,
                    avg_port_power=d["avg_port_power"] or 0.0,
                    avg_stbd_power=d["avg_stbd_power"] or 0.0,
                    first_soc=d["first_soc"] or 0.0,
                    last_soc=d["last_soc"] or 0.0,
                    first_hv_capacity=d["first_hv_capacity"] or 0.0,
                    last_hv_capacity=d["last_hv_capacity"] or 0.0,
                    duration_seconds=d["duration_seconds"] or 0.0,
                ))

            _stats_cache[date] = stats
            _daily_cache[date] = compute_daily_summary(stats, date)
            logger.info("  %s: %d segments rehydrated", date, len(stats))

        except Exception as e:
            logger.warning("Failed to rehydrate date %s: %s", date, e)

    logger.info("Cache rehydration complete")


def create_job(filenames: list[str]) -> PipelineJob:
    job_id = str(uuid.uuid4())[:8]
    job = PipelineJob(job_id=job_id, filenames=filenames)
    _jobs[job_id] = job
    return job


def get_job(job_id: str) -> PipelineJob | None:
    return _jobs.get(job_id)


def _extract_date_period(filename: str) -> tuple[str, str]:
    """Extract date and period from filename like 20260209_PM.csv or 20251216_PM_off.csv."""
    match = re.match(r"(\d{8})_(AM|PM)(_off)?\.csv", filename, re.IGNORECASE)
    if match:
        raw_date = match.group(1)
        date = f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}"
        period = match.group(2).upper()
        return date, period
    return "", ""


def _is_off_file(filename: str) -> bool:
    """Return True if the filename is an off-data (charging) CSV."""
    return bool(re.search(r"_off\.csv$", filename, re.IGNORECASE))


def run_pipeline(job_id: str) -> None:
    """Run the full pipeline for a job. Called as a background task."""
    job = _jobs.get(job_id)
    if not job:
        return

    try:
        # Phase 0: Partition off-data vs operational files
        job.status = PipelineStatus.INGESTING
        job.message = "Reading and parsing CSV files..."
        job.progress = 0.05

        off_files = [f for f in job.filenames if _is_off_file(f)]
        operational_files = [f for f in job.filenames if not _is_off_file(f)]

        # Process off-data files via charging pipeline (skip weather/segmentation/stats)
        if off_files:
            from app.core.charging import ensure_charging_tables, ingest_charging_csv
            db = get_db()
            ensure_charging_tables(db)
            for i, filename in enumerate(off_files):
                filepath = settings.raw_dir / filename
                if not filepath.exists():
                    job.status = PipelineStatus.ERROR
                    job.error = f"File not found: {filename}"
                    return
                try:
                    result = ingest_charging_csv(filepath, db)
                    status = "success" if not result["error"] else "error"
                    job.results.append(IngestionResult(
                        status=status,
                        filename=filename,
                        row_count=result["telemetry_rows"],
                        error=result["error"],
                    ))
                except Exception as e:
                    logger.exception("Charging ingestion failed for %s", filename)
                    job.results.append(IngestionResult(
                        status="error",
                        filename=filename,
                        error=str(e),
                    ))
                job.progress = 0.05 + (0.05 * (i + 1) / len(off_files))

        # If no operational files, skip the rest of the pipeline
        if not operational_files:
            job.status = PipelineStatus.COMPLETE
            job.message = "Charging data imported!"
            job.progress = 1.0
            return

        # Phase 1: Ingestion (10-25%) — operational files only
        job.progress = 0.1

        outputs: list[IngestionOutput] = []
        for i, filename in enumerate(operational_files):
            filepath = settings.raw_dir / filename
            if not filepath.exists():
                job.status = PipelineStatus.ERROR
                job.error = f"File not found: {filename}"
                return

            output = ingest_csv(filepath)
            outputs.append(output)
            job.results.append(output.result)
            job.progress = 0.1 + (0.15 * (i + 1) / len(operational_files))

        # Check for AM/PM pairs and combine
        date_files: dict[str, dict[str, Path]] = {}
        for filename in operational_files:
            date, period = _extract_date_period(filename)
            if date:
                if date not in date_files:
                    date_files[date] = {}
                date_files[date][period] = settings.raw_dir / filename

        # Phase 2: Weather fetch (25-35%)
        job.status = PipelineStatus.FETCHING_WEATHER
        job.message = "Fetching weather data..."
        job.progress = 0.25

        # Collect unique dates from filenames
        import app.core.storage as storage_module
        unique_dates = set()
        for filename in operational_files:
            date, _ = _extract_date_period(filename)
            if date:
                unique_dates.add(date)

        # Clean up old data for dates being re-processed (prevents orphan rows)
        # Preserve weather data for dates that already have it to avoid redundant API calls
        dates_with_weather: set[str] = set()
        for date in sorted(unique_dates):
            if storage_module.has_weather(date):
                dates_with_weather.add(date)
            delete_date_data(date, keep_weather=date in dates_with_weather)
            # Also clear in-memory caches for this date
            _segment_cache.pop(date, None)
            _telemetry_cache.pop(date, None)
            _stats_cache.pop(date, None)
            _daily_cache.pop(date, None)
            _weather_cache.pop(date, None)
            kept = " (weather preserved)" if date in dates_with_weather else ""
            logger.info("Cleared existing data for %s (re-processing)%s", date, kept)

        for date in sorted(unique_dates):
            if date in dates_with_weather:
                # Weather already in DB — reload into cache without re-fetching
                from app.core.weather import _load_weather_from_db
                try:
                    _weather_cache[date] = _load_weather_from_db(date, storage_module)
                    logger.info("Weather reloaded from DB for %s (skipped API fetch)", date)
                except Exception as e:
                    logger.warning("Weather reload failed for %s, re-fetching: %s", date, e)
                    weather = fetch_and_store_weather(date, storage_module)
                    _weather_cache[date] = weather
            else:
                try:
                    weather = fetch_and_store_weather(date, storage_module)
                    _weather_cache[date] = weather
                    if weather:
                        logger.info("Weather fetched for %s", date)
                    else:
                        logger.warning("No weather data available for %s", date)
                except Exception as e:
                    logger.warning("Weather fetch failed for %s: %s", date, e)
                    _weather_cache[date] = None

        job.progress = 0.35

        # Phase 3: Segmentation (35-60%)
        job.status = PipelineStatus.SEGMENTING
        job.message = "Detecting trip segments..."
        job.progress = 0.35

        # Group successful outputs by date — auto-combine AM/PM pairs
        date_dfs: dict[str, list[tuple[pl.DataFrame, str, str, str]]] = {}  # date -> [(df, filename, date, period)]
        for output in outputs:
            if output.result.status != "success" or output.df is None:
                continue
            filename = output.result.filename
            date, period = _extract_date_period(filename)
            date_key = date or filename
            if date_key not in date_dfs:
                date_dfs[date_key] = []
            date_dfs[date_key].append((output.df, filename, date, period))

            # Register each individual file in DuckDB
            pq_path = save_to_parquet(output.df, filename)
            q = output.result.quality_report
            if q:
                register_file(
                    filename, date, period, pq_path,
                    q.total_rows, q.vessel_rows, q.valid_rows, q.gps_coverage_percent,
                )

        all_segments: dict[str, list[TripSegment]] = {}
        all_dfs: dict[str, pl.DataFrame] = {}

        for date_key, items in date_dfs.items():
            # Combine AM/PM DataFrames for the same date
            if len(items) > 1:
                combined_df = pl.concat([item[0] for item in items]).sort("timestamp")
                combined_filename = items[0][2] + "_FULL"  # e.g. "2026-02-09_FULL"
            else:
                combined_df = items[0][0]
                combined_filename = items[0][1]

            segments = segment_trips(combined_df)

            # Non-operating day: create a single idle segment so the date
            # still appears in the UI (for battery/charging monitoring).
            if not segments and len(combined_df) > 0:
                median_lat = combined_df["latitude"].median()
                median_lon = combined_df["longitude"].median()
                stn = station_within_geofence(median_lat, median_lon)
                idle_name = stn.name if stn else "unknown"
                segments = [TripSegment(
                    segment_id="trip_001",
                    departure_station=idle_name,
                    arrival_station=idle_name,
                    direction="idle",
                    departure_time=combined_df["timestamp"][0],
                    arrival_time=combined_df["timestamp"][-1],
                    row_start=0,
                    row_end=len(combined_df) - 1,
                )]
                logger.info("No trips for %s — created idle segment at %s", date_key, idle_name)

            all_segments[date_key] = segments
            all_dfs[date_key] = combined_df
            _telemetry_cache[date_key] = combined_df

            # Save segment metadata and per-segment parquet to DuckDB
            db = get_db()
            for seg in segments:
                seg_pq = settings.parquet_dir / f"{date_key}_{seg.segment_id}.parquet"
                seg_df = extract_segment_data(combined_df, seg)
                seg_df.write_parquet(seg_pq)

                db.execute(
                    """INSERT OR REPLACE INTO segments
                    (segment_id, filename, departure_station, arrival_station, direction,
                     departure_time, arrival_time, row_start, row_end, parquet_path)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    [
                        f"{date_key}_{seg.segment_id}", combined_filename,
                        seg.departure_station, seg.arrival_station, seg.direction,
                        seg.departure_time, seg.arrival_time,
                        seg.row_start, seg.row_end, str(seg_pq),
                    ],
                )

            _segment_cache[date_key] = {
                "segments": segments,
                "df": combined_df,
            }

        job.progress = 0.6

        # Phase 4: Statistics (60-90%)
        job.status = PipelineStatus.COMPUTING_STATS
        job.message = "Computing statistics..."
        job.progress = 0.6

        for date_key, segments in all_segments.items():
            df = all_dfs[date_key]
            stats = compute_all_stats(df, segments)
            _stats_cache[date_key] = stats

            summary = compute_daily_summary(stats, date_key)
            _daily_cache[date_key] = summary

            # Store stats in DuckDB
            db = get_db()
            for s in stats:
                db.execute(
                    """INSERT OR REPLACE INTO segment_statistics
                    (segment_id, distance_km, motor_energy_kwh, soc_energy_kwh,
                     hv_battery_energy_kwh, energy_economy_kwh_per_km,
                     avg_speed, min_speed, max_speed, mode_speed,
                     avg_power, min_power, max_power, mode_power,
                     avg_port_power, avg_stbd_power, duration_seconds,
                     first_soc, last_soc, first_hv_capacity, last_hv_capacity)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    [
                        f"{date_key}_{s.segment_id}", s.distance_km, s.motor_energy_kwh,
                        s.soc_energy_kwh, s.hv_battery_energy_kwh,
                        s.energy_economy_kwh_per_km,
                        s.avg_speed, s.min_speed, s.max_speed, s.mode_speed,
                        s.avg_power, s.min_power, s.max_power, s.mode_power,
                        s.avg_port_power, s.avg_stbd_power, s.duration_seconds,
                        s.first_soc, s.last_soc, s.first_hv_capacity, s.last_hv_capacity,
                    ],
                )

        job.progress = 0.9

        # Done
        job.status = PipelineStatus.COMPLETE
        job.message = "Pipeline complete!"
        job.progress = 1.0

    except Exception as e:
        job.status = PipelineStatus.ERROR
        job.error = str(e)


def get_segments(date: str | None = None, direction: str | None = None) -> list[dict]:
    """Query segments from DuckDB with optional filters."""
    from app.core.storage import get_cursor
    cur = get_cursor()
    sql = "SELECT s.*, st.* FROM segments s LEFT JOIN segment_statistics st ON s.segment_id = st.segment_id WHERE 1=1"
    params = []

    if date:
        # Match both raw format (20260209) in filenames and dashed format (2026-02-09) in segment IDs
        raw_date = date.replace("-", "")
        sql += " AND (s.filename LIKE ? OR s.segment_id LIKE ?)"
        params.extend([f"%{raw_date}%", f"{date}%"])
    if direction:
        sql += " AND s.direction = ?"
        params.append(direction)

    sql += " ORDER BY s.departure_time"

    result = cur.execute(sql, params).fetchall()
    columns = [desc[0] for desc in cur.description]
    cur.close()
    return [dict(zip(columns, row)) for row in result]


def get_segment_telemetry(segment_id: str) -> pl.DataFrame | None:
    """Get the raw telemetry DataFrame for a segment."""
    from app.core.storage import get_cursor
    cur = get_cursor()
    result = cur.execute("SELECT parquet_path FROM segments WHERE segment_id = ?", [segment_id]).fetchone()
    cur.close()
    if result and result[0]:
        path = Path(result[0])
        if path.exists():
            return pl.read_parquet(path)
    return None


def get_statistics(date: str | None = None, direction: str | None = None) -> list[dict]:
    """Query statistics from DuckDB with optional filters."""
    return get_segments(date, direction)


def get_gps_track(segment_id: str) -> list[dict] | None:
    """Get GPS coordinates for map rendering."""
    df = get_segment_telemetry(segment_id)
    if df is None:
        return None

    return df.select("timestamp", "latitude", "longitude", "speed_over_ground", "heading", "motor_power_combined").to_dicts()


def get_weather(date: str) -> WeatherSummary | None:
    """Get weather summary for a date from cache or DB."""
    if date in _weather_cache:
        return _weather_cache[date]

    # Try loading from DB
    import app.core.storage as storage_module
    if storage_module.has_weather(date):
        from app.core.weather import _load_weather_from_db
        summary = _load_weather_from_db(date, storage_module)
        _weather_cache[date] = summary
        return summary

    return None


def get_segment_weather_for_date(date: str) -> dict[str, SegmentWeather]:
    """Map segment_id to its weather at departure time for a date."""
    weather = get_weather(date)
    if weather is None:
        return {}

    segments = get_segments(date)
    result: dict[str, SegmentWeather] = {}
    for seg in segments:
        dep_time = seg.get("departure_time")
        if dep_time:
            sw = get_segment_weather(
                str(dep_time),
                weather.hourly_weather,
                weather.hourly_marine,
            )
            result[seg["segment_id"]] = sw

    return result


def build_comparison_data(dates: list[str]) -> ComparisonResponse:
    """Build comparison data for multiple dates from DuckDB."""
    from app.core.storage import get_cursor

    all_segments: list[SegmentComparisonRow] = []
    all_summaries: list[DailySummary] = []
    all_motion: list[MotionStateEnergy] = []
    all_weather: list[dict] = []
    all_soc_ts: list[DateSOCTimeseries] = []

    for date in dates:
        # Query segments + stats from DuckDB
        cur = get_cursor()
        rows = cur.execute(
            """SELECT s.segment_id, s.direction, s.departure_station, s.arrival_station,
                      s.departure_time, s.parquet_path,
                      st.distance_km, st.motor_energy_kwh, st.energy_economy_kwh_per_km,
                      st.avg_speed, st.first_soc, st.last_soc, st.duration_seconds,
                      st.soc_energy_kwh
            FROM segments s
            LEFT JOIN segment_statistics st ON s.segment_id = st.segment_id
            WHERE s.segment_id LIKE ?
            ORDER BY s.departure_time""",
            [f"{date}%"],
        ).fetchall()
        columns = [desc[0] for desc in cur.description]
        cur.close()
        seg_rows = [dict(zip(columns, r)) for r in rows]

        if not seg_rows:
            continue

        # Get weather map for the date
        weather_map = get_segment_weather_for_date(date)

        # Build SegmentComparisonRow list
        seg_stats_for_summary: list[SegmentStatistics] = []
        # Accumulators for motion state energy per direction
        motion_ds = {
            "forward": 0.0, "maneuvering": 0.0, "reversing": 0.0, "stopped": 0.0, "total": 0.0,
            "forward_time": 0.0, "maneuvering_time": 0.0, "reversing_time": 0.0, "stopped_time": 0.0, "total_time": 0.0,
        }
        motion_us = {
            "forward": 0.0, "maneuvering": 0.0, "reversing": 0.0, "stopped": 0.0, "total": 0.0,
            "forward_time": 0.0, "maneuvering_time": 0.0, "reversing_time": 0.0, "stopped_time": 0.0, "total_time": 0.0,
        }
        # SOC time-series: collect (timestamp, soc, direction) per segment
        soc_points_ds: list[tuple[str, float]] = []  # (HH:MM, soc%)
        soc_points_us: list[tuple[str, float]] = []

        for trip_idx, sr in enumerate(seg_rows, 1):
            first_soc = sr["first_soc"] or 0.0
            last_soc = sr["last_soc"] or 0.0
            soc_consumed = first_soc - last_soc

            # Weather at departure time
            sw = weather_map.get(sr["segment_id"])
            wind_speed = sw.wind_speed_kn if sw else None
            wind_dir = sw.wind_direction_deg if sw else None
            temp = sw.temperature_c if sw else None

            all_segments.append(SegmentComparisonRow(
                segment_id=sr["segment_id"],
                date=date,
                direction=sr["direction"] or "",
                trip_index=trip_idx,
                departure_station=sr["departure_station"] or "",
                arrival_station=sr["arrival_station"] or "",
                distance_km=sr["distance_km"] or 0.0,
                motor_energy_kwh=sr["motor_energy_kwh"] or 0.0,
                energy_economy_kwh_per_km=sr["energy_economy_kwh_per_km"],
                avg_speed=sr["avg_speed"] or 0.0,
                first_soc=first_soc,
                last_soc=last_soc,
                soc_consumed=round(soc_consumed, 2),
                duration_seconds=sr["duration_seconds"] or 0.0,
                wind_speed_kn=wind_speed,
                wind_direction_deg=wind_dir,
                temperature_c=temp,
            ))

            # Build SegmentStatistics for daily summary
            seg_stats_for_summary.append(SegmentStatistics(
                segment_id=sr["segment_id"],
                direction=sr["direction"] or "",
                departure_station=sr["departure_station"] or "",
                arrival_station=sr["arrival_station"] or "",
                distance_km=sr["distance_km"] or 0.0,
                motor_energy_kwh=sr["motor_energy_kwh"] or 0.0,
                soc_energy_kwh=sr["soc_energy_kwh"] or 0.0,
                energy_economy_kwh_per_km=sr["energy_economy_kwh_per_km"],
                avg_speed=sr["avg_speed"] or 0.0,
                first_soc=first_soc,
                last_soc=last_soc,
                duration_seconds=sr["duration_seconds"] or 0.0,
            ))

            # Read Parquet for motion state + SOC time-series
            pq_path = sr.get("parquet_path")
            if pq_path and Path(pq_path).exists():
                seg_df = pl.read_parquet(pq_path)
                direction = sr["direction"] or ""

                # Motion state energy + time
                ms = compute_motion_state_energy(seg_df, direction)
                target = motion_ds if direction == "downstream" else motion_us
                for k in ("forward", "maneuvering", "reversing", "stopped", "total",
                          "forward_time", "maneuvering_time", "reversing_time", "stopped_time", "total_time"):
                    target[k] += ms[k]

                # SOC time-series: extract timestamp + soc_percent
                if "timestamp" in seg_df.columns and "soc_percent" in seg_df.columns:
                    ts_list = seg_df["timestamp"].to_list()
                    soc_list = seg_df["soc_percent"].to_list()
                    target_soc = soc_points_ds if direction == "downstream" else soc_points_us
                    for ts_val, soc_val in zip(ts_list, soc_list):
                        try:
                            hhmm = ts_val.strftime("%H:%M")
                        except (AttributeError, ValueError):
                            continue
                        target_soc.append((hhmm, round(float(soc_val), 2)))

        # Daily summary
        summary = compute_daily_summary(seg_stats_for_summary, date)
        all_summaries.append(summary)

        # Motion state energy records
        if motion_ds["total"] > 0:
            all_motion.append(MotionStateEnergy(
                date=date, direction="downstream",
                forward_kwh=round(motion_ds["forward"], 4),
                maneuvering_kwh=round(motion_ds["maneuvering"], 4),
                reversing_kwh=round(motion_ds["reversing"], 4),
                stopped_kwh=round(motion_ds["stopped"], 4),
                total_kwh=round(motion_ds["total"], 4),
                forward_time_hours=round(motion_ds["forward_time"], 4),
                maneuvering_time_hours=round(motion_ds["maneuvering_time"], 4),
                reversing_time_hours=round(motion_ds["reversing_time"], 4),
                stopped_time_hours=round(motion_ds["stopped_time"], 4),
                total_time_hours=round(motion_ds["total_time"], 4),
            ))
        if motion_us["total"] > 0:
            all_motion.append(MotionStateEnergy(
                date=date, direction="upstream",
                forward_kwh=round(motion_us["forward"], 4),
                maneuvering_kwh=round(motion_us["maneuvering"], 4),
                reversing_kwh=round(motion_us["reversing"], 4),
                stopped_kwh=round(motion_us["stopped"], 4),
                total_kwh=round(motion_us["total"], 4),
                forward_time_hours=round(motion_us["forward_time"], 4),
                maneuvering_time_hours=round(motion_us["maneuvering_time"], 4),
                reversing_time_hours=round(motion_us["reversing_time"], 4),
                stopped_time_hours=round(motion_us["stopped_time"], 4),
                total_time_hours=round(motion_us["total_time"], 4),
            ))

        # SOC time-series: downsample to ~300 points per direction per date
        for direction, points in [("downstream", soc_points_ds), ("upstream", soc_points_us)]:
            if not points:
                continue
            step = max(1, len(points) // 300)
            sampled = points[::step]
            all_soc_ts.append(DateSOCTimeseries(
                date=date,
                direction=direction,
                points=[SOCTimeseriesPoint(time=t, soc=s) for t, s in sampled],
            ))

        # Weather summary
        weather = get_weather(date)
        if weather:
            all_weather.append(weather.model_dump())

    return ComparisonResponse(
        dates=dates,
        daily_summaries=all_summaries,
        segments=all_segments,
        motion_state_energy=all_motion,
        weather_summaries=all_weather,
        soc_timeseries=all_soc_ts,
    )
