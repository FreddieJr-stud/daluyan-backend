"""Data query and export endpoints."""

from __future__ import annotations

from datetime import datetime
from io import BytesIO

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.config import settings
from app.core.stations import STATIONS
from app.core.storage import get_processed_dates, get_idle_dates
from app.services.pipeline import (
    get_segments,
    get_segment_telemetry,
    get_gps_track,
    get_weather,
    get_segment_weather_for_date,
    build_comparison_data,
    _stats_cache,
    _daily_cache,
    _weather_cache,
)
from app.core.statistics import export_stats_excel, export_stats_csv, export_stats_parquet, export_telemetry_excel
from app.core.chart_export import ChartExcelRequest, build_chart_excel
from app.core.ingestion import get_vessel_field_categories, parse_raw_csv_full

router = APIRouter(prefix="/api/data", tags=["data"])


@router.get("/existing-dates")
async def existing_dates() -> list[str]:
    """Return dates that already have processed data."""
    return get_processed_dates()


@router.get("/idle-dates")
async def idle_dates() -> list[str]:
    """Return dates where ferry was idle (non-operating days)."""
    return get_idle_dates()


@router.get("/compare")
async def compare(
    dates: str = Query(..., description="Comma-separated YYYY-MM-DD dates"),
) -> dict:
    """Compare statistics across multiple dates."""
    date_list = [d.strip() for d in dates.split(",") if d.strip()]
    if not date_list:
        raise HTTPException(400, "At least one date required")
    result = build_comparison_data(date_list)
    return result.model_dump()


@router.get("/segments")
async def list_segments(
    date: str | None = None,
    direction: str | None = None,
) -> list[dict]:
    """List trip segments with optional date and direction filters."""
    return get_segments(date, direction)


@router.get("/segments/{segment_id}/telemetry")
async def segment_telemetry(segment_id: str):
    """Get raw telemetry data for a specific segment."""
    df = get_segment_telemetry(segment_id)
    if df is None:
        raise HTTPException(404, f"Segment {segment_id} not found")
    return df.to_dicts()


@router.get("/statistics")
async def statistics(
    date: str | None = None,
    direction: str | None = None,
) -> list[dict]:
    """Get segment statistics with optional filters."""
    return get_segments(date, direction)


@router.get("/statistics/summary")
async def statistics_summary(date: str | None = None) -> dict:
    """Get aggregated daily summary statistics."""
    if date and date in _daily_cache:
        return _daily_cache[date].model_dump()

    # Return all summaries
    return {k: v.model_dump() for k, v in _daily_cache.items()}


@router.get("/gps-track/{segment_id}")
async def gps_track(segment_id: str) -> list[dict]:
    """Get GPS coordinates for map rendering."""
    track = get_gps_track(segment_id)
    if track is None:
        raise HTTPException(404, f"Segment {segment_id} not found")
    return track


@router.get("/stations")
async def stations() -> list[dict]:
    """Get the station registry."""
    return [
        {
            "name": s.name,
            "latitude": s.latitude,
            "longitude": s.longitude,
            "geofence_radius_m": s.geofence_radius_m,
            "active": s.active,
            "order": s.order,
        }
        for s in STATIONS
    ]


