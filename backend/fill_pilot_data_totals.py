"""Fill Pilot-Deployment-Data_alldates_totals.xlsx with data from DuckDB.

Uses SUM aggregation (matching the Daluyan web app) instead of AVG.
- Distance, Energy, Duration: SUM (daily totals)
- Energy Economy: total_energy / total_distance (weighted)
- Power/Speed: AVG of avgs, MIN of mins, MAX of maxes (same as before)

Usage:
    cd backend && source venv/Scripts/activate && python fill_pilot_data_totals.py
"""

import duckdb
import openpyxl
import shutil
from datetime import datetime
from pathlib import Path
from openpyxl.styles import Font
from copy import copy

from app.config import settings

SRC_XLSX = Path(__file__).resolve().parent.parent / "Pilot-Deployment-Data_alldates.xlsx"
DST_XLSX = Path(__file__).resolve().parent.parent / "Pilot-Deployment-Data_alldates_totals.xlsx"


def get_daily_stats(db: duckdb.DuckDBPyConnection) -> dict:
    """Query daily totals grouped by date and direction (matching web app)."""
    rows = db.execute("""
        SELECT
            SUBSTR(s.segment_id, 1, 10) as date,
            s.direction,
            ROUND(SUM(st.distance_km), 4) as total_distance_km,
            ROUND(SUM(st.motor_energy_kwh), 4) as total_motor_energy,
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.motor_energy_kwh) / SUM(st.distance_km) END, 4) as motor_economy,
            ROUND(SUM(st.soc_energy_kwh), 4) as total_soc_energy,
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.soc_energy_kwh) / SUM(st.distance_km) END, 4) as soc_economy,
            ROUND(SUM(st.hv_battery_energy_kwh), 4) as total_hv_energy,
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.hv_battery_energy_kwh) / SUM(st.distance_km) END, 4) as hv_economy,
            ROUND(AVG(st.avg_power), 2) as avg_power,
            ROUND(MIN(st.min_power), 2) as min_power,
            ROUND(MAX(st.max_power), 2) as max_power,
            ROUND(AVG(st.mode_power), 2) as mode_power,
            ROUND(AVG(st.avg_speed), 2) as avg_speed,
            ROUND(MIN(st.min_speed), 2) as min_speed,
            ROUND(MAX(st.max_speed), 2) as max_speed,
            ROUND(AVG(st.mode_speed), 2) as mode_speed,
            ROUND(SUM(st.duration_seconds), 2) as total_duration_s
        FROM segments s
        JOIN segment_statistics st ON s.segment_id = st.segment_id
        WHERE s.direction IN ('downstream', 'upstream')
        GROUP BY date, s.direction
        ORDER BY date, s.direction
    """).fetchall()

    data = {}
    for row in rows:
        date, direction = row[0], row[1]
        stats = row[2:]
        if date not in data:
            data[date] = {}
        data[date][direction] = stats

    # Combined (both directions) totals per date
    combined_rows = db.execute("""
        SELECT
            SUBSTR(s.segment_id, 1, 10) as date,
            ROUND(SUM(st.distance_km), 4),
            ROUND(SUM(st.motor_energy_kwh), 4),
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.motor_energy_kwh) / SUM(st.distance_km) END, 4),
            ROUND(SUM(st.soc_energy_kwh), 4),
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.soc_energy_kwh) / SUM(st.distance_km) END, 4),
            ROUND(SUM(st.hv_battery_energy_kwh), 4),
            ROUND(CASE WHEN SUM(st.distance_km) > 0
                  THEN SUM(st.hv_battery_energy_kwh) / SUM(st.distance_km) END, 4),
            ROUND(AVG(st.avg_power), 2),
            ROUND(MIN(st.min_power), 2),
            ROUND(MAX(st.max_power), 2),
            ROUND(AVG(st.mode_power), 2),
            ROUND(AVG(st.avg_speed), 2),
            ROUND(MIN(st.min_speed), 2),
            ROUND(MAX(st.max_speed), 2),
            ROUND(AVG(st.mode_speed), 2),
            ROUND(SUM(st.duration_seconds), 2)
        FROM segments s
        JOIN segment_statistics st ON s.segment_id = st.segment_id
        WHERE s.direction IN ('downstream', 'upstream')
        GROUP BY date
        ORDER BY date
    """).fetchall()

    for row in combined_rows:
        date = row[0]
        if date not in data:
            data[date] = {}
        data[date]["combined"] = row[1:]

    return data


