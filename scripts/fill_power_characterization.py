"""Fill Pre-Pilot Deployment Tests.xlsx with Feb 24 power characterization data."""

import csv
import json
import math
from datetime import datetime

import openpyxl
from openpyxl.utils import get_column_letter

# ── Station definitions ──────────────────────────────────────────────
STATIONS = [
    ("Napindan",   14.55713, 121.06836, 200, 0),
    ("Guadalupe",  14.56811, 121.04792, 200, 1),
    ("Hulo",       14.56794, 121.03364, 200, 2),
    ("Valenzuela", 14.57400, 121.02578, 200, 3),
    ("Lambingan",  14.58731, 121.01847, 200, 4),
    ("Sta Ana",    14.58236, 121.01167, 200, 5),
    ("PUP",        14.59603, 121.01072, 200, 6),
    ("Quinta",     14.59572, 120.98142, 200, 7),
    ("Escolta",    14.59653, 120.97761, 200, 8),
]


def haversine_m(lat1, lon1, lat2, lon2):
    R = 6371000
    lat1_r, lon1_r = math.radians(lat1), math.radians(lon1)
    lat2_r, lon2_r = math.radians(lat2), math.radians(lon2)
    dlat = lat2_r - lat1_r
    dlon = lon2_r - lon1_r
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1_r) * math.cos(lat2_r) * math.sin(dlon / 2) ** 2
    return R * 2 * math.asin(math.sqrt(a))


# ── Parse vessel data ────────────────────────────────────────────────
vessel_rows = []
for fname in ["unzipped_data/20260224_AM.csv", "unzipped_data/20260224_PM.csv"]:
    with open(fname, "r") as f:
        reader = csv.reader(f)
        next(reader)
        for row in reader:
            if len(row) >= 3 and row[1] == "vessel":
                try:
                    data = json.loads(row[2])
                    ts = datetime.strptime(row[0], "%Y/%m/%d %H:%M:%S.%f")
                    vessel_rows.append({
                        "ts": ts,
                        "lat": data.get("currentPositionLatitude", 0),
                        "lon": data.get("currentPositionLongitude", 0),
                        "speed": data.get("speedOverGround", 0),
                        "heading": data.get("currentHeading", 0),
                        "power": data.get("motorPowerCombined", 0),
                        "soc": data.get("batteryStateOfChargePercent", 0),
                    })
                except Exception:
                    pass

vessel_rows.sort(key=lambda r: r["ts"])
print(f"Total vessel rows: {len(vessel_rows)}")


