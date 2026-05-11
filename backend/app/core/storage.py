"""Parquet storage and DuckDB catalog management."""

from __future__ import annotations

import threading
from pathlib import Path

import duckdb
import polars as pl

from app.config import settings

# Module-level DuckDB connection and lock for thread safety.
# FastAPI runs sync endpoints in a threadpool, so concurrent requests
# can call db.execute() simultaneously. Without a lock, the shared
# connection's internal cursor gets clobbered ("No open result set").
_db: duckdb.DuckDBPyConnection | None = None
_db_lock = threading.Lock()


def get_db() -> duckdb.DuckDBPyConnection:
    """Get or create the DuckDB connection."""
    global _db
    with _db_lock:
        if _db is None:
            _db = duckdb.connect(settings.duckdb_path)
            _init_schema(_db)
    return _db


def get_cursor() -> duckdb.DuckDBPyConnection:
    """Get a fresh DuckDB cursor for thread-safe queries.

    Each cursor has its own result set, so concurrent queries from
    different FastAPI request threads won't interfere with each other.
    Callers should close the cursor when done.
    """
    return get_db().cursor()


def _init_schema(db: duckdb.DuckDBPyConnection) -> None:
    """Initialize DuckDB schema for telemetry and segment data."""
    db.execute("""
        CREATE TABLE IF NOT EXISTS files (
            filename VARCHAR PRIMARY KEY,
            date VARCHAR,
            period VARCHAR,
            parquet_path VARCHAR,
            total_rows INTEGER,
            vessel_rows INTEGER,
            valid_rows INTEGER,
            gps_coverage_percent DOUBLE,
            processed_at TIMESTAMP DEFAULT current_timestamp
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS segments (
            segment_id VARCHAR PRIMARY KEY,
            filename VARCHAR,
            departure_station VARCHAR,
            arrival_station VARCHAR,
            direction VARCHAR,
            departure_time TIMESTAMP,
            arrival_time TIMESTAMP,
            row_start INTEGER,
            row_end INTEGER,
            parquet_path VARCHAR
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS segment_statistics (
            segment_id VARCHAR PRIMARY KEY,
            distance_km DOUBLE,
            motor_energy_kwh DOUBLE,
            soc_energy_kwh DOUBLE,
            hv_battery_energy_kwh DOUBLE,
            energy_economy_kwh_per_km DOUBLE,
            avg_speed DOUBLE,
            min_speed DOUBLE,
            max_speed DOUBLE,
            mode_speed DOUBLE,
            avg_power DOUBLE,
            min_power DOUBLE,
            max_power DOUBLE,
            mode_power DOUBLE,
            avg_port_power DOUBLE,
            avg_stbd_power DOUBLE,
            duration_seconds DOUBLE,
            first_soc DOUBLE,
            last_soc DOUBLE,
            first_hv_capacity DOUBLE,
            last_hv_capacity DOUBLE
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS weather_hourly (
            date         VARCHAR NOT NULL,
            time         VARCHAR NOT NULL,
            temperature_c DOUBLE,
            relative_humidity DOUBLE,
            wind_speed_kn DOUBLE,
            wind_direction_deg DOUBLE,
            wind_gusts_kn DOUBLE,
            precipitation_mm DOUBLE,
            cloud_cover_percent DOUBLE,
            weather_code INTEGER,
            pressure_msl_hpa DOUBLE,
            visibility_m DOUBLE,
            wave_height_m DOUBLE,
            wave_direction_deg DOUBLE,
            wave_period_s DOUBLE,
            ocean_current_velocity_ms DOUBLE,
            ocean_current_direction_deg DOUBLE,
            sea_surface_temperature_c DOUBLE,
            PRIMARY KEY (date, time)
        )
    """)


    # Migration: add SST column to existing DBs
    try:
        db.execute("ALTER TABLE weather_hourly ADD COLUMN sea_surface_temperature_c DOUBLE")
    except Exception:
        pass  # column already exists

    # Ridership tables (added in Phase 1/2 of ridership integration)
    from app.core.ridership import ensure_ridership_tables
    ensure_ridership_tables(db)

    # Charging tables
    from app.core.charging import ensure_charging_tables
    ensure_charging_tables(db)


def save_to_parquet(df: pl.DataFrame, filename: str) -> Path:
    """Write a processed DataFrame to Parquet and return the path."""
    # Derive name: 20260209_PM.csv -> 20260209_PM.parquet
    stem = Path(filename).stem
    parquet_path = settings.parquet_dir / f"{stem}.parquet"
    df.write_parquet(parquet_path)
    return parquet_path