def format_duration(seconds: float) -> str:
    """Format seconds as 'Xm Ys'."""
    m = int(seconds // 60)
    s = int(seconds % 60)
    return f"{m}m {s}s"


def fill_sheet(ws, data: dict, direction: str, has_avg_speed: bool):
    """Fill a worksheet with data for the given direction."""
    filled = 0
    for row_idx in range(3, ws.max_row + 1):
        date_cell = ws.cell(row_idx, 1).value
        if date_cell is None:
            continue

        if isinstance(date_cell, datetime):
            date_str = date_cell.strftime("%Y-%m-%d")
        else:
            date_str = str(date_cell)

        if date_str not in data or direction not in data[date_str]:
            continue

        stats = data[date_str][direction]
        # stats order: distance, motor_energy, motor_economy, soc_energy, soc_economy,
        #              hv_energy, hv_economy, avg_power, min_power, max_power, mode_power,
        #              avg_speed, min_speed, max_speed, mode_speed, duration_s

        if has_avg_speed:
            col_map = {
                2: stats[0], 3: stats[1], 4: stats[2], 5: stats[3],
                6: stats[4], 7: stats[5], 8: stats[6], 9: stats[7],
                10: stats[8], 11: stats[9], 12: stats[10], 13: stats[11],
                14: stats[12], 15: stats[13], 16: stats[14],
                17: format_duration(stats[15]),
            }
        else:
            col_map = {
                2: stats[0], 3: stats[1], 4: stats[2], 5: stats[3],
                6: stats[4], 7: stats[5], 8: stats[6], 9: stats[7],
                10: stats[8], 11: stats[9], 12: stats[10],
                13: stats[12], 14: stats[13], 15: stats[14],
                16: format_duration(stats[15]),
            }

        for col, val in col_map.items():
            if val is not None:
                cell = ws.cell(row_idx, col, val)
                # Fix white font if present
                if cell.font.color and getattr(cell.font.color, 'rgb', None) in ('FFFFFFFF', '00FFFFFF'):
                    cell.font = Font(
                        name=cell.font.name, size=cell.font.size,
                        bold=cell.font.bold, italic=cell.font.italic,
                        color='FF000000',
                    )

        filled += 1

    return filled


def main():
    # Copy the original template to a new file
    shutil.copy2(SRC_XLSX, DST_XLSX)
    print(f"Copied template to {DST_XLSX.name}")

    db = duckdb.connect(settings.duckdb_path, read_only=True)
    data = get_daily_stats(db)
    db.close()

    print(f"Loaded data for {len(data)} dates from DuckDB")

    wb = openpyxl.load_workbook(DST_XLSX)

    # Clear existing data first (from the AVG version)
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        for r in range(3, ws.max_row + 1):
            for c in range(2, ws.max_column + 1):
                ws.cell(r, c).value = None

    n = fill_sheet(wb["Combined"], data, "combined", has_avg_speed=False)
    print(f"Combined: filled {n} rows")

    n = fill_sheet(wb["Downstream"], data, "downstream", has_avg_speed=True)
    print(f"Downstream: filled {n} rows")

    n = fill_sheet(wb["Upstream"], data, "upstream", has_avg_speed=True)
    print(f"Upstream: filled {n} rows")

    wb.save(DST_XLSX)
    print(f"\nSaved to {DST_XLSX}")


if __name__ == "__main__":
    main()