# ── Define the 20 legs from battery_test_test.xlsx reference times ───
# Using segmenter-detected times that match the reference
# Format: (run, speed_kn, direction, start_time, end_time)
LEGS = [
    # Run 1: 4 kn
    (1, 4, "DWS", datetime(2026, 2, 24, 13, 1), datetime(2026, 2, 24, 13, 8)),
    (1, 4, "UPS", datetime(2026, 2, 24, 13, 10), datetime(2026, 2, 24, 13, 19)),
    # Run 2: 6 kn
    (2, 6, "DWS", datetime(2026, 2, 24, 13, 19), datetime(2026, 2, 24, 13, 25)),
    (2, 6, "UPS", datetime(2026, 2, 24, 13, 25), datetime(2026, 2, 24, 13, 32)),
    # Run 3: 4 kn
    (3, 4, "DWS", datetime(2026, 2, 24, 13, 32), datetime(2026, 2, 24, 13, 41)),
    (3, 4, "UPS", datetime(2026, 2, 24, 13, 41), datetime(2026, 2, 24, 13, 50)),
    # Run 4: 4 kn
    (4, 4, "DWS", datetime(2026, 2, 24, 13, 50), datetime(2026, 2, 24, 13, 59)),
    (4, 4, "UPS", datetime(2026, 2, 24, 13, 59), datetime(2026, 2, 24, 14, 8)),
    # Run 5: 6 kn
    (5, 6, "DWS", datetime(2026, 2, 24, 14, 18), datetime(2026, 2, 24, 14, 25)),
    (5, 6, "UPS", datetime(2026, 2, 24, 14, 26), datetime(2026, 2, 24, 14, 32)),
    # Run 6: 6 kn
    (6, 6, "DWS", datetime(2026, 2, 24, 14, 32), datetime(2026, 2, 24, 14, 39)),
    (6, 6, "UPS", datetime(2026, 2, 24, 14, 39), datetime(2026, 2, 24, 14, 45)),
    # Run 7: 8 kn
    (7, 8, "DWS", datetime(2026, 2, 24, 14, 56), datetime(2026, 2, 24, 15, 3)),
    (7, 8, "UPS", datetime(2026, 2, 24, 15, 3), datetime(2026, 2, 24, 15, 9)),
    # Run 8: 8 kn
    (8, 8, "DWS", datetime(2026, 2, 24, 15, 12), datetime(2026, 2, 24, 15, 17)),
    (8, 8, "UPS", datetime(2026, 2, 24, 15, 17), datetime(2026, 2, 24, 15, 24)),
    # Run 9: 8 kn
    (9, 8, "DWS", datetime(2026, 2, 24, 15, 26), datetime(2026, 2, 24, 15, 32)),
    (9, 8, "UPS", datetime(2026, 2, 24, 15, 32), datetime(2026, 2, 24, 15, 38)),
    # Run 10: 10 kn
    (10, 10, "DWS", datetime(2026, 2, 24, 15, 39), datetime(2026, 2, 24, 15, 44)),
    (10, 10, "UPS", datetime(2026, 2, 24, 15, 44), datetime(2026, 2, 24, 15, 49)),
]


def extract_leg_data(start, end):
    """Extract vessel rows within [start, end] time window."""
    return [r for r in vessel_rows if start <= r["ts"] <= end]


def compute_distance_km(rows):
    """Compute cumulative GPS distance in km."""
    total = 0
    for i in range(1, len(rows)):
        total += haversine_m(
            rows[i - 1]["lat"], rows[i - 1]["lon"],
            rows[i]["lat"], rows[i]["lon"],
        )
    return total / 1000.0


def compute_power_stats(rows):
    """Compute average, min, max motorPowerCombined (kW)."""
    # Filter to actual transit: speed > 3.0 excludes acceleration/deceleration phases
    powers = [r["power"] for r in rows if r["power"] is not None and r["speed"] > 3.0]
    if not powers:
        return 0, 0, 0
    # For MIN, exclude power=0 (motor off / coasting at boundaries)
    positive_powers = [p for p in powers if p > 0]
    min_p = min(positive_powers) if positive_powers else 0
    return sum(powers) / len(powers), min_p, max(powers)


# ── Compute stats for each leg ───────────────────────────────────────
leg_stats = []
for run, speed_kn, direction, t_start, t_end in LEGS:
    rows = extract_leg_data(t_start, t_end)
    avg_p, min_p, max_p = compute_power_stats(rows)
    dist_km = compute_distance_km(rows)
    time_hours = (t_end - t_start).total_seconds() / 3600.0
    energy_kwh = avg_p * time_hours
    energy_econ = energy_kwh / dist_km if dist_km > 0 else 0

    leg_stats.append({
        "run": run,
        "speed_kn": speed_kn,
        "direction": direction,
        "avg_power": avg_p,
        "min_power": min_p,
        "max_power": max_p,
        "dist_km": dist_km,
        "time_hours": time_hours,
        "energy_kwh": energy_kwh,
        "energy_econ": energy_econ,
        "n_rows": len(rows),
        "t_start": t_start,
        "t_end": t_end,
    })

# Print summary
print("\n=== Power Data per Leg ===")
print(f"{'Run':>4} {'Spd':>3} {'Dir':>4} {'AvgP':>7} {'MinP':>7} {'MaxP':>7} {'Dist':>6} {'Time':>6} {'kWh':>6} {'EE':>6} {'N':>5}")
for s in leg_stats:
    print(f"{s['run']:4d} {s['speed_kn']:3d} {s['direction']:>4} "
          f"{s['avg_power']:7.2f} {s['min_power']:7.2f} {s['max_power']:7.2f} "
          f"{s['dist_km']:6.3f} {s['time_hours']*60:5.1f}m "
          f"{s['energy_kwh']:6.3f} {s['energy_econ']:6.3f} {s['n_rows']:5d}")