@router.get("/weather")
async def weather(date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$")):
    """Get weather summary for a date."""
    summary = get_weather(date)
    if summary is None:
        raise HTTPException(404, f"No weather data for date {date}")
    return summary.model_dump()


@router.get("/weather/segment/{segment_id}")
async def weather_segment(segment_id: str):
    """Get weather at the time of a specific segment's departure."""
    # Extract date from segment_id (format: "2026-02-09_trip_N")
    parts = segment_id.split("_")
    if len(parts) < 2:
        raise HTTPException(400, "Invalid segment ID format")
    date = parts[0]

    seg_weather_map = get_segment_weather_for_date(date)
    if segment_id not in seg_weather_map:
        raise HTTPException(404, f"No weather data for segment {segment_id}")
    return seg_weather_map[segment_id].model_dump()


@router.get("/export/statistics/{date}")
async def export_statistics(
    date: str,
    format: str = Query("excel", pattern="^(excel|csv|parquet|json)$"),
):
    """Export statistics in various formats."""
    stats = _stats_cache.get(date)
    if not stats:
        raise HTTPException(404, f"No statistics for date {date}")

    if format == "excel":
        weather_summary = get_weather(date)
        seg_weather_map = get_segment_weather_for_date(date) if weather_summary else None
        # Convert SegmentWeather models to the dict format expected
        seg_weather_dict = {k: v for k, v in seg_weather_map.items()} if seg_weather_map else None
        buf = export_stats_excel(stats, date, weather_summary=weather_summary, segment_weather_map=seg_weather_dict)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename=statistics_{date}.xlsx"},
        )
    elif format == "csv":
        csv_str = export_stats_csv(stats)
        return StreamingResponse(
            iter([csv_str]),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=statistics_{date}.csv"},
        )
    elif format == "parquet":
        data = export_stats_parquet(stats)
        return StreamingResponse(
            iter([data]),
            media_type="application/octet-stream",
            headers={"Content-Disposition": f"attachment; filename=statistics_{date}.parquet"},
        )
    elif format == "json":
        return [s.model_dump() for s in stats]


@router.get("/segments/{segment_id}/telemetry/export")
async def export_segment_telemetry(segment_id: str):
    """Export vessel telemetry for a single segment as Excel."""
    df = get_segment_telemetry(segment_id)
    if df is None:
        raise HTTPException(404, f"Segment {segment_id} not found")

    buf = export_telemetry_excel(df, title="Segment Telemetry")
    safe_id = segment_id.replace("/", "_")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=telemetry_{safe_id}.xlsx"},
    )


@router.get("/telemetry/export")
async def export_full_day_telemetry(date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$")):
    """Export all vessel telemetry for a date as Excel."""
    import polars as pl

    # Find all segments for this date and combine their telemetry
    segs = get_segments(date)
    if not segs:
        raise HTTPException(404, f"No data for date {date}")

    dfs = []
    for seg in segs:
        seg_df = get_segment_telemetry(seg["segment_id"])
        if seg_df is not None:
            # Add segment context columns
            seg_df = seg_df.with_columns(
                pl.lit(seg.get("departure_station", "")).alias("segment_from"),
                pl.lit(seg.get("arrival_station", "")).alias("segment_to"),
                pl.lit(seg.get("direction", "")).alias("segment_direction"),
            )
            dfs.append(seg_df)

    if not dfs:
        raise HTTPException(404, f"No telemetry data for date {date}")

    combined = pl.concat(dfs).sort("timestamp")
    buf = export_telemetry_excel(combined, title="Full Day Telemetry")
    safe_date = date.replace("-", "")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=telemetry_{safe_date}.xlsx"},
    )


# --------------------------------------------------------------------------- #
# Chart-in-Excel export
# --------------------------------------------------------------------------- #

@router.post("/export/chart-excel")
async def export_chart_excel(req: ChartExcelRequest):
    """Generate Excel with data table + native chart."""
    buf = build_chart_excel(req)
    safe_name = req.filename.replace(" ", "_")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.xlsx"'},
    )


# --------------------------------------------------------------------------- #
# Full raw-field export
# --------------------------------------------------------------------------- #

@router.get("/vessel-fields")
async def vessel_fields() -> dict:
    """Return the categorised list of all raw vessel JSON fields."""
    categories = get_vessel_field_categories(settings.raw_dir)
    if not categories:
        raise HTTPException(404, "No raw CSV files found to discover fields")
    return {"categories": categories}


class CustomExportRequest(BaseModel):
    date: str       # "2025-10-01"
    fields: list[str]  # raw JSON field names to include


