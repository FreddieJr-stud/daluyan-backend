"""Pydantic models for charging data."""

from __future__ import annotations

from pydantic import BaseModel


class ChargingSession(BaseModel):
    """Summary of one overnight charging session."""

    session_id: str
    date: str
    start_time: str | None = None
    end_time: str | None = None
    duration_minutes: float | None = None
    soc_start: float | None = None
    soc_end: float | None = None
    energy_added_kwh: float | None = None
    avg_power_kw: float | None = None
    peak_power_kw: float | None = None
    avg_port_temp_c: float | None = None
    avg_stbd_temp_c: float | None = None
    port_soh: float | None = None
    stbd_soh: float | None = None


class ChargingTelemetryRow(BaseModel):
    """Minute-by-minute charging telemetry for one session."""

    timestamp: str
    soc_percent: float | None = None
    charger_power_kw: float | None = None
    port_temp_c: float | None = None
    stbd_temp_c: float | None = None
    port_voltage: float | None = None
    stbd_voltage: float | None = None
    port_current: float | None = None
    stbd_current: float | None = None
    charger_state: str | None = None


