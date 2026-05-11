"""Fill Pilot-Deployment-Data_alldates.xlsx with data from DuckDB.

Populates Combined, Downstream, and Upstream sheets with daily averages
computed from segment statistics.

Usage:
    cd backend && source venv/Scripts/activate && python fill_pilot_data.py
"""

import duckdb
import openpyxl
from datetime import datetime
from pathlib import Path

from app.config import settings

XLSX_PATH = Path(__file__).resolve().parent.parent / "Pilot-Deployment-Data_alldates.xlsx"


def get_daily_stats(db: duckdb.DuckDBPyConnection) -> dict:
    """Query daily averages grouped by date and direction."""
    rows = db.execute("""
        SELECT
            SUBSTR(s.segment_id, 1, 10) as date,
            s.direction,
            ROUND(AVG(st.distance_km), 4) as avg_distance_km,
            ROUND(AVG(st.motor_energy_kwh), 4) as avg_motor_energy,
            ROUND(AVG(st.energy_economy_kwh_per_km), 4) as avg_motor_economy,
            ROUND(AVG(st.soc_energy_kwh), 4) as avg_soc_energy,
            ROUND(AVG(CASE WHEN st.distance_km > 0 THEN st.soc_energy_kwh / st.distance_km END), 4) as avg_soc_economy,
            ROUND(AVG(st.hv_battery_energy_kwh), 4) as avg_hv_energy,
            ROUND(AVG(CASE WHEN st.distance_km > 0 THEN st.hv_battery_energy_kwh / st.distance_km END), 4) as avg_hv_economy,
            ROUND(AVG(st.avg_power), 2) as avg_power,
            ROUND(MIN(st.min_power), 2) as min_power,
            ROUND(MAX(st.max_power), 2) as max_power,
            ROUND(AVG(st.mode_power), 2) as mode_power,
            ROUND(AVG(st.avg_speed), 2) as avg_speed,
            ROUND(MIN(st.min_speed), 2) as min_speed,
            ROUND(MAX(st.max_speed), 2) as max_speed,
            ROUND(AVG(st.mode_speed), 2) as mode_speed,
            ROUND(AVG(st.duration_seconds), 2) as avg_duration_s
        FROM segments s
        JOIN segment_statistics st ON s.segment_id = st.segment_id
        WHERE s.direction IN ('downstream', 'upstream')
        GROUP BY date, s.direction
        ORDER BY date, s.direction
    """).fetchall()

    # Organize: data[date][direction] = stats_tuple
    data = {}
    for row in rows:
        date, direction = row[0], row[1]
        stats = row[2:]  # everything after date and direction
        if date not in data:
            data[date] = {}
        data[date][direction] = stats

    # Compute combined (both directions) averages per date
    combined_rows = db.execute("""
        SELECT
            SUBSTR(s.segment_id, 1, 10) as date,
            ROUND(AVG(st.distance_km), 4),
            ROUND(AVG(st.motor_energy_kwh), 4),
            ROUND(AVG(st.energy_economy_kwh_per_km), 4),
            ROUND(AVG(st.soc_energy_kwh), 4),
            ROUND(AVG(CASE WHEN st.distance_km > 0 THEN st.soc_energy_kwh / st.distance_km END), 4),
            ROUND(AVG(st.hv_battery_energy_kwh), 4),
            ROUND(AVG(CASE WHEN st.distance_km > 0 THEN st.hv_battery_energy_kwh / st.distance_km END), 4),
            ROUND(AVG(st.avg_power), 2),
            ROUND(MIN(st.min_power), 2),
            ROUND(MAX(st.max_power), 2),
            ROUND(AVG(st.mode_power), 2),
            ROUND(AVG(st.avg_speed), 2),
            ROUND(MIN(st.min_speed), 2),
            ROUND(MAX(st.max_speed), 2),
            ROUND(AVG(st.mode_speed), 2),
            ROUND(AVG(st.duration_seconds), 2)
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

        # Convert datetime to date string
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
            # Downstream/Upstream: 17 columns (includes Average Speed at col 13)
            col_map = {
                2: stats[0],   # Distance
                3: stats[1],   # Motor Energy
                4: stats[2],   # Motor Economy
                5: stats[3],   # SOC Energy
                6: stats[4],   # SOC Economy
                7: stats[5],   # HV Energy
                8: stats[6],   # HV Economy
                9: stats[7],   # Avg Power
                10: stats[8],  # Min Power
                11: stats[9],  # Max Power
                12: stats[10], # Mode Power
                13: stats[11], # Avg Speed
                14: stats[12], # Min Speed
                15: stats[13], # Max Speed
                16: stats[14], # Mode Speed
                17: format_duration(stats[15]),  # Duration
            }
        else:
            # Combined: 16 columns (no Average Speed)
            col_map = {
                2: stats[0],   # Distance
                3: stats[1],   # Motor Energy
                4: stats[2],   # Motor Economy
                5: stats[3],   # SOC Energy
                6: stats[4],   # SOC Economy
                7: stats[5],   # HV Energy
                8: stats[6],   # HV Economy
                9: stats[7],   # Avg Power
                10: stats[8],  # Min Power
                11: stats[9],  # Max Power
                12: stats[10], # Mode Power
                13: stats[12], # Min Speed (skip avg_speed)
                14: stats[13], # Max Speed
                15: stats[14], # Mode Speed
                16: format_duration(stats[15]),  # Duration
            }

        for col, val in col_map.items():
            if val is not None:
                ws.cell(row_idx, col, val)

        filled += 1

    return filled


def main():
    db = duckdb.connect(settings.duckdb_path, read_only=True)
    data = get_daily_stats(db)
    db.close()

    print(f"Loaded data for {len(data)} dates from DuckDB")

    wb = openpyxl.load_workbook(XLSX_PATH)

    # Fill each sheet
    n = fill_sheet(wb["Combined"], data, "combined", has_avg_speed=False)
    print(f"Combined: filled {n} rows")

    n = fill_sheet(wb["Downstream"], data, "downstream", has_avg_speed=True)
    print(f"Downstream: filled {n} rows")

    n = fill_sheet(wb["Upstream"], data, "upstream", has_avg_speed=True)
    print(f"Upstream: filled {n} rows")

    wb.save(XLSX_PATH)
    print(f"\nSaved to {XLSX_PATH}")


if __name__ == "__main__":
    main()
