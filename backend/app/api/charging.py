"""Charging API endpoints.

GET  /api/charging/dates      – available charging dates
GET  /api/charging/sessions   – all session summaries
GET  /api/charging/telemetry  – minute-by-minute telemetry for one date
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Query

from app.core.charging import (
    ensure_charging_tables,
    get_charging_dates,
)
from app.core.storage import get_cursor, get_db
from app.models.charging import (
    ChargingSession,
    ChargingTelemetryRow,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/charging", tags=["charging"])


def _cursor():
    ensure_charging_tables(get_db())
    return get_cursor()


@router.get("/dates", response_model=list[str])
def list_charging_dates():
    """Return all dates that have charging session data."""
    cur = _cursor()
    dates = get_charging_dates(cur)
    cur.close()
    return dates


@router.get("/sessions", response_model=list[ChargingSession])
def list_charging_sessions():
    """Return all charging session summaries."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT session_id, date, start_time, end_time, duration_minutes,
                  soc_start, soc_end, energy_added_kwh, avg_power_kw, peak_power_kw,
                  avg_port_temp_c, avg_stbd_temp_c, port_soh, stbd_soh
           FROM charging_sessions
           ORDER BY date"""
    ).fetchall()
    cur.close()

    cols = [
        "session_id", "date", "start_time", "end_time", "duration_minutes",
        "soc_start", "soc_end", "energy_added_kwh", "avg_power_kw", "peak_power_kw",
        "avg_port_temp_c", "avg_stbd_temp_c", "port_soh", "stbd_soh",
    ]
    return [
        ChargingSession(**{
            k: (str(v) if k in ("start_time", "end_time") and v is not None else v)
            for k, v in zip(cols, r)
        })
        for r in rows
    ]


@router.get("/telemetry", response_model=list[ChargingTelemetryRow])
def get_charging_telemetry(date: str = Query(..., description="Date in YYYY-MM-DD format")):
    """Return minute-by-minute charging telemetry for a specific date."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT timestamp, soc_percent, charger_power_kw,
                  port_temp_c, stbd_temp_c, port_voltage, stbd_voltage,
                  port_current, stbd_current, charger_state
           FROM charging_telemetry
           WHERE date = ?
           ORDER BY timestamp""",
        [date],
    ).fetchall()
    cur.close()

    if not rows:
        return []

    cols = [
        "timestamp", "soc_percent", "charger_power_kw",
        "port_temp_c", "stbd_temp_c", "port_voltage", "stbd_voltage",
        "port_current", "stbd_current", "charger_state",
    ]
    return [
        ChargingTelemetryRow(**{
            k: (str(v) if k == "timestamp" and v is not None else v)
            for k, v in zip(cols, r)
        })
        for r in rows
    ]