# ── Group by speed and build run triplets ────────────────────────────
# Speed groups: 4kn (runs 1,3,4), 6kn (runs 2,5,6), 8kn (runs 7,8,9), 10kn (run 10)
SPEED_GROUPS = [
    (4, [1, 3, 4]),
    (6, [2, 5, 6]),
    (8, [7, 8, 9]),
    (10, [10]),
]

# Build lookup: (run, direction) -> stats
leg_lookup = {}
for s in leg_stats:
    leg_lookup[(s["run"], s["direction"])] = s


# ── Fill the spreadsheet ─────────────────────────────────────────────
wb = openpyxl.load_workbook("Pre-Pilot Deployment Tests.xlsx")
ws = wb.active

# Unmerge existing merged cells that we need to write to (L, P, R, V, X columns)
# We need to unmerge L, P, R, V for rows 4-15
merged_to_remove = []
for mc in ws.merged_cells.ranges:
    mc_str = str(mc)
    # Check if it's in our data rows (4-15)
    for r in range(4, 16):
        if str(r) in mc_str:
            merged_to_remove.append(mc)
            break

for mc in merged_to_remove:
    try:
        ws.unmerge_cells(str(mc))
    except Exception:
        pass

# Spreadsheet row mapping:
# Rows 4-6: TC 1.1.1-1.1.3 = 4 kn, runs 1,3,4
# Rows 7-9: TC 1.2.1-1.2.3 = 6 kn, runs 2,5,6
# Rows 10-12: TC 1.3.1-1.3.3 = 8 kn, runs 7,8,9
# Rows 13-15: TC 1.4.1-1.4.3 = 10 kn, run 10 (only row 13 has data)

base_row = 4  # First data row

for group_idx, (speed_kn, runs) in enumerate(SPEED_GROUPS):
    group_start_row = base_row + group_idx * 3

    ups_avgs = []
    dws_avgs = []
    q_vals = []
    ee_vals = []

    for run_idx, run_no in enumerate(runs):
        row = group_start_row + run_idx

        ups = leg_lookup.get((run_no, "UPS"))
        dws = leg_lookup.get((run_no, "DWS"))

        # Fill test configuration
        ws.cell(row=row, column=5, value="A")      # Propeller
        ws.cell(row=row, column=6, value="NL")      # Loading (No Load)
        ws.cell(row=row, column=7, value=speed_kn)  # Speed (kn)

        if ups:
            ws.cell(row=row, column=9, value=round(ups["avg_power"], 2))   # I: UPS AVE
            ws.cell(row=row, column=10, value=round(ups["min_power"], 2))  # J: UPS MIN
            ws.cell(row=row, column=11, value=round(ups["max_power"], 2))  # K: UPS MAX
            ups_avgs.append(ups["avg_power"])

        if dws:
            ws.cell(row=row, column=13, value=round(dws["avg_power"], 2))  # M: DWS AVE
            ws.cell(row=row, column=14, value=round(dws["min_power"], 2))  # N: DWS MIN
            ws.cell(row=row, column=15, value=round(dws["max_power"], 2))  # O: DWS MAX
            dws_avgs.append(dws["avg_power"])

        if ups and dws:
            q = (ups["avg_power"] + dws["avg_power"]) / 2
            ws.cell(row=row, column=17, value=round(q, 2))  # Q: POWER AVE UPS-DWS
            q_vals.append(q)

        # Energy economy (kWh/km)
        if ups:
            ws.cell(row=row, column=19, value=round(ups["energy_econ"], 3))  # S: EE UPS
        if dws:
            ws.cell(row=row, column=20, value=round(dws["energy_econ"], 3))  # T: EE DWS
        if ups and dws:
            ee_avg = (ups["energy_econ"] + dws["energy_econ"]) / 2
            ws.cell(row=row, column=21, value=round(ee_avg, 3))  # U: EE AVE
            ee_vals.append(ee_avg)

    # Fill merged-cell averages (in the first row of each group)
    if ups_avgs:
        ws.cell(row=group_start_row, column=12, value=round(sum(ups_avgs) / len(ups_avgs), 2))  # L
    if dws_avgs:
        ws.cell(row=group_start_row, column=16, value=round(sum(dws_avgs) / len(dws_avgs), 2))  # P
    if q_vals:
        ws.cell(row=group_start_row, column=18, value=round(sum(q_vals) / len(q_vals), 2))  # R
    if ee_vals:
        ws.cell(row=group_start_row, column=22, value=round(sum(ee_vals) / len(ee_vals), 3))  # V

    # Re-merge cells for the group averages (L, P, R, V)
    if len(runs) == 3:
        for col_letter in ["L", "P", "R", "V"]:
            ws.merge_cells(f"{col_letter}{group_start_row}:{col_letter}{group_start_row + 2}")

