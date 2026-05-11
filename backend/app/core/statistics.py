"""Statistics computation engine using Polars."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

import polars as pl

from app.core.segmentation import TripSegment, extract_segment_data
from app.models.statistics import SegmentStatistics, DailySummary, MotionStateEnergy

BATTERY_CAPACITY_KWH = 160.0

# Heading thresholds (matching frontend EnergyBreakdown.tsx)
DS_HEADING_MIN, DS_HEADING_MAX = 240, 320
US_HEADING_MIN, US_HEADING_MAX = 60, 160


def compute_motion_state_energy(
    seg_df: pl.DataFrame,
    direction: str,
) -> dict[str, float]:
    """Compute energy consumed by motion state (forward/maneuvering/reversing/stopped).

    Mirrors the frontend EnergyBreakdown.tsx classification logic.
    """
    result = {
        "forward": 0.0, "maneuvering": 0.0, "reversing": 0.0, "stopped": 0.0, "total": 0.0,
        "forward_time": 0.0, "maneuvering_time": 0.0, "reversing_time": 0.0, "stopped_time": 0.0, "total_time": 0.0,
    }
    if seg_df.is_empty() or len(seg_df) < 2:
        return result

    timestamps = seg_df["timestamp"].to_list()
    speeds = seg_df["speed_over_ground"].to_list()
    headings = seg_df["heading"].to_list()
    powers = seg_df["motor_power_combined"].to_list()

    for i in range(len(timestamps) - 1):
        dt_s = (timestamps[i + 1] - timestamps[i]).total_seconds()
        dt_hours = dt_s / 3600.0

        # Skip gaps > 5 min (same as frontend)
        if dt_hours > 5.0 / 60.0:
            continue

        avg_power = (powers[i] + powers[i + 1]) / 2.0
        energy = avg_power * dt_hours

        speed = speeds[i]
        heading = headings[i]

        # Truly stationary — GPS heading unreliable below 0.1 kn
        if speed < 0.1:
            state = "stopped"
        # Low-speed band (0.1–0.5 kn): only detect reversing, otherwise stopped
        elif speed < 0.5:
            if direction == "downstream" and US_HEADING_MIN <= heading <= US_HEADING_MAX:
                state = "reversing"
            elif direction == "upstream" and DS_HEADING_MIN <= heading <= DS_HEADING_MAX:
                state = "reversing"
            else:
                state = "stopped"
        # Normal speed (>= 0.5 kn): full 4-state classification
        elif direction == "downstream" and DS_HEADING_MIN <= heading <= DS_HEADING_MAX:
            state = "forward"
        elif direction == "downstream" and US_HEADING_MIN <= heading <= US_HEADING_MAX:
            state = "reversing"
        elif direction == "upstream" and US_HEADING_MIN <= heading <= US_HEADING_MAX:
            state = "forward"
        elif direction == "upstream" and DS_HEADING_MIN <= heading <= DS_HEADING_MAX:
            state = "reversing"
        else:
            state = "maneuvering"

        result[state] += energy
        result["total"] += energy
        result[f"{state}_time"] += dt_hours
        result["total_time"] += dt_hours

    return result


def compute_segment_stats(df: pl.DataFrame, segment: TripSegment) -> SegmentStatistics:
    """Compute statistics for a single trip segment."""
    seg_df = extract_segment_data(df, segment)

    if seg_df.is_empty() or len(seg_df) < 2:
        return SegmentStatistics(
            segment_id=segment.segment_id,
            departure_station=segment.departure_station,
            arrival_station=segment.arrival_station,
            direction=segment.direction,
        )

    # Distance (km): sum of positive trip_nm deltas * 1.852
    # Uses cumulative positive deltas to handle odometer resets (jumps to 0)
    trip_vals = seg_df["trip_nm"].to_list()
    total_nm = 0.0
    for i in range(1, len(trip_vals)):
        delta = trip_vals[i] - trip_vals[i - 1]
        if delta > 0:
            total_nm += delta
    distance_km = total_nm * 1.852

    # Duration: sum of time deltas between consecutive active rows (SOG >= 0.5 kn)
    active_mask = seg_df["speed_over_ground"] >= 0.5
    active_ts = seg_df.filter(active_mask)["timestamp"].to_list()
    duration_s = 0.0
    for i in range(1, len(active_ts)):
        dt = (active_ts[i] - active_ts[i - 1]).total_seconds()
        # Only count if consecutive (gap <= 5s, i.e. ~5x the 1Hz sample rate)
        if dt <= 5.0:
            duration_s += dt

    # Motor Power Energy (kWh): trapezoidal integration with actual time deltas
    timestamps = seg_df["timestamp"].to_list()
    powers = seg_df["motor_power_combined"].to_list()
    motor_energy_kwh = 0.0
    for i in range(1, len(timestamps)):
        dt_s = (timestamps[i] - timestamps[i - 1]).total_seconds()
        avg_power = (powers[i] + powers[i - 1]) / 2.0
        motor_energy_kwh += avg_power * dt_s / 3600.0

    # SOC Energy (kWh): (first_SOC% - last_SOC%) * 160 / 100
    first_soc = seg_df["soc_percent"][0]
    last_soc = seg_df["soc_percent"][-1]
    soc_energy_kwh = (first_soc - last_soc) * BATTERY_CAPACITY_KWH / 100.0

    # HV Battery Energy (kWh): first - last capacity
    first_hv = seg_df["hv_battery_capacity"][0]
    last_hv = seg_df["hv_battery_capacity"][-1]
    hv_battery_energy_kwh = first_hv - last_hv

    # Energy Economy (kWh/km)
    energy_economy = motor_energy_kwh / distance_km if distance_km > 0 else None

    # Filter: active transit rows only (speed >= 0.5 kn)
    active_df = seg_df.filter(pl.col("speed_over_ground") >= 0.5)

    # Speed stats (active transit only)
    if len(active_df) > 0:
        moving_speeds = active_df["speed_over_ground"]
        avg_speed = moving_speeds.mean()
        min_speed = moving_speeds.min()
        max_speed = moving_speeds.max()
        mode_speed_vals = moving_speeds.mode().to_list()
        mode_speed = mode_speed_vals[0] if mode_speed_vals else avg_speed
    else:
        avg_speed = min_speed = max_speed = mode_speed = 0.0

    # Power stats (active transit only)
    if len(active_df) > 0:
        combined_power = active_df["motor_power_combined"]
        avg_power = combined_power.mean()
        min_power = combined_power.min()
        max_power = combined_power.max()
        mode_power_vals = combined_power.mode().to_list()
        mode_power = mode_power_vals[0] if mode_power_vals else avg_power

        # Per-motor averages (active transit only)
        avg_port = active_df["port_motor_power"].mean()
        avg_stbd = active_df["stbd_motor_power"].mean()
    else:
        avg_power = min_power = max_power = mode_power = 0.0
        avg_port = avg_stbd = 0.0

    return SegmentStatistics(
        segment_id=segment.segment_id,
        departure_station=segment.departure_station,
        arrival_station=segment.arrival_station,
        direction=segment.direction,
        distance_km=round(distance_km, 4),
        motor_energy_kwh=round(motor_energy_kwh, 4),
        soc_energy_kwh=round(soc_energy_kwh, 4),
        hv_battery_energy_kwh=round(hv_battery_energy_kwh, 4),
        energy_economy_kwh_per_km=round(energy_economy, 4) if energy_economy is not None else None,
        avg_speed=round(avg_speed, 2),
        min_speed=round(min_speed, 2),
        max_speed=round(max_speed, 2),
        mode_speed=round(mode_speed, 2),
        avg_power=round(avg_power, 2),
        min_power=round(min_power, 2),
        max_power=round(max_power, 2),
        mode_power=round(mode_power, 2),
        avg_port_power=round(avg_port, 2),
        avg_stbd_power=round(avg_stbd, 2),
        first_soc=round(first_soc, 2),
        last_soc=round(last_soc, 2),
        first_hv_capacity=round(first_hv, 4),
        last_hv_capacity=round(last_hv, 4),
        duration_seconds=round(duration_s, 2),
    )


def compute_all_stats(
    df: pl.DataFrame, segments: list[TripSegment]
) -> list[SegmentStatistics]:
    """Compute statistics for all trip segments."""
    return [compute_segment_stats(df, seg) for seg in segments]


def compute_daily_summary(stats: list[SegmentStatistics], date: str) -> DailySummary:
    """Aggregate segment stats into a daily summary."""
    if not stats:
        return DailySummary(date=date)

    downstream = [s for s in stats if s.direction == "downstream"]
    upstream = [s for s in stats if s.direction == "upstream"]

    ds_economies = [s.energy_economy_kwh_per_km for s in downstream if s.energy_economy_kwh_per_km is not None]
    us_economies = [s.energy_economy_kwh_per_km for s in upstream if s.energy_economy_kwh_per_km is not None]
    all_economies = ds_economies + us_economies

    return DailySummary(
        date=date,
        total_trips=len(stats),
        total_distance_km=sum(s.distance_km for s in stats),
        total_motor_energy_kwh=sum(s.motor_energy_kwh for s in stats),
        total_soc_energy_kwh=sum(s.soc_energy_kwh for s in stats),
        avg_energy_economy=sum(all_economies) / len(all_economies) if all_economies else None,
        downstream_trips=len(downstream),
        upstream_trips=len(upstream),
        avg_downstream_economy=sum(ds_economies) / len(ds_economies) if ds_economies else None,
        avg_upstream_economy=sum(us_economies) / len(us_economies) if us_economies else None,
    )


def export_stats_excel(
    stats: list[SegmentStatistics],
    date: str,
    weather_summary=None,
    segment_weather_map: dict | None = None,
) -> BytesIO:
    """Export statistics to Excel format matching V1 layout.

    Args:
        stats: List of segment statistics.
        date: Date string.
        weather_summary: Optional WeatherSummary for the date.
        segment_weather_map: Optional dict mapping segment_id to SegmentWeather.
    """
    import openpyxl
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Statistics"

    # Headers
    headers = [
        "", "Direction", "Distance (km)",
        "Avg Speed (kn)", "Min Speed (kn)", "Max Speed (kn)", "Mode Speed (kn)",
        "Avg Power (kW)", "Min Power (kW)", "Max Power (kW)", "Mode Power (kW)",
        "Motor Energy (kWh)", "Motor Economy (kWh/km)",
        "SOC Energy (kWh)", "SOC Economy (kWh/km)",
        "HV Battery Energy (kWh)", "HV Battery Economy (kWh/km)",
        "Duration (s)", "First SOC (%)", "Last SOC (%)",
    ]

    # Add weather columns if weather data available
    if segment_weather_map:
        headers.extend(["Temp (C)", "Wind (kn)", "Wind Dir", "Conditions"])

    header_fill = PatternFill(start_color="4ea72e", end_color="4ea72e", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    border_side = Side(style="thin", color="000000")
    border = Border(left=border_side, right=border_side, top=border_side, bottom=border_side)

    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    # Data rows
    for row_idx, s in enumerate(stats, 2):
        values = [
            s.segment_id, s.direction, s.distance_km,
            s.avg_speed, s.min_speed, s.max_speed, s.mode_speed,
            s.avg_power, s.min_power, s.max_power, s.mode_power,
            s.motor_energy_kwh, s.energy_economy_kwh_per_km or 0,
            s.soc_energy_kwh, s.soc_energy_kwh / s.distance_km if s.distance_km > 0 else 0,
            s.hv_battery_energy_kwh, s.hv_battery_energy_kwh / s.distance_km if s.distance_km > 0 else 0,
            s.duration_seconds, s.first_soc, s.last_soc,
        ]

        # Add weather columns if available
        if segment_weather_map:
            sw = segment_weather_map.get(f"{date}_{s.segment_id}")
            if sw:
                values.extend([
                    sw.temperature_c,
                    sw.wind_speed_kn,
                    sw.wind_direction_label or "",
                    sw.weather_description or "",
                ])
            else:
                values.extend([None, None, "", ""])

        for col_idx, v in enumerate(values, 1):
            cell = ws.cell(row=row_idx, column=col_idx, value=v)
            cell.border = border
            cell.alignment = Alignment(horizontal="center")
            if isinstance(v, float):
                cell.number_format = "0.00"

    # Auto-fit column widths
    for col_idx in range(1, len(headers) + 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = 16

    # Weather summary sheet
    if weather_summary:
        _add_weather_sheet(wb, weather_summary, border)

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def _add_weather_sheet(wb, weather_summary, border) -> None:
    """Add a Weather sheet to the workbook."""
    from openpyxl.styles import PatternFill, Font, Alignment

    ws = wb.create_sheet("Weather")

    header_fill = PatternFill(start_color="2196F3", end_color="2196F3", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")

    # Daily summary section
    summary_headers = [
        "Date", "Temp Min (C)", "Temp Max (C)", "Temp Avg (C)",
        "Wind Avg (kn)", "Max Gust (kn)", "Dominant Wind Dir",
        "Total Precip (mm)", "Avg Cloud Cover (%)", "Avg Humidity (%)",
        "Avg Wave Height (m)", "Avg Current Velocity (m/s)",
    ]
    for col_idx, h in enumerate(summary_headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
        cell.border = border

    summary_values = [
        weather_summary.date,
        weather_summary.temp_min_c,
        weather_summary.temp_max_c,
        weather_summary.temp_avg_c,
        weather_summary.wind_avg_kn,
        weather_summary.wind_max_gust_kn,
        weather_summary.wind_dominant_direction,
        weather_summary.total_precipitation_mm,
        weather_summary.avg_cloud_cover,
        weather_summary.avg_humidity,
        weather_summary.avg_wave_height_m,
        weather_summary.avg_current_velocity_ms,
    ]
    for col_idx, v in enumerate(summary_values, 1):
        cell = ws.cell(row=2, column=col_idx, value=v)
        cell.border = border
        cell.alignment = Alignment(horizontal="center")
        if isinstance(v, float):
            cell.number_format = "0.00"

    # Hourly detail section (starting at row 5)
    hourly_headers = [
        "Time", "Temp (C)", "Humidity (%)", "Wind (kn)", "Wind Dir (deg)",
        "Gusts (kn)", "Precip (mm)", "Cloud Cover (%)", "Weather",
        "Pressure (hPa)", "Visibility (m)",
        "Wave Height (m)", "Wave Dir (deg)", "Wave Period (s)",
    ]
    from app.core.weather import wmo_code_to_description

    for col_idx, h in enumerate(hourly_headers, 1):
        cell = ws.cell(row=4, column=col_idx, value=h)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
        cell.border = border

    for i, hw in enumerate(weather_summary.hourly_weather):
        row = 5 + i
        # Find matching marine data
        marine = None
        if i < len(weather_summary.hourly_marine):
            marine = weather_summary.hourly_marine[i]

        values = [
            hw.time, hw.temperature_c, hw.relative_humidity,
            hw.wind_speed_kn, hw.wind_direction_deg, hw.wind_gusts_kn,
            hw.precipitation_mm, hw.cloud_cover_percent,
            wmo_code_to_description(hw.weather_code) or "",
            hw.pressure_msl_hpa, hw.visibility_m,
            marine.wave_height_m if marine else None,
            marine.wave_direction_deg if marine else None,
            marine.wave_period_s if marine else None,
        ]
        for col_idx, v in enumerate(values, 1):
            cell = ws.cell(row=row, column=col_idx, value=v)
            cell.border = border
            cell.alignment = Alignment(horizontal="center")
            if isinstance(v, float):
                cell.number_format = "0.00"

    for col_idx in range(1, len(hourly_headers) + 1):
        ws.column_dimensions[ws.cell(row=1, column=col_idx).column_letter].width = 16


def export_stats_csv(stats: list[SegmentStatistics]) -> str:
    """Export statistics as CSV string."""
    rows = [s.model_dump() for s in stats]
    df = pl.DataFrame(rows)
    return df.write_csv()


def export_telemetry_excel(df: pl.DataFrame, title: str = "Vessel Telemetry") -> BytesIO:
    """Export vessel telemetry data to Excel.

    Matches the reference format from 20251206_converted.xlsx:
    green header, no data borders, human-readable column names with units.
    """
    from datetime import datetime

    import openpyxl
    from openpyxl.styles import PatternFill, Font, Alignment

    # Column mapping: parquet name → (Excel header, number format)
    # Order matters — this defines the column order in the output
    COLUMN_MAP: list[tuple[str, str, str]] = [
        ("timestamp",              "Timestamp",               ""),
        ("soc_percent",            "SOC (%)",                 "General"),
        ("latitude",               "Latitude",                "0.000000"),
        ("longitude",              "Longitude",               "0.000000"),
        ("hv_battery_capacity",    "HV Battery Capacity (kWh)", "General"),
        ("motor_power_combined",   "Motor Power Combined (kW)", "General"),
        ("port_motor_power",       "Port Motor Power (kW)",   "General"),
        ("stbd_motor_power",       "Stbd Motor Power (kW)",   "General"),
        ("speed_over_ground",      "Speed Over Ground (kn)",  "General"),
        ("trip_nm",                "Trip (NM)",               "General"),
        ("heading",                "Heading (deg)",           "General"),
        ("battery_power",          "Battery Power (kW)",      "General"),
        ("vessel_state",           "Vessel State",            ""),
        ("sog_valid",              "GPS Valid",               "General"),
        ("port_soc_percent",       "Port SOC (%)",            "General"),
        ("port_rpm",               "Port RPM",                "General"),
        ("stbd_rpm",               "Stbd RPM",                "General"),
        ("port_throttle",          "Port Throttle",           "General"),
        ("stbd_throttle",          "Stbd Throttle",           "General"),
        ("heading_destination",    "Heading to Dest (deg)",   "General"),
        ("distance_destination",   "Distance to Dest (m)",    "General"),
        # Segment context columns (only present in full-day export)
        ("segment_from",           "Segment From",            ""),
        ("segment_to",             "Segment To",              ""),
        ("segment_direction",      "Direction",               ""),
    ]

    # Build ordered list of (parquet_col, header, fmt) for columns present in df
    df_cols = set(df.columns)
    ordered = [(pc, hdr, fmt) for pc, hdr, fmt in COLUMN_MAP if pc in df_cols]
    # Append any remaining columns not in the map (future-proof)
    mapped_cols = {pc for pc, _, _ in ordered}
    for col in df.columns:
        if col not in mapped_cols:
            ordered.append((col, col, "General"))

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title[:31]

    header_fill = PatternFill(start_color="4EA72E", end_color="4EA72E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")

    # Write headers
    for col_idx, (_, header, _) in enumerate(ordered, 1):
        cell = ws.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # Pre-extract column data as lists for speed
    col_data = [df[pc].to_list() for pc, _, _ in ordered]
    col_fmts = [fmt for _, _, fmt in ordered]
    col_parquet = [pc for pc, _, _ in ordered]
    n_rows = len(df)

    for row_idx in range(n_rows):
        for col_idx, (values, fmt, pc) in enumerate(
            zip(col_data, col_fmts, col_parquet), 1
        ):
            val = values[row_idx]

            # Timestamp formatting: convert to DD/MM/YYYY  HH:MM string
            if pc == "timestamp" and val is not None:
                if isinstance(val, datetime):
                    val = val.strftime("%d/%m/%Y  %H:%M")
                elif isinstance(val, str) and len(val) >= 16:
                    # Already a string — reformat if ISO
                    try:
                        dt = datetime.fromisoformat(val)
                        val = dt.strftime("%d/%m/%Y  %H:%M")
                    except (ValueError, TypeError):
                        pass

            cell = ws.cell(row=row_idx + 2, column=col_idx, value=val)

            # Number formatting
            if fmt and isinstance(val, (int, float)):
                cell.number_format = fmt

    # Column widths
    for col_idx in range(1, len(ordered) + 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = 15

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def export_stats_parquet(stats: list[SegmentStatistics]) -> bytes:
    """Export statistics as Parquet bytes."""
    rows = [s.model_dump() for s in stats]
    df = pl.DataFrame(rows)
    buf = BytesIO()
    df.write_parquet(buf)
    return buf.getvalue()
