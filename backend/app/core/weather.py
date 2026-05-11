"""Weather and marine data fetching from Open-Meteo API."""

from __future__ import annotations

import logging
from datetime import datetime

import httpx

from app.models.weather import (
    HourlyWeather,
    HourlyMarine,
    WeatherSummary,
    SegmentWeather,
)

logger = logging.getLogger(__name__)

# Pasig River midpoint
LATITUDE = 14.5873
LONGITUDE = 121.0107
TIMEZONE = "Asia/Manila"

WEATHER_API_URL = "https://archive-api.open-meteo.com/v1/archive"
MARINE_API_URL = "https://marine-api.open-meteo.com/v1/marine"

WEATHER_HOURLY_VARS = (
    "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,"
    "wind_gusts_10m,precipitation,cloud_cover,weather_code,pressure_msl,visibility"
)

MARINE_HOURLY_VARS = (
    "wave_height,wave_direction,wave_period,"
    "ocean_current_velocity,ocean_current_direction,"
    "sea_surface_temperature"
)

# WMO Weather interpretation codes
WMO_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snowfall",
    73: "Moderate snowfall",
    75: "Heavy snowfall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}

COMPASS_DIRECTIONS = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
]


def wmo_code_to_description(code: int | None) -> str | None:
    """Decode WMO weather code to human-readable description."""
    if code is None:
        return None
    return WMO_CODES.get(code, f"Unknown ({code})")


def degrees_to_compass(deg: float | None) -> str | None:
    """Convert 0-360 degrees to compass direction (N/NE/E/etc.)."""
    if deg is None:
        return None
    idx = round(deg / 22.5) % 16
    return COMPASS_DIRECTIONS[idx]


def fetch_weather(date: str) -> dict | None:
    """Fetch historical weather data from Open-Meteo for a given date.

    Args:
        date: Date string in YYYY-MM-DD format.

    Returns:
        Raw API response dict, or None on failure.
    """
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(
                WEATHER_API_URL,
                params={
                    "latitude": LATITUDE,
                    "longitude": LONGITUDE,
                    "start_date": date,
                    "end_date": date,
                    "timezone": TIMEZONE,
                    "wind_speed_unit": "kn",
                    "hourly": WEATHER_HOURLY_VARS,
                },
            )
            resp.raise_for_status()
            return resp.json()
    except Exception as e:
        logger.warning("Failed to fetch weather for %s: %s", date, e)
        return None


def fetch_marine(date: str) -> dict | None:
    """Fetch marine data from Open-Meteo for a given date.

    Args:
        date: Date string in YYYY-MM-DD format.

    Returns:
        Raw API response dict, or None on failure.
    """
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(
                MARINE_API_URL,
                params={
                    "latitude": LATITUDE,
                    "longitude": LONGITUDE,
                    "start_date": date,
                    "end_date": date,
                    "timezone": TIMEZONE,
                    "hourly": MARINE_HOURLY_VARS,
                },
            )
            resp.raise_for_status()
            return resp.json()
    except Exception as e:
        logger.warning("Failed to fetch marine data for %s: %s", date, e)
        return None


def _parse_hourly_weather(data: dict) -> list[HourlyWeather]:
    """Parse Open-Meteo weather response into HourlyWeather list."""
    hourly = data.get("hourly", {})
    times = hourly.get("time", [])
    result = []
    for i, t in enumerate(times):
        result.append(HourlyWeather(
            time=t,
            temperature_c=_get_val(hourly, "temperature_2m", i),
            relative_humidity=_get_val(hourly, "relative_humidity_2m", i),
            wind_speed_kn=_get_val(hourly, "wind_speed_10m", i),
            wind_direction_deg=_get_val(hourly, "wind_direction_10m", i),
            wind_gusts_kn=_get_val(hourly, "wind_gusts_10m", i),
            precipitation_mm=_get_val(hourly, "precipitation", i),
            cloud_cover_percent=_get_val(hourly, "cloud_cover", i),
            weather_code=_get_val(hourly, "weather_code", i),
            pressure_msl_hpa=_get_val(hourly, "pressure_msl", i),
            visibility_m=_get_val(hourly, "visibility", i),
        ))
    return result


def _parse_hourly_marine(data: dict) -> list[HourlyMarine]:
    """Parse Open-Meteo marine response into HourlyMarine list."""
    hourly = data.get("hourly", {})
    times = hourly.get("time", [])
    result = []
    for i, t in enumerate(times):
        result.append(HourlyMarine(
            time=t,
            wave_height_m=_get_val(hourly, "wave_height", i),
            wave_direction_deg=_get_val(hourly, "wave_direction", i),
            wave_period_s=_get_val(hourly, "wave_period", i),
            ocean_current_velocity_ms=_get_val(hourly, "ocean_current_velocity", i),
            ocean_current_direction_deg=_get_val(hourly, "ocean_current_direction", i),
            sea_surface_temperature_c=_get_val(hourly, "sea_surface_temperature", i),
        ))
    return result


