"""Charging data ingestion pipeline.

Parses off-data CSVs (overnight shore-side charging), extracts metrics from
multiple device types, and stores session summaries + minute-by-minute
telemetry in DuckDB.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import duckdb
import polars as pl

logger = logging.getLogger(__name__)

# Device type prefixes in the request_input column
_DEVICE_VESSEL = "vessel"
_DEVICE_PORT_BMS = "device/OneAries_IP_3_ID_49"
_DEVICE_STBD_BMS = "device/OneAries_IP_4_ID_49"
# Chargers: IP_3 = port charger, IP_4 = stbd charger (ID_33 summaries)
_DEVICE_CHARGER_PORT = "device/BCL25_700_8_CH_IP_3_ID_33"
_DEVICE_CHARGER_STBD = "device/BCL25_700_8_CH_IP_4_ID_33"

_RELEVANT_DEVICES = {
    _DEVICE_VESSEL,
    _DEVICE_PORT_BMS,
    _DEVICE_STBD_BMS,
    _DEVICE_CHARGER_PORT,
    _DEVICE_CHARGER_STBD,
}


# ---------------------------------------------------------------------------
# DuckDB schema
# ---------------------------------------------------------------------------

def ensure_charging_tables(db: duckdb.DuckDBPyConnection) -> None:
    """Create charging tables in DuckDB if they do not already exist."""
    db.execute("""
        CREATE TABLE IF NOT EXISTS charging_sessions (
            session_id VARCHAR PRIMARY KEY,
            date VARCHAR NOT NULL,
            start_time TIMESTAMP,
            end_time TIMESTAMP,
            duration_minutes DOUBLE,
            soc_start DOUBLE,
            soc_end DOUBLE,
            energy_added_kwh DOUBLE,
            avg_power_kw DOUBLE,
            peak_power_kw DOUBLE,
            avg_port_temp_c DOUBLE,
            avg_stbd_temp_c DOUBLE,
            port_soh DOUBLE,
            stbd_soh DOUBLE,
            processed_at TIMESTAMP DEFAULT current_timestamp
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS charging_telemetry (
            date VARCHAR NOT NULL,
            timestamp TIMESTAMP NOT NULL,
            soc_percent DOUBLE,
            charger_power_kw DOUBLE,
            port_temp_c DOUBLE,
            stbd_temp_c DOUBLE,
            port_voltage DOUBLE,
            stbd_voltage DOUBLE,
            port_current DOUBLE,
            stbd_current DOUBLE,
            charger_state VARCHAR,
            PRIMARY KEY (date, timestamp)
        )
    """)


# ---------------------------------------------------------------------------
# CSV reading (reuses pattern from ingestion.py)
# ---------------------------------------------------------------------------

def _parse_json(raw: str) -> dict | None:
    """Parse a double-escaped JSON string from response_raw."""
    try:
        if not raw:
            return None
        s = raw.strip()
        if s.startswith('"') and s.endswith('"'):
            s = s[1:-1].replace('""', '"')
        return json.loads(s)
    except (json.JSONDecodeError, TypeError):
        return None


def _read_charging_csv(filepath: Path) -> pl.DataFrame:
    """Read an off-data CSV, returning only rows from relevant devices."""
    timestamps: list[str] = []
    devices: list[str] = []
    raws: list[str] = []

    with open(filepath, "r", encoding="utf-8", errors="replace") as f:
        f.readline()  # skip header
        for line in f:
            if not line[:5].startswith("20"):
                continue
            parts = line.split(",", 2)
            if len(parts) < 3:
                continue
            ts, dev, raw = parts[0], parts[1], parts[2].rstrip("\n\r")
            if dev in _RELEVANT_DEVICES:
                timestamps.append(ts)
                devices.append(dev)
                raws.append(raw)

    return pl.DataFrame({
        "timestamp": timestamps,
        "device": devices,
        "response_raw": raws,
    })


# ---------------------------------------------------------------------------
# Field extraction per device type
# ---------------------------------------------------------------------------

def _extract_vessel(data: dict) -> dict:
    soc = data.get("batteryStateOfChargePercent")
    if soc is not None and (soc > 100 or soc < 0):
        soc = min(max(soc, 0), 100)
    port_charger_power = data.get("portAcChargerPower", 0) or 0
    stbd_charger_power = data.get("stbdAcChargerPower", 0) or 0
    return {
        "soc_percent": soc,
        "charger_power_kw": port_charger_power + stbd_charger_power,
        "charger_state": (
            "charging" if (port_charger_power + stbd_charger_power) > 0.1
            else "idle"
        ),
    }


def _extract_bms(data: dict, prefix: str) -> dict:
    return {
        f"{prefix}_temp_c": data.get("gMaxCellTemperature") or data.get("gAverageTemperature"),
        f"{prefix}_voltage": data.get("gPackVoltage"),
        f"{prefix}_current": data.get("gCurrent"),
        f"{prefix}_soh": data.get("gStateOfHealth"),
        f"{prefix}_soc": data.get("gStateOfCharge"),
    }


def _extract_charger(data: dict) -> dict:
    return {
        "charger_dc_power": data.get("gActDcPower", 0) or 0,
        "charger_gstate": data.get("gState", ""),
    }


# ---------------------------------------------------------------------------
# Ingestion pipeline
# ---------------------------------------------------------------------------

def ingest_charging_csv(filepath: Path, db: duckdb.DuckDBPyConnection) -> dict:
    """Parse one off-data CSV and insert into DuckDB.

    Returns a summary dict with keys: date, telemetry_rows, error.
    """
    ensure_charging_tables(db)
    raw_df = _read_charging_csv(filepath)

    if raw_df.is_empty():
        return {"date": None, "telemetry_rows": 0, "error": "No relevant device rows"}

    # Parse timestamps
    raw_df = raw_df.with_columns(
        pl.col("timestamp")
        .str.strptime(pl.Datetime, "%Y/%m/%d %H:%M:%S%.f")
        .alias("ts")
    )

    # Group by minute for time-alignment
    raw_df = raw_df.with_columns(
        pl.col("ts").dt.truncate("1m").alias("minute")
    )

    # Extract fields from JSON for each row
    rows_by_minute: dict[datetime, dict] = {}

    for row in raw_df.iter_rows(named=True):
        minute = row["minute"]
        if minute not in rows_by_minute:
            rows_by_minute[minute] = {}

        data = _parse_json(row["response_raw"])
        if data is None:
            continue

        entry = rows_by_minute[minute]
        dev = row["device"]

        if dev == _DEVICE_VESSEL:
            entry.update(_extract_vessel(data))
        elif dev == _DEVICE_PORT_BMS:
            entry.update(_extract_bms(data, "port"))
        elif dev == _DEVICE_STBD_BMS:
            entry.update(_extract_bms(data, "stbd"))
        elif dev in (_DEVICE_CHARGER_PORT, _DEVICE_CHARGER_STBD):
            charger = _extract_charger(data)
            # Accumulate charger power from both chargers
            entry["charger_dc_power_total"] = (
                entry.get("charger_dc_power_total", 0) + charger["charger_dc_power"]
            )
            # Use the most informative charger state
            if charger["charger_gstate"] and charger["charger_gstate"] != "InitReset":
                entry["charger_gstate"] = charger["charger_gstate"]

    if not rows_by_minute:
        return {"date": None, "telemetry_rows": 0, "error": "No parseable data"}

    # Build telemetry rows
    telemetry_rows: list[dict] = []
    for minute, fields in sorted(rows_by_minute.items()):
        # Prefer BMS SOC average if available, else vessel SOC
        port_soc = fields.get("port_soc")
        stbd_soc = fields.get("stbd_soc")
        vessel_soc = fields.get("soc_percent")
        if port_soc is not None and stbd_soc is not None:
            soc = (port_soc + stbd_soc) / 2
        elif vessel_soc is not None:
            soc = vessel_soc
        else:
            soc = port_soc or stbd_soc

        # Prefer charger DC power from BCL25 if available, else vessel
        charger_power = fields.get("charger_dc_power_total")
        if charger_power is None or charger_power == 0:
            charger_power = fields.get("charger_power_kw", 0)

        # Charger state
        charger_state = fields.get("charger_gstate") or fields.get("charger_state", "idle")

        telemetry_rows.append({
            "timestamp": minute,
            "soc_percent": soc,
            "charger_power_kw": charger_power,
            "port_temp_c": fields.get("port_temp_c"),
            "stbd_temp_c": fields.get("stbd_temp_c"),
            "port_voltage": fields.get("port_voltage"),
            "stbd_voltage": fields.get("stbd_voltage"),
            "port_current": fields.get("port_current"),
            "stbd_current": fields.get("stbd_current"),
            "charger_state": charger_state,
        })

    if not telemetry_rows:
        return {"date": None, "telemetry_rows": 0, "error": "No telemetry rows after merging"}

    # Determine date from first timestamp
    first_ts = telemetry_rows[0]["timestamp"]
    date_str = first_ts.strftime("%Y-%m-%d")

    # Insert telemetry
    for r in telemetry_rows:
        db.execute(
            """INSERT OR REPLACE INTO charging_telemetry
               (date, timestamp, soc_percent, charger_power_kw,
                port_temp_c, stbd_temp_c, port_voltage, stbd_voltage,
                port_current, stbd_current, charger_state)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            [
                date_str, r["timestamp"], r["soc_percent"], r["charger_power_kw"],
                r["port_temp_c"], r["stbd_temp_c"], r["port_voltage"], r["stbd_voltage"],
                r["port_current"], r["stbd_current"], r["charger_state"],
            ],
        )

    # Compute session summary
    session_id = f"charging_{date_str}"
    soc_values = [r["soc_percent"] for r in telemetry_rows if r["soc_percent"] is not None]
    power_values = [r["charger_power_kw"] for r in telemetry_rows if r["charger_power_kw"] is not None]
    port_temps = [r["port_temp_c"] for r in telemetry_rows if r["port_temp_c"] is not None]
    stbd_temps = [r["stbd_temp_c"] for r in telemetry_rows if r["stbd_temp_c"] is not None]

    start_time = telemetry_rows[0]["timestamp"]
    end_time = telemetry_rows[-1]["timestamp"]
    duration_minutes = (end_time - start_time).total_seconds() / 60.0

    soc_start = soc_values[0] if soc_values else None
    soc_end = soc_values[-1] if soc_values else None

    # Energy added: trapezoid integration of power (kW) over time (hours)
    energy_added = 0.0
    for i in range(1, len(telemetry_rows)):
        p0 = telemetry_rows[i - 1]["charger_power_kw"] or 0
        p1 = telemetry_rows[i]["charger_power_kw"] or 0
        dt_hours = (telemetry_rows[i]["timestamp"] - telemetry_rows[i - 1]["timestamp"]).total_seconds() / 3600.0
        energy_added += (p0 + p1) / 2.0 * dt_hours

    avg_power = sum(power_values) / len(power_values) if power_values else None
    peak_power = max(power_values) if power_values else None
    avg_port_temp = sum(port_temps) / len(port_temps) if port_temps else None
    avg_stbd_temp = sum(stbd_temps) / len(stbd_temps) if stbd_temps else None

    # SoH: take last known value from telemetry extraction
    port_soh_vals = [
        rows_by_minute[m].get("port_soh")
        for m in rows_by_minute
        if rows_by_minute[m].get("port_soh") is not None
    ]
    stbd_soh_vals = [
        rows_by_minute[m].get("stbd_soh")
        for m in rows_by_minute
        if rows_by_minute[m].get("stbd_soh") is not None
    ]
    port_soh = port_soh_vals[-1] if port_soh_vals else None
    stbd_soh = stbd_soh_vals[-1] if stbd_soh_vals else None

    db.execute(
        """INSERT OR REPLACE INTO charging_sessions
           (session_id, date, start_time, end_time, duration_minutes,
            soc_start, soc_end, energy_added_kwh, avg_power_kw, peak_power_kw,
            avg_port_temp_c, avg_stbd_temp_c, port_soh, stbd_soh)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            session_id, date_str, start_time, end_time, duration_minutes,
            soc_start, soc_end, energy_added, avg_power, peak_power,
            avg_port_temp, avg_stbd_temp, port_soh, stbd_soh,
        ],
    )

    logger.info(
        "Charging: ingested %s — %d telemetry rows, SOC %.1f→%.1f, %.1f kWh",
        date_str, len(telemetry_rows),
        soc_start or 0, soc_end or 0, energy_added,
    )

    return {"date": date_str, "telemetry_rows": len(telemetry_rows), "error": None}


def get_charging_dates(db: duckdb.DuckDBPyConnection) -> list[str]:
    """Return all dates with charging session data, sorted ascending."""
    rows = db.execute(
        "SELECT DISTINCT date FROM charging_sessions ORDER BY date"
    ).fetchall()
    return [r[0] for r in rows]
