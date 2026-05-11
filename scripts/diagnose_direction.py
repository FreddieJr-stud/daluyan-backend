"""Diagnostic: test the updated segmenter against battery test reference."""

import csv
import json
import math
from datetime import datetime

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
STATION_BY_NAME = {s[0]: s for s in STATIONS}

SPEED_MOVING_KN = 2.0
SPEED_STOPPED_KN = 1.0
SPEED_ARRIVING_KN = 3.0
DOCKED_DWELL_S = 30.0
ARRIVING_DWELL_S = 3.0
MIDROUTE_STOP_S = 60.0
HEADING_REVERSAL_DEG = 90.0


def haversine_m(lat1, lon1, lat2, lon2):
    R = 6371000
    lat1_r, lon1_r = math.radians(lat1), math.radians(lon1)
    lat2_r, lon2_r = math.radians(lat2), math.radians(lon2)
    dlat = lat2_r - lat1_r
    dlon = lon2_r - lon1_r
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1_r) * math.cos(lat2_r) * math.sin(dlon / 2) ** 2
    return R * 2 * math.asin(math.sqrt(a))


def get_geofence(lat, lon):
    best_name, best_dist = "", float("inf")
    for name, slat, slon, radius, order in STATIONS:
        d = haversine_m(lat, lon, slat, slon)
        if d < best_dist:
            best_dist = d
            best_name = name
    if best_dist <= 200:
        return best_name
    return ""


def heading_diff(h1, h2):
    diff = abs(h1 - h2) % 360
    return min(diff, 360 - diff)


def classify_direction(dep_name, arr_name):
    dep = STATION_BY_NAME.get(dep_name)
    arr = STATION_BY_NAME.get(arr_name)
    if not dep or not arr:
        return "unknown"
    if arr[4] > dep[4]:
        return "downstream"
    elif arr[4] < dep[4]:
        return "upstream"
    return "unknown"


# Parse both CSVs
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
                        "soc": data.get("batteryStateOfChargePercent", 0),
                        "heading": data.get("currentHeading", 0),
                        "power": data.get("motorPowerCombined", 0),
                    })
                except Exception:
                    pass

vessel_rows.sort(key=lambda r: r["ts"])
print(f"Total vessel rows: {len(vessel_rows)}")


def run_updated_segmenter(vessel_rows):
    """Mirror the updated segmentation.py logic."""
    state = "DOCKED"
    segments = []
    seg_counter = 0
    dep_station = ""
    dep_time = None
    dep_row = 0
    last_gf = ""
    stopped_since = None
    visited_other = False
    arriving_entry_heading = 0.0

    test_start = datetime(2026, 2, 24, 12, 0)
    test_end = datetime(2026, 2, 24, 16, 30)

    for i, r in enumerate(vessel_rows):
        if r["ts"] < test_start or r["ts"] > test_end:
            continue

        speed = r["speed"]
        ts = r["ts"]
        gf = get_geofence(r["lat"], r["lon"])
        heading = r["heading"]

        if state == "DOCKED":
            if speed >= SPEED_MOVING_KN:
                if gf:
                    dep_station = gf
                    dep_time = ts
                    dep_row = i
                    state = "DEPARTING"
                    visited_other = False
                else:
                    dep_station = last_gf or "unknown"
                    dep_time = ts
                    dep_row = i
                    state = "IN_TRANSIT"
                    visited_other = False
            if gf:
                last_gf = gf
        elif state == "DEPARTING":
            if not gf:
                state = "IN_TRANSIT"
                stopped_since = None
            elif speed < SPEED_STOPPED_KN:
                state = "DOCKED"
                if gf:
                    last_gf = gf
        elif state == "IN_TRANSIT":
            can_arrive = False
            if gf and gf != dep_station:
                can_arrive = True
                visited_other = True
            elif gf and gf == dep_station and visited_other:
                can_arrive = True

            if can_arrive:
                state = "ARRIVING"
                stopped_since = None
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif speed < SPEED_STOPPED_KN:
                if stopped_since is None:
                    stopped_since = ts
                else:
                    elapsed = (ts - stopped_since).total_seconds()
                    if elapsed >= MIDROUTE_STOP_S:
                        state = "STOPPED_MIDROUTE"
            else:
                stopped_since = None
        elif state == "ARRIVING":
            heading_reversed = False
            if (speed > 0.5 and arriving_entry_heading > 0
                    and heading_diff(heading, arriving_entry_heading) >= HEADING_REVERSAL_DEG):
                heading_reversed = True

            if gf and speed < SPEED_ARRIVING_KN:
                if stopped_since is None:
                    stopped_since = ts
                else:
                    elapsed = (ts - stopped_since).total_seconds()
                    if elapsed >= ARRIVING_DWELL_S:
                        direction = classify_direction(dep_station, gf)
                        seg_counter += 1
                        segments.append({
                            "id": seg_counter, "dep": dep_station, "arr": gf,
                            "dir": direction, "dep_time": dep_time, "arr_time": ts,
                            "soc_start": vessel_rows[dep_row]["soc"],
                            "soc_end": r["soc"],
                        })
                        state = "DOCKED"
                        dep_station = gf
                        last_gf = gf
                        stopped_since = None
                        visited_other = False
            elif heading_reversed and gf:
                direction = classify_direction(dep_station, gf)
                seg_counter += 1
                segments.append({
                    "id": seg_counter, "dep": dep_station, "arr": gf,
                    "dir": direction, "dep_time": dep_time, "arr_time": ts,
                    "soc_start": vessel_rows[dep_row]["soc"],
                    "soc_end": r["soc"],
                })
                state = "DEPARTING"
                dep_station = gf
                dep_time = ts
                dep_row = i
                last_gf = gf
                stopped_since = None
                visited_other = False
            elif not gf:
                state = "IN_TRANSIT"
                stopped_since = None
        elif state == "STOPPED_MIDROUTE":
            if speed >= SPEED_MOVING_KN:
                state = "IN_TRANSIT"
                stopped_since = None
            elif gf and gf != dep_station:
                state = "ARRIVING"
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0
            elif gf and gf == dep_station and visited_other:
                state = "ARRIVING"
                stopped_since = ts
                arriving_entry_heading = heading if speed > 0.5 else 0.0

    return segments


