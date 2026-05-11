"""Pydantic schemas for weather and marine data."""

from __future__ import annotations

from pydantic import BaseModel


class HourlyWeather(BaseModel):
    """Hourly weather observation from Open-Meteo."""

    time: str  # ISO 8601 hour
    temperature_c: float | None = None
    relative_humidity: float | None = None
    wind_speed_kn: float | None = None
    wind_direction_deg: float | None = None
    wind_gusts_kn: float | None = None
    precipitation_mm: float | None = None
    cloud_cover_percent: float | None = None
    weather_code: int | None = None  # WMO standard code
    pressure_msl_hpa: float | None = None
    visibility_m: float | None = None


class HourlyMarine(BaseModel):
    """Hourly marine observation from Open-Meteo."""

    time: str
    wave_height_m: float | None = None
    wave_direction_deg: float | None = None
    wave_period_s: float | None = None
    ocean_current_velocity_ms: float | None = None
    ocean_current_direction_deg: float | None = None
    sea_surface_temperature_c: float | None = None


class WeatherSummary(BaseModel):
    """Daily weather summary with hourly detail."""

    date: str
    # Daily weather aggregates
    temp_min_c: float | None = None
    temp_max_c: float | None = None
    temp_avg_c: float | None = None
    wind_avg_kn: float | None = None
    wind_max_gust_kn: float | None = None
    wind_dominant_direction: str | None = None  # "NE", "SW", etc.
    total_precipitation_mm: float | None = None
    avg_cloud_cover: float | None = None
    avg_humidity: float | None = None
    # Marine
    avg_wave_height_m: float | None = None
    avg_current_velocity_ms: float | None = None
    # Hourly detail
    hourly_weather: list[HourlyWeather] = []
    hourly_marine: list[HourlyMarine] = []


class SegmentWeather(BaseModel):
    """Weather at the time of a specific trip segment."""

    temperature_c: float | None = None
    wind_speed_kn: float | None = None
    wind_direction_deg: float | None = None
    wind_direction_label: str | None = None  # "NE", "SW", etc.
    precipitation_mm: float | None = None
    cloud_cover_percent: float | None = None
    weather_description: str | None = None  # decoded from WMO code
    wave_height_m: float | None = None