def _get_val(hourly: dict, key: str, idx: int):
    """Safely get a value from the hourly arrays."""
    arr = hourly.get(key, [])
    if idx < len(arr):
        return arr[idx]
    return None


def _safe_avg(values: list[float | None]) -> float | None:
    """Compute average of non-None values."""
    valid = [v for v in values if v is not None]
    return sum(valid) / len(valid) if valid else None


def _compute_summary(
    date: str,
    hourly_weather: list[HourlyWeather],
    hourly_marine: list[HourlyMarine],
) -> WeatherSummary:
    """Compute daily summary from hourly observations."""
    temps = [h.temperature_c for h in hourly_weather]
    valid_temps = [t for t in temps if t is not None]

    winds = [h.wind_speed_kn for h in hourly_weather]
    gusts = [h.wind_gusts_kn for h in hourly_weather]
    precips = [h.precipitation_mm for h in hourly_weather]
    valid_precips = [p for p in precips if p is not None]

    # Dominant wind direction: most common compass direction
    wind_dirs = [h.wind_direction_deg for h in hourly_weather if h.wind_direction_deg is not None]
    dominant_dir = None
    if wind_dirs:
        compass_labels = [degrees_to_compass(d) for d in wind_dirs]
        from collections import Counter
        counts = Counter(compass_labels)
        dominant_dir = counts.most_common(1)[0][0]

    wave_heights = [h.wave_height_m for h in hourly_marine]
    current_vels = [h.ocean_current_velocity_ms for h in hourly_marine]

    return WeatherSummary(
        date=date,
        temp_min_c=min(valid_temps) if valid_temps else None,
        temp_max_c=max(valid_temps) if valid_temps else None,
        temp_avg_c=_safe_avg(temps),
        wind_avg_kn=_safe_avg(winds),
        wind_max_gust_kn=max((g for g in gusts if g is not None), default=None),
        wind_dominant_direction=dominant_dir,
        total_precipitation_mm=sum(valid_precips) if valid_precips else None,
        avg_cloud_cover=_safe_avg([h.cloud_cover_percent for h in hourly_weather]),
        avg_humidity=_safe_avg([h.relative_humidity for h in hourly_weather]),
        avg_wave_height_m=_safe_avg(wave_heights),
        avg_current_velocity_ms=_safe_avg(current_vels),
        hourly_weather=hourly_weather,
        hourly_marine=hourly_marine,
    )


def fetch_and_store_weather(date: str, storage_module) -> WeatherSummary | None:
    """Orchestrator: fetch weather + marine data, compute summary, store in DuckDB.

    Args:
        date: Date string in YYYY-MM-DD format.
        storage_module: The storage module (app.core.storage) for DB access.

    Returns:
        WeatherSummary if successful, None if fetch failed.
    """
    # Check cache first
    if storage_module.has_weather(date):
        logger.info("Weather for %s already cached, loading from DB", date)
        return _load_weather_from_db(date, storage_module)

    logger.info("Fetching weather for %s from Open-Meteo...", date)

    weather_data = fetch_weather(date)
    marine_data = fetch_marine(date)

    if weather_data is None and marine_data is None:
        logger.warning("No weather or marine data available for %s", date)
        return None

    hourly_weather = _parse_hourly_weather(weather_data) if weather_data else []
    hourly_marine = _parse_hourly_marine(marine_data) if marine_data else []

    summary = _compute_summary(date, hourly_weather, hourly_marine)

    # Store in DuckDB
    rows = _build_storage_rows(date, hourly_weather, hourly_marine)
    if rows:
        storage_module.store_weather_hourly(date, rows)

    return summary


def _load_weather_from_db(date: str, storage_module) -> WeatherSummary:
    """Reconstruct a WeatherSummary from stored DuckDB rows."""
    rows = storage_module.get_weather_hourly(date)

    hourly_weather = []
    hourly_marine = []

    for r in rows:
        hourly_weather.append(HourlyWeather(
            time=r["time"],
            temperature_c=r.get("temperature_c"),
            relative_humidity=r.get("relative_humidity"),
            wind_speed_kn=r.get("wind_speed_kn"),
            wind_direction_deg=r.get("wind_direction_deg"),
            wind_gusts_kn=r.get("wind_gusts_kn"),
            precipitation_mm=r.get("precipitation_mm"),
            cloud_cover_percent=r.get("cloud_cover_percent"),
            weather_code=r.get("weather_code"),
            pressure_msl_hpa=r.get("pressure_msl_hpa"),
            visibility_m=r.get("visibility_m"),
        ))
        hourly_marine.append(HourlyMarine(
            time=r["time"],
            wave_height_m=r.get("wave_height_m"),
            wave_direction_deg=r.get("wave_direction_deg"),
            wave_period_s=r.get("wave_period_s"),
            ocean_current_velocity_ms=r.get("ocean_current_velocity_ms"),
            ocean_current_direction_deg=r.get("ocean_current_direction_deg"),
            sea_surface_temperature_c=r.get("sea_surface_temperature_c"),
        ))

    return _compute_summary(date, hourly_weather, hourly_marine)


