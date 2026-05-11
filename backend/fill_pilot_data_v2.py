"""Fill Pilot-Deployment-Data_alldates.xlsx with data from DuckDB (v2).

Matches the original methodology:
- Downstream/Upstream: daily SUM totals written as values
- Combined: Excel formulas referencing DS/US sheets

Usage:
    cd backend && source venv/Scripts/activate && python fill_pilot_data_v2.py
"""

import duckdb
import openpyxl
from datetime import datetime
from pathlib import Path
from openpyxl.styles import Font
from copy import copy

from app.config import settings

SRC_XLSX = Path(__file__).resolve().parent.parent / "Pilot-Deployment-Data_alldates.xlsx"


def get_daily_stats(db: duckdb.DuckDBPyConnection) -> dict:
    """Query daily SUM totals grouped by date and direction."""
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

    return data


def format_duration(seconds: float) -> str:
    """Format seconds as 'Xm Ys'."""
    m = int(seconds // 60)
    s = int(seconds % 60)
    return f"{m}m {s}s"


def fix_font(cell):
    """Fix white font to black if present."""
    if cell.font.color and getattr(cell.font.color, 'rgb', None) in ('FFFFFFFF', '00FFFFFF'):
        cell.font = Font(
            name=cell.font.name, size=cell.font.size,
            bold=cell.font.bold, italic=cell.font.italic,
            color='FF000000',
        )


def copy_cell_style(src_cell, dst_cell):
    """Copy all styling from src_cell to dst_cell."""
    dst_cell.font = copy(src_cell.font)
    dst_cell.fill = copy(src_cell.fill)
    dst_cell.border = copy(src_cell.border)
    dst_cell.alignment = copy(src_cell.alignment)
    dst_cell.number_format = src_cell.number_format
    dst_cell.protection = copy(src_cell.protection)


def fill_direction_sheet(ws, data: dict, direction: str):
    """Fill Downstream or Upstream sheet with SUM totals (17 cols)."""
    # Update duration header
    ws.cell(1, 17, "Trip Duration\n(min)")
    filled = 0
    for row_idx in range(3, ws.max_row + 1):
        date_cell = ws.cell(row_idx, 1).value
        if date_cell is None:
            continue

        date_str = date_cell.strftime("%Y-%m-%d") if isinstance(date_cell, datetime) else str(date_cell)

        if date_str not in data or direction not in data[date_str]:
            continue

        stats = data[date_str][direction]
        # stats: distance, motor_energy, motor_economy, soc_energy, soc_economy,
        #        hv_energy, hv_economy, avg_power, min_power, max_power, mode_power,
        #        avg_speed, min_speed, max_speed, mode_speed, duration_s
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
            17: round(stats[15] / 60, 2),  # Duration (min)
        }

        for col, val in col_map.items():
            if val is not None:
                cell = ws.cell(row_idx, col, val)
                fix_font(cell)

        filled += 1

    return filled


def fill_combined_formulas(ws):
    """Fill Combined sheet with formulas referencing Downstream/Upstream.

    Combined now has 17 cols (matching DS/US layout):
      A: DATE
      B: Distance             = DS + US  (SUM)
      C: Motor Energy         = DS + US  (SUM)
      D: Motor Economy        = AVERAGE
      E: SOC Energy           = DS + US  (SUM)
      F: SOC Economy          = AVERAGE
      G: HV Energy            = DS + US  (SUM)
      H: HV Economy           = AVERAGE
      I: Average Power        = AVERAGE
      J: Min Power            = AVERAGE
      K: Max Power            = AVERAGE
      L: Mode Power           = AVERAGE
      M: Average Speed        = AVERAGE
      N: Min Speed            = AVERAGE
      O: Max Speed            = AVERAGE
      P: Mode Speed           = AVERAGE
      Q: Trip Duration (min)  = DS + US  (SUM)
    """
    # Update header row to include Average Speed
    ws.cell(1, 13, "Average Speed")
    ws.cell(1, 14, "Min Speed")
    ws.cell(1, 15, "Max Speed")
    ws.cell(1, 16, "Mode Speed")
    header_q = ws.cell(1, 17, "Trip Duration\n(min)")
    # Copy header styling from col P to col Q
    copy_cell_style(ws.cell(1, 16), header_q)

    # Copy col P styling to col Q for row 2 (sub-header) if it exists
    if ws.max_row >= 2:
        copy_cell_style(ws.cell(2, 16), ws.cell(2, 17))

    filled = 0
    for row_idx in range(3, ws.max_row + 1):
        date_cell = ws.cell(row_idx, 1).value
        if date_cell is None:
            continue

        r = row_idx
        # SUM columns: Distance (B), Motor Energy (C), SOC Energy (E), HV Energy (G), Duration (Q)
        for col, ds_col in [(2, 'B'), (3, 'C'), (5, 'E'), (7, 'G'), (17, 'Q')]:
            cell = ws.cell(r, col, f"=Downstream!{ds_col}{r}+Upstream!{ds_col}{r}")
            fix_font(cell)

        # AVERAGE columns — Combined and DS/US now share the same layout
        # DS col letter == Combined col letter for all AVERAGE columns
        avg_mappings = [
            (4, 'D'),   # Motor Economy
            (6, 'F'),   # SOC Economy
            (8, 'H'),   # HV Economy
            (9, 'I'),   # Avg Power
            (10, 'J'),  # Min Power
            (11, 'K'),  # Max Power
            (12, 'L'),  # Mode Power
            (13, 'M'),  # Average Speed
            (14, 'N'),  # Min Speed
            (15, 'O'),  # Max Speed
            (16, 'P'),  # Mode Speed
        ]
        for combined_col, ds_col_letter in avg_mappings:
            cell = ws.cell(r, combined_col,
                           f"=AVERAGE(Downstream!{ds_col_letter}{r},Upstream!{ds_col_letter}{r})")
            fix_font(cell)

        # Copy data row styling from col P to col Q (Trip Duration)
        copy_cell_style(ws.cell(r, 16), ws.cell(r, 17))

        filled += 1

    return filled


def main():
    db = duckdb.connect(settings.duckdb_path, read_only=True)
    data = get_daily_stats(db)
    db.close()

    print(f"Loaded data for {len(data)} dates from DuckDB")

    wb = openpyxl.load_workbook(SRC_XLSX)

    # Clear existing data in all sheets first
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        for r in range(3, ws.max_row + 1):
            for c in range(2, ws.max_column + 1):
                ws.cell(r, c).value = None

    # Fill DS/US with values
    n = fill_direction_sheet(wb["Downstream"], data, "downstream")
    print(f"Downstream: filled {n} rows with SUM totals")

    n = fill_direction_sheet(wb["Upstream"], data, "upstream")
    print(f"Upstream: filled {n} rows with SUM totals")

    # Fill Combined with formulas
    n = fill_combined_formulas(wb["Combined"])
    print(f"Combined: filled {n} rows with formulas")

    wb.save(SRC_XLSX)
    print(f"\nSaved to {SRC_XLSX}")


if __name__ == "__main__":
    main()
