"""Recompute distance_km for all segments using reset-safe logic.

Sums positive trip_nm deltas instead of last - first, handling odometer resets.

Usage:
    cd backend && source venv/Scripts/activate && python recompute_distance.py
"""

import duckdb
import polars as pl
from pathlib import Path

from app.config import settings


def compute_distance(parquet_path: str) -> float:
    """Compute distance from a segment's Parquet data, handling odometer resets."""
    path = Path(parquet_path)
    if not path.exists():
        return 0.0

    seg_df = pl.read_parquet(path)
    if len(seg_df) < 2:
        return 0.0

    trip_vals = seg_df["trip_nm"].to_list()
    total_nm = 0.0
    for i in range(1, len(trip_vals)):
        delta = trip_vals[i] - trip_vals[i - 1]
        if delta > 0:
            total_nm += delta
    return round(total_nm * 1.852, 4)


def main():
    db = duckdb.connect(settings.duckdb_path)

    rows = db.execute("""
        SELECT s.segment_id, s.parquet_path, st.distance_km as old_dist
        FROM segments s
        JOIN segment_statistics st ON s.segment_id = st.segment_id
        ORDER BY s.segment_id
    """).fetchall()

    print(f"Recomputing distance for {len(rows)} segments...\n")

    updated = 0
    for segment_id, parquet_path, old_dist in rows:
        new_dist = compute_distance(parquet_path)

        if abs(old_dist - new_dist) > 0.0001:
            db.execute("""
                UPDATE segment_statistics
                SET distance_km = ?,
                    energy_economy_kwh_per_km = CASE WHEN ? > 0
                        THEN motor_energy_kwh / ? ELSE NULL END
                WHERE segment_id = ?
            """, [new_dist, new_dist, new_dist, segment_id])
            pct = ((new_dist - old_dist) / abs(old_dist) * 100) if old_dist != 0 else 0
            print(f"  {segment_id}: {old_dist:.4f}km -> {new_dist:.4f}km ({pct:+.1f}%)")
            updated += 1

    print(f"\nDone. Updated {updated}/{len(rows)} segments.")
    db.close()


if __name__ == "__main__":
    main()