def register_file(
    filename: str,
    date: str,
    period: str,
    parquet_path: Path,
    total_rows: int,
    vessel_rows: int,
    valid_rows: int,
    gps_coverage_percent: float,
) -> None:
    """Register a processed file in the DuckDB catalog."""
    db = get_db()
    db.execute(
        """
        INSERT OR REPLACE INTO files
        (filename, date, period, parquet_path, total_rows, vessel_rows, valid_rows, gps_coverage_percent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [filename, date, period, str(parquet_path), total_rows, vessel_rows, valid_rows, gps_coverage_percent],
    )


def register_parquet_view(parquet_path: Path, view_name: str) -> None:
    """Register a Parquet file as a queryable DuckDB view."""
    db = get_db()
    db.execute(f"CREATE OR REPLACE VIEW {view_name} AS SELECT * FROM read_parquet('{parquet_path}')")


def load_parquet(parquet_path: Path) -> pl.DataFrame:
    """Load a Parquet file into a Polars DataFrame."""
    return pl.read_parquet(parquet_path)


def query(sql: str) -> pl.DataFrame:
    """Execute a SQL query on DuckDB and return as Polars DataFrame."""
    db = get_db()
    result = db.execute(sql).fetchdf()
    return pl.from_pandas(result)


def get_processed_dates() -> list[str]:
    """Return dates that have at least one trip segment in DuckDB."""
    db = get_db()
    result = db.execute(
        """SELECT DISTINCT SUBSTRING(segment_id, 1, 10) AS date
           FROM segments
           ORDER BY date"""
    ).fetchall()
    return [row[0] for row in result]


def get_idle_dates() -> list[str]:
    """Return dates where all segments have direction='idle' (non-operating days)."""
    db = get_db()
    result = db.execute(
        """SELECT DISTINCT SUBSTRING(segment_id, 1, 10) AS date
           FROM segments
           WHERE SUBSTRING(segment_id, 1, 10) NOT IN (
               SELECT DISTINCT SUBSTRING(segment_id, 1, 10)
               FROM segments
               WHERE direction != 'idle'
           )
           ORDER BY date"""
    ).fetchall()
    return [row[0] for row in result]


def delete_date_data(date: str, *, keep_weather: bool = False) -> None:
    """Delete segments, statistics, and optionally weather data for a date.

    This cleans up before re-processing to prevent orphan rows.

    Args:
        date: Date string like "2026-02-09".
        keep_weather: If True, preserve weather_hourly rows (useful for
            re-segmentation where weather hasn't changed).
    """
    db = get_db()
    # Delete segment statistics for segments matching this date
    db.execute(
        "DELETE FROM segment_statistics WHERE segment_id LIKE ?",
        [f"{date}%"],
    )
    # Delete segments matching this date
    db.execute(
        "DELETE FROM segments WHERE segment_id LIKE ?",
        [f"{date}%"],
    )
    # Delete file registrations for this date
    db.execute("DELETE FROM files WHERE date = ?", [date])
    # Delete weather data for this date (unless preserving for re-segmentation)
    if not keep_weather:
        db.execute("DELETE FROM weather_hourly WHERE date = ?", [date])
    # Delete precomputed segment ridership for segments of this date
    db.execute(
        "DELETE FROM segment_ridership WHERE segment_id LIKE ?",
        [f"{date}%"],
    )


def has_weather(date: str) -> bool:
    """Check if weather data exists for a given date."""
    db = get_db()
    result = db.execute(
        "SELECT COUNT(*) FROM weather_hourly WHERE date = ?", [date]
    ).fetchone()
    return result is not None and result[0] > 0


def store_weather_hourly(date: str, rows: list[dict]) -> None:
    """Insert or replace hourly weather rows for a date."""
    db = get_db()
    for r in rows:
        db.execute(
            """INSERT OR REPLACE INTO weather_hourly
            (date, time, temperature_c, relative_humidity, wind_speed_kn,
             wind_direction_deg, wind_gusts_kn, precipitation_mm,
             cloud_cover_percent, weather_code, pressure_msl_hpa, visibility_m,
             wave_height_m, wave_direction_deg, wave_period_s,
             ocean_current_velocity_ms, ocean_current_direction_deg,
             sea_surface_temperature_c)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            [
                r["date"], r["time"], r.get("temperature_c"), r.get("relative_humidity"),
                r.get("wind_speed_kn"), r.get("wind_direction_deg"), r.get("wind_gusts_kn"),
                r.get("precipitation_mm"), r.get("cloud_cover_percent"), r.get("weather_code"),
                r.get("pressure_msl_hpa"), r.get("visibility_m"),
                r.get("wave_height_m"), r.get("wave_direction_deg"), r.get("wave_period_s"),
                r.get("ocean_current_velocity_ms"), r.get("ocean_current_direction_deg"),
                r.get("sea_surface_temperature_c"),
            ],
        )


def get_weather_hourly(date: str) -> list[dict]:
    """Get all hourly weather rows for a date."""
    db = get_db()
    result = db.execute(
        "SELECT * FROM weather_hourly WHERE date = ? ORDER BY time", [date]
    ).fetchall()
    columns = [desc[0] for desc in db.description]
    return [dict(zip(columns, row)) for row in result]