# For 10 kn group (only 1 run), still need row 14-15 to exist but they'll be empty
# Merge L, P, R, V for rows 13-15 even though only row 13 has data
for col_letter in ["L", "P", "R", "V"]:
    ws.merge_cells(f"{col_letter}13:{col_letter}15")

# Save
output_path = "Pre-Pilot Deployment Tests.xlsx"
wb.save(output_path)
print(f"\nSpreadsheet saved to: {output_path}")

# Print what was written
print("\n=== Spreadsheet Contents (rows 4-15) ===")
print(f"{'Row':>3} {'TC':>8} {'Prop':>4} {'Load':>4} {'Spd':>3} | "
      f"{'UPS_AVE':>8} {'UPS_MIN':>8} {'UPS_MAX':>8} {'UPS_Avg3':>8} | "
      f"{'DWS_AVE':>8} {'DWS_MIN':>8} {'DWS_MAX':>8} {'DWS_Avg3':>8} | "
      f"{'Q':>7} {'R':>7} | "
      f"{'EE_UPS':>7} {'EE_DWS':>7} {'EE_AVE':>7} {'EE_Avg3':>7}")
for row in range(4, 16):
    tc = ws.cell(row=row, column=4).value or ""
    prop = ws.cell(row=row, column=5).value or ""
    load = ws.cell(row=row, column=6).value or ""
    spd = ws.cell(row=row, column=7).value or ""
    ups_a = ws.cell(row=row, column=9).value or ""
    ups_mn = ws.cell(row=row, column=10).value or ""
    ups_mx = ws.cell(row=row, column=11).value or ""
    ups_avg3 = ws.cell(row=row, column=12).value or ""
    dws_a = ws.cell(row=row, column=13).value or ""
    dws_mn = ws.cell(row=row, column=14).value or ""
    dws_mx = ws.cell(row=row, column=15).value or ""
    dws_avg3 = ws.cell(row=row, column=16).value or ""
    q = ws.cell(row=row, column=17).value or ""
    r = ws.cell(row=row, column=18).value or ""
    ee_ups = ws.cell(row=row, column=19).value or ""
    ee_dws = ws.cell(row=row, column=20).value or ""
    ee_avg = ws.cell(row=row, column=21).value or ""
    ee_avg3 = ws.cell(row=row, column=22).value or ""
    print(f"{row:3d} {str(tc):>8} {str(prop):>4} {str(load):>4} {str(spd):>3} | "
          f"{str(ups_a):>8} {str(ups_mn):>8} {str(ups_mx):>8} {str(ups_avg3):>8} | "
          f"{str(dws_a):>8} {str(dws_mn):>8} {str(dws_mx):>8} {str(dws_avg3):>8} | "
          f"{str(q):>7} {str(r):>7} | "
          f"{str(ee_ups):>7} {str(ee_dws):>7} {str(ee_avg):>7} {str(ee_avg3):>7}")