@router.post("/telemetry/export-custom")
async def export_custom_telemetry(req: CustomExportRequest):
    """Export selected raw vessel fields for all segments of a date as Excel."""
    import openpyxl
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import PatternFill, Font, Alignment

    # 1. Find raw CSV files for the date
    raw_date = req.date.replace("-", "")  # "20251001"
    csv_paths = []
    for suffix in ["_AM.csv", "_PM.csv"]:
        p = settings.raw_dir / f"{raw_date}{suffix}"
        if p.exists():
            csv_paths.append(p)
    if not csv_paths:
        raise HTTPException(404, f"No raw CSV files found for date {req.date}")

    # 2. Get segments for the date from DuckDB
    segs = get_segments(req.date)
    if not segs:
        raise HTTPException(404, f"No segments found for date {req.date}")

    # Build time ranges per segment, sorted by departure time
    seg_ranges: list[dict] = []
    for seg in segs:
        dep = seg.get("departure_time")
        arr = seg.get("arrival_time")
        if not dep or not arr:
            continue
        if isinstance(dep, str):
            dep = datetime.fromisoformat(dep)
        if isinstance(arr, str):
            arr = datetime.fromisoformat(arr)
        seg_ranges.append({
            "segment_id": seg["segment_id"],
            "direction": seg.get("direction", ""),
            "dep": dep,
            "arr": arr,
        })
    seg_ranges.sort(key=lambda s: s["dep"])

    # 3. Parse only the requested fields from raw CSVs
    requested = set(req.fields)
    all_rows = parse_raw_csv_full(csv_paths, fields=requested)
    if not all_rows:
        raise HTTPException(404, "No parseable vessel rows in raw CSVs")

    # 4. Parse timestamps and assign each row to a segment in a single pass.
    #    Segments are sorted by departure, so we can short-circuit once past
    #    the last segment's arrival.
    _strptime = datetime.strptime
    seg_buckets: dict[str, list[tuple[str, dict]]] = {s["segment_id"]: [] for s in seg_ranges}
    last_arr = max(s["arr"] for s in seg_ranges) if seg_ranges else None

    for row in all_rows:
        ts_str = row.pop("timestamp", "")
        try:
            ts = _strptime(ts_str, "%Y/%m/%d %H:%M:%S.%f")
        except (ValueError, TypeError):
            try:
                ts = _strptime(ts_str, "%Y/%m/%d %H:%M:%S")
            except (ValueError, TypeError):
                continue
        if last_arr and ts > last_arr:
            continue
        for s in seg_ranges:
            if s["dep"] <= ts <= s["arr"]:
                seg_buckets[s["segment_id"]].append(
                    (ts.strftime("%d/%m/%Y  %H:%M:%S"), row)
                )
                break

    # Free the big list early
    del all_rows

    # Re-sort seg_ranges for output: downstream first, then upstream
    seg_ranges.sort(key=lambda s: (0 if s["direction"] == "downstream" else 1, s["dep"]))

    # 5. Build Excel workbook in write-only mode (streams rows, far less memory)
    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet("Telemetry")

    columns = ["Direction", "Segment ID", "Timestamp"] + list(req.fields)
    n_cols = len(columns)

    # Pre-create reusable style objects
    header_fill = PatternFill(start_color="4EA72E", end_color="4EA72E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
    center_align = Alignment(horizontal="center")
    fmt_float = "0.00"

    ds_fills = [
        PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid"),
        PatternFill(start_color="E8F5E9", end_color="E8F5E9", fill_type="solid"),
    ]
    us_fills = [
        PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid"),
        PatternFill(start_color="FFF8E1", end_color="FFF8E1", fill_type="solid"),
    ]

    # Header row
    header_cells = []
    for header in columns:
        c = WriteOnlyCell(ws, value=header)
        c.fill = header_fill
        c.font = header_font
        c.alignment = header_align
        header_cells.append(c)
    ws.append(header_cells)

    # Data rows
    field_list = req.fields  # local ref
    for seg_info in seg_ranges:
        sid = seg_info["segment_id"]
        direction = seg_info["direction"]
        bucket = seg_buckets.get(sid)
        if not bucket:
            continue

        fills = ds_fills if direction == "downstream" else us_fills

        for row_i, (ts_fmt, data) in enumerate(bucket):
            fill = fills[row_i % 2]
            row_cells: list[WriteOnlyCell] = []
            for i in range(n_cols):
                if i == 0:
                    val = direction
                elif i == 1:
                    val = sid
                elif i == 2:
                    val = ts_fmt
                else:
                    val = data.get(field_list[i - 3])
                c = WriteOnlyCell(ws, value=val)
                c.fill = fill
                c.alignment = center_align
                if isinstance(val, float):
                    c.number_format = fmt_float
                row_cells.append(c)
            ws.append(row_cells)

    # Column widths
    for col_idx in range(1, n_cols + 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = 18

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)

    safe_date = req.date.replace("-", "")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=telemetry_custom_{safe_date}.xlsx"},
    )


