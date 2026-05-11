"""Recompute segment_statistics for all segments using current statistics code.

Logs old vs new values to a CSV for impact analysis of the active-duration
and reset-safe-distance formula changes.

Usage:
    cd Daluyan_V2/backend
    python recompute_stats.py
"""

from __future__ import annotations

import csv
import statistics as pystats
from pathlib import Path

import duckdb
import polars as pl

from app.core.segmentation import TripSegment
from app.core.statistics import compute_segment_stats

DB_PATH = "data/daluyan.duckdb"
LOG_PATH = "data/backups/stats_recompute_log.csv"


def main() -> None:
    db = duckdb.connect(DB_PATH)

    # ── 1. Export old segment_statistics as backup ──
    old_stats_path = Path("data/backups/segment_statistics_old.csv")
    db.execute(f"COPY segment_statistics TO '{old_stats_path.as_posix()}' (HEADER, DELIMITER ',')")
    print(f"Old statistics exported to {old_stats_path}")

    # ── 2. Query all segments with current statistics ──
    rows = db.execute("""
        SELECT
            s.segment_id,
            s.departure_station,
            s.arrival_station,
            s.direction,
            s.departure_time,
            s.arrival_time,
            s.row_start,
            s.row_end,
            s.parquet_path,
            st.distance_km       AS old_distance_km,
            st.duration_seconds  AS old_duration_seconds,
            st.motor_energy_kwh  AS old_motor_energy_kwh,
            st.avg_speed         AS old_avg_speed
        FROM segments s
        LEFT JOIN segment_statistics st ON s.segment_id = st.segment_id
        ORDER BY s.departure_time
    """).fetchall()

    cols = [d[0] for d in db.description]
    total = len(rows)
    print(f"Total segments to recompute: {total}")

    # ── 3. Recompute each segment ──
    log_rows: list[dict] = []
    updated = 0
    skipped = 0
    errors = 0

    for i, row in enumerate(rows):
        seg = dict(zip(cols, row))
        seg_id = seg["segment_id"]
        parquet_path = seg["parquet_path"]

        if not parquet_path or not Path(parquet_path).exists():
            print(f"  SKIP {seg_id}: parquet not found")
            skipped += 1
            continue

        try:
            df = pl.read_parquet(parquet_path)

            # Parquet is per-segment, so row_start=0, row_end=len-1
            trip_seg = TripSegment(
                segment_id=seg_id.split("_trip_")[-1] if "_trip_" in seg_id else seg_id,
                departure_station=seg["departure_station"] or "unknown",
                arrival_station=seg["arrival_station"] or "unknown",
                direction=seg["direction"] or "unknown",
                departure_time=seg["departure_time"],
                arrival_time=seg["arrival_time"],
                row_start=0,
                row_end=len(df) - 1,
            )

            new_stats = compute_segment_stats(df, trip_seg)

            old_dist = seg["old_distance_km"] or 0.0
            old_dur = seg["old_duration_seconds"] or 0.0
            old_energy = seg["old_motor_energy_kwh"] or 0.0
            old_speed = seg["old_avg_speed"] or 0.0

            log_rows.append({
                "segment_id": seg_id,
                "old_distance_km": round(old_dist, 4),
                "new_distance_km": round(new_stats.distance_km, 4),
                "dist_delta": round(new_stats.distance_km - old_dist, 4),
                "dist_delta_pct": round((new_stats.distance_km - old_dist) / old_dist * 100, 2) if old_dist > 0.001 else 0.0,
                "old_duration_s": round(old_dur, 2),
                "new_duration_s": round(new_stats.duration_seconds, 2),
                "dur_delta_s": round(new_stats.duration_seconds - old_dur, 2),
                "dur_delta_pct": round((new_stats.duration_seconds - old_dur) / old_dur * 100, 2) if old_dur > 0.1 else 0.0,
                "old_motor_energy_kwh": round(old_energy, 4),
                "new_motor_energy_kwh": round(new_stats.motor_energy_kwh, 4),
                "energy_delta_pct": round((new_stats.motor_energy_kwh - old_energy) / old_energy * 100, 2) if old_energy > 0.001 else 0.0,
                "old_avg_speed": round(old_speed, 2),
                "new_avg_speed": round(new_stats.avg_speed, 2),
            })

            # Update DuckDB
            db.execute(
                """INSERT OR REPLACE INTO segment_statistics
                (segment_id, distance_km, motor_energy_kwh, soc_energy_kwh,
                 hv_battery_energy_kwh, energy_economy_kwh_per_km,
                 avg_speed, min_speed, max_speed, mode_speed,
                 avg_power, min_power, max_power, mode_power,
                 avg_port_power, avg_stbd_power, duration_seconds,
                 first_soc, last_soc, first_hv_capacity, last_hv_capacity)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                [
                    seg_id, new_stats.distance_km, new_stats.motor_energy_kwh,
                    new_stats.soc_energy_kwh, new_stats.hv_battery_energy_kwh,
                    new_stats.energy_economy_kwh_per_km,
                    new_stats.avg_speed, new_stats.min_speed, new_stats.max_speed, new_stats.mode_speed,
                    new_stats.avg_power, new_stats.min_power, new_stats.max_power, new_stats.mode_power,
                    new_stats.avg_port_power, new_stats.avg_stbd_power, new_stats.duration_seconds,
                    new_stats.first_soc, new_stats.last_soc, new_stats.first_hv_capacity, new_stats.last_hv_capacity,
                ],
            )
            updated += 1

        except Exception as e:
            print(f"  ERROR {seg_id}: {e}")
            errors += 1
            continue

        if (i + 1) % 100 == 0:
            print(f"  Processed {i + 1}/{total}...")

    db.close()

    # ── 4. Write comparison log ──
    if log_rows:
        Path(LOG_PATH).parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_PATH, "w", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=log_rows[0].keys())
            writer.writeheader()
            writer.writerows(log_rows)

    # ── 5. Summary ──
    print(f"\n{'=' * 60}")
    print(f"Updated: {updated} | Skipped: {skipped} | Errors: {errors}")
    print(f"Old stats backup: {old_stats_path}")
    print(f"Comparison log:   {LOG_PATH}")

    if log_rows:
        dist_deltas = [r["dist_delta_pct"] for r in log_rows if abs(r["dist_delta_pct"]) > 0.01]
        dur_deltas = [r["dur_delta_pct"] for r in log_rows if abs(r["dur_delta_pct"]) > 0.01]

        print(f"\n--- Distance Changes ---")
        print(f"  Segments changed: {len(dist_deltas)}/{len(log_rows)}")
        if dist_deltas:
            print(f"  Mean delta:   {pystats.mean(dist_deltas):+.2f}%")
            print(f"  Median delta: {pystats.median(dist_deltas):+.2f}%")
            print(f"  Range:        {min(dist_deltas):+.2f}% to {max(dist_deltas):+.2f}%")

        print(f"\n--- Duration Changes ---")
        print(f"  Segments changed: {len(dur_deltas)}/{len(log_rows)}")
        if dur_deltas:
            print(f"  Mean delta:   {pystats.mean(dur_deltas):+.2f}%")
            print(f"  Median delta: {pystats.median(dur_deltas):+.2f}%")
            print(f"  Range:        {min(dur_deltas):+.2f}% to {max(dur_deltas):+.2f}%")

        # Flag large outliers
        big_dist = [r for r in log_rows if abs(r["dist_delta_pct"]) > 20]
        big_dur = [r for r in log_rows if abs(r["dur_delta_pct"]) > 20]
        if big_dist:
            print(f"\n  !! {len(big_dist)} segments with >20% distance change:")
            for r in big_dist[:10]:
                print(f"     {r['segment_id']}: {r['old_distance_km']:.3f} -> {r['new_distance_km']:.3f} km ({r['dist_delta_pct']:+.1f}%)")
        if big_dur:
            print(f"\n  !! {len(big_dur)} segments with >20% duration change:")
            for r in big_dur[:10]:
                print(f"     {r['segment_id']}: {r['old_duration_s']:.0f} -> {r['new_duration_s']:.0f} s ({r['dur_delta_pct']:+.1f}%)")


if __name__ == "__main__":
    main()