segs = run_updated_segmenter(vessel_rows)
print(f"\n=== UPDATED SEGMENTER (heading reversal + allow return) ===")
print(f"Segments: {len(segs)}")
for s in segs:
    drop = s["soc_start"] - s["soc_end"]
    print(f"  {s['id']:2d} {s['dep']:>12}->{s['arr']:>12} {s['dir']:>12}  "
          f"{s['dep_time'].strftime('%H:%M')}-{s['arr_time'].strftime('%H:%M')}  "
          f"SOC:{s['soc_start']}->{s['soc_end']} ({drop:.1f}%)")

# Reference
print(f"\n=== REFERENCE (battery_test_test.xlsx) ===")
ref = [
    (1, 4, "DWS", "13:02", "13:08", 98, 97),
    (1, 4, "UPS", "13:10", "13:19", 97, 96),
    (2, 6, "DWS", "13:19", "13:25", 95, 94),
    (2, 6, "UPS", "13:25", "13:31", 94, 90),
    (3, 4, "DWS", "13:32", "13:38", 90, 90),
    (3, 4, "UPS", "13:42", "13:50", 89, 87),
    (4, 4, "DWS", "13:51", "13:58", 88, 86),
    (4, 4, "UPS", "13:59", "14:07", 87, 84),
    (5, 6, "DWS", "14:19", "14:25", 85, 79),
    (5, 6, "UPS", "14:24", "14:31", 83, 79),
    (6, 6, "DWS", "14:33", "14:39", 79, 78),
    (6, 6, "UPS", "14:39", "14:44", 77, 73),
    (7, 8, "DWS", "14:57", "15:02", 72, 68),
    (7, 8, "UPS", "15:03", "15:09", 67, 63),
    (8, 8, "DWS", "15:12", "15:16", 61, 58),
    (8, 8, "UPS", "15:18", "15:23", 57, 52),
    (9, 8, "DWS", "15:27", "15:31", 51, 47),
    (9, 8, "UPS", "15:32", "15:38", 46, 41),
    (10, 10, "DWS", "15:39", "15:43", 41, 37),
    (10, 10, "UPS", "15:44", "15:49", 36, 32),
]
for r in ref:
    dir_full = "downstream" if r[2] == "DWS" else "upstream"
    dep = "Hulo" if r[2] == "DWS" else "Valenzuela"
    arr = "Valenzuela" if r[2] == "DWS" else "Hulo"
    print(f"  Run{r[0]:2d} {dep:>12}->{arr:>12} {dir_full:>12}  "
          f"{r[3]}-{r[4]}  SOC:{r[5]}->{r[6]} ({r[5] - r[6]:.0f}%)")