# --------------------------------------------------------------------------- #
# Off-data export
# --------------------------------------------------------------------------- #

@router.get("/off-dates")
async def off_dates() -> list[str]:
    """Return dates that have _off CSV files available."""
    import re
    seen: set[str] = set()
    for p in sorted(settings.raw_dir.glob("*_off.csv")):
        m = re.match(r"(\d{4})(\d{2})(\d{2})_", p.name)
        if m:
            seen.add(f"{m.group(1)}-{m.group(2)}-{m.group(3)}")
    return sorted(seen)


class OffExportRequest(BaseModel):
    date: str          # "2025-09-30"
    fields: list[str]  # raw JSON field names


@router.post("/telemetry/export-off")
async def export_off_telemetry(req: OffExportRequest):
    """Export off-data vessel telemetry as a flat Excel file with bordered white cells."""
    import openpyxl
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side

    # 1. Find _off CSV files for the date
    raw_date = req.date.replace("-", "")
    csv_paths = []
    for suffix in ["_AM_off.csv", "_PM_off.csv"]:
        p = settings.raw_dir / f"{raw_date}{suffix}"
        if p.exists():
            csv_paths.append(p)
    if not csv_paths:
        raise HTTPException(404, f"No off-data CSV files found for date {req.date}")

    # 2. Parse only the requested fields
    requested = set(req.fields)
    all_rows = parse_raw_csv_full(csv_paths, fields=requested)
    if not all_rows:
        raise HTTPException(404, "No parseable vessel rows in off-data CSVs")

    # 3. Parse and sort by timestamp
    _strptime = datetime.strptime
    parsed: list[tuple[str, dict]] = []
    for row in all_rows:
        ts_str = row.pop("timestamp", "")
        try:
            ts = _strptime(ts_str, "%Y/%m/%d %H:%M:%S.%f")
        except (ValueError, TypeError):
            try:
                ts = _strptime(ts_str, "%Y/%m/%d %H:%M:%S")
            except (ValueError, TypeError):
                continue
        parsed.append((ts, ts.strftime("%d/%m/%Y  %H:%M:%S"), row))
    del all_rows
    parsed.sort(key=lambda x: x[0])

    # 4. Build Excel workbook in write-only mode
    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet("Off Data")

    columns = ["Timestamp"] + list(req.fields)
    n_cols = len(columns)

    # Styles
    header_fill = PatternFill(start_color="4EA72E", end_color="4EA72E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
    center_align = Alignment(horizontal="center")
    thin_side = Side(style="thin", color="000000")
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    white_fill = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
    fmt_float = "0.00"

    # Header row
    header_cells = []
    for header in columns:
        c = WriteOnlyCell(ws, value=header)
        c.fill = header_fill
        c.font = header_font
        c.alignment = header_align
        c.border = cell_border
        header_cells.append(c)
    ws.append(header_cells)

    # Data rows — flat, white with black borders
    field_list = req.fields
    for _, ts_fmt, data in parsed:
        row_cells: list[WriteOnlyCell] = []
        for i in range(n_cols):
            val = ts_fmt if i == 0 else data.get(field_list[i - 1])
            c = WriteOnlyCell(ws, value=val)
            c.fill = white_fill
            c.alignment = center_align
            c.border = cell_border
            if isinstance(val, float):
                c.number_format = fmt_float
            row_cells.append(c)
        ws.append(row_cells)

    # Column widths
    for col_idx in range(1, n_cols + 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = 18

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)

    safe_date = req.date.replace("-", "")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=telemetry_off_{safe_date}.xlsx"},
    )
