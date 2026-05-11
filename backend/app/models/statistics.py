"""Pydantic schemas for statistics."""

from __future__ import annotations

from pydantic import BaseModel, Field


class SegmentStatistics(BaseModel):
    """Statistics for a single trip segment."""

    segment_id: str
    departure_station: str = ""
    arrival_station: str = ""
    direction: str = ""

    # Distance
    distance_km: float = 0.0

    # Energy
    motor_energy_kwh: float = 0.0
    soc_energy_kwh: float = 0.0
    hv_battery_energy_kwh: float = 0.0
    energy_economy_kwh_per_km: float | None = None

    # Speed
    avg_speed: float = 0.0
    min_speed: float = 0.0
    max_speed: float = 0.0
    mode_speed: float = 0.0

    # Power (combined)
    avg_power: float = 0.0
    min_power: float = 0.0
    max_power: float = 0.0
    mode_power: float = 0.0

    # Power (per motor)
    avg_port_power: float = 0.0
    avg_stbd_power: float = 0.0

    # SOC
    first_soc: float = 0.0
    last_soc: float = 0.0

    # HV Battery
    first_hv_capacity: float = 0.0
    last_hv_capacity: float = 0.0

    # Time
    duration_seconds: float = 0.0


class DailySummary(BaseModel):
    """Aggregated statistics for a single day."""

    date: str
    total_trips: int = 0
    total_distance_km: float = 0.0
    total_motor_energy_kwh: float = 0.0
    total_soc_energy_kwh: float = 0.0
    avg_energy_economy: float | None = None
    downstream_trips: int = 0
    upstream_trips: int = 0
    avg_downstream_economy: float | None = None
    avg_upstream_economy: float | None = None


class ExportFormat(BaseModel):
    """Export configuration."""

    format: str = "excel"  # excel | csv | parquet | json
    filename: str = ""


class MotionStateEnergy(BaseModel):
    """Energy and time by motion state for one date."""

    date: str
    direction: str
    forward_kwh: float = 0.0
    maneuvering_kwh: float = 0.0
    reversing_kwh: float = 0.0
    stopped_kwh: float = 0.0
    total_kwh: float = 0.0
    forward_time_hours: float = 0.0
    maneuvering_time_hours: float = 0.0
    reversing_time_hours: float = 0.0
    stopped_time_hours: float = 0.0
    total_time_hours: float = 0.0


class SegmentComparisonRow(BaseModel):
    """Flattened segment data for comparison charts."""

    segment_id: str
    date: str
    direction: str
    trip_index: int  # 1-based within that day
    departure_station: str = ""
    arrival_station: str = ""
    distance_km: float = 0.0
    motor_energy_kwh: float = 0.0
    energy_economy_kwh_per_km: float | None = None
    avg_speed: float = 0.0
    first_soc: float = 0.0
    last_soc: float = 0.0
    soc_consumed: float = 0.0  # first_soc - last_soc
    duration_seconds: float = 0.0
    # Weather at departure time (nullable)
    wind_speed_kn: float | None = None
    wind_direction_deg: float | None = None
    temperature_c: float | None = None


class SOCTimeseriesPoint(BaseModel):
    """A single SOC reading for time-series overlay."""

    time: str  # "HH:MM" format
    soc: float


class DateSOCTimeseries(BaseModel):
    """SOC time-series for one date."""

    date: str
    direction: str  # "downstream" or "upstream"
    points: list[SOCTimeseriesPoint]


class ComparisonResponse(BaseModel):
    """Single-call response for the Compare page."""

    dates: list[str]
    daily_summaries: list[DailySummary]
    segments: list[SegmentComparisonRow]
    motion_state_energy: list[MotionStateEnergy]
    weather_summaries: list[dict]
    soc_timeseries: list[DateSOCTimeseries] = []