def _build_storage_rows(
    date: str,
    hourly_weather: list[HourlyWeather],
    hourly_marine: list[HourlyMarine],
) -> list[dict]:
    """Build flat rows for DuckDB storage, merging weather + marine by time."""
    # Index marine by time for fast lookup
    marine_by_time: dict[str, HourlyMarine] = {m.time: m for m in hourly_marine}

    rows = []
    for w in hourly_weather:
        m = marine_by_time.get(w.time)
        rows.append({
            "date": date,
            "time": w.time,
            "temperature_c": w.temperature_c,
            "relative_humidity": w.relative_humidity,
            "wind_speed_kn": w.wind_speed_kn,
            "wind_direction_deg": w.wind_direction_deg,
            "wind_gusts_kn": w.wind_gusts_kn,
            "precipitation_mm": w.precipitation_mm,
            "cloud_cover_percent": w.cloud_cover_percent,
            "weather_code": w.weather_code,
            "pressure_msl_hpa": w.pressure_msl_hpa,
            "visibility_m": w.visibility_m,
            "wave_height_m": m.wave_height_m if m else None,
            "wave_direction_deg": m.wave_direction_deg if m else None,
            "wave_period_s": m.wave_period_s if m else None,
            "ocean_current_velocity_ms": m.ocean_current_velocity_ms if m else None,
            "ocean_current_direction_deg": m.ocean_current_direction_deg if m else None,
            "sea_surface_temperature_c": m.sea_surface_temperature_c if m else None,
        })

    # Add marine-only times (if any marine times not in weather)
    weather_times = {w.time for w in hourly_weather}
    for m in hourly_marine:
        if m.time not in weather_times:
            rows.append({
                "date": date,
                "time": m.time,
                "temperature_c": None,
                "relative_humidity": None,
                "wind_speed_kn": None,
                "wind_direction_deg": None,
                "wind_gusts_kn": None,
                "precipitation_mm": None,
                "cloud_cover_percent": None,
                "weather_code": None,
                "pressure_msl_hpa": None,
                "visibility_m": None,
                "wave_height_m": m.wave_height_m,
                "wave_direction_deg": m.wave_direction_deg,
                "wave_period_s": m.wave_period_s,
                "ocean_current_velocity_ms": m.ocean_current_velocity_ms,
                "ocean_current_direction_deg": m.ocean_current_direction_deg,
                "sea_surface_temperature_c": m.sea_surface_temperature_c,
            })

    return rows


def get_segment_weather(
    segment_departure_time: str,
    hourly_weather: list[HourlyWeather],
    hourly_marine: list[HourlyMarine],
) -> SegmentWeather:
    """Match a segment's departure time to the nearest hourly weather reading.

    Args:
        segment_departure_time: ISO 8601 datetime string of segment departure.
        hourly_weather: List of hourly weather observations.
        hourly_marine: List of hourly marine observations.

    Returns:
        SegmentWeather with matched conditions.
    """
    if not hourly_weather:
        return SegmentWeather()

    # Parse departure time — handle both datetime and date-only
    try:
        dep_dt = datetime.fromisoformat(segment_departure_time)
    except (ValueError, TypeError):
        return SegmentWeather()

    # Find nearest hourly weather by time difference
    best_weather: HourlyWeather | None = None
    best_diff = float("inf")
    for hw in hourly_weather:
        try:
            hw_dt = datetime.fromisoformat(hw.time)
            diff = abs((dep_dt - hw_dt).total_seconds())
            if diff < best_diff:
                best_diff = diff
                best_weather = hw
        except (ValueError, TypeError):
            continue

    # Find nearest marine
    best_marine: HourlyMarine | None = None
    best_marine_diff = float("inf")
    for hm in hourly_marine:
        try:
            hm_dt = datetime.fromisoformat(hm.time)
            diff = abs((dep_dt - hm_dt).total_seconds())
            if diff < best_marine_diff:
                best_marine_diff = diff
                best_marine = hm
        except (ValueError, TypeError):
            continue

    return SegmentWeather(
        temperature_c=best_weather.temperature_c if best_weather else None,
        wind_speed_kn=best_weather.wind_speed_kn if best_weather else None,
        wind_direction_deg=best_weather.wind_direction_deg if best_weather else None,
        wind_direction_label=degrees_to_compass(best_weather.wind_direction_deg) if best_weather else None,
        precipitation_mm=best_weather.precipitation_mm if best_weather else None,
        cloud_cover_percent=best_weather.cloud_cover_percent if best_weather else None,
        weather_description=wmo_code_to_description(best_weather.weather_code) if best_weather else None,
        wave_height_m=best_marine.wave_height_m if best_marine else None,
    )
