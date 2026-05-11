"""Recompute duration_seconds for all segments using active-only logic.

Only sums time between consecutive rows where SOG >= 0.5 kn and gap <= 5s.
Much faster than full re-ingestion since it reads from existing Parquet files.

Usage:
    cd backend && source venv/Scripts/activate && python recompute_duration.py
"""

import duckdb
import polars as pl
from pathlib import Path

from app.config import settings

ACTIVE_SPEED_THRESHOLD = 0.5  # knots
MAX_GAP_SECONDS = 5.0


def compute_active_duration(parquet_path: str) -> float:
    """Compute active duration from a segment's Parquet data."""
    path = Path(parquet_path)
    if not path.exists():
        print(f"  WARNING: {parquet_path} not found, skipping")
        return 0.0

    # Each segment has its own Parquet file — read the whole thing
    seg_df = pl.read_parquet(path)

    if len(seg_df) < 2:
        return 0.0

    active_ts = seg_df.filter(
        pl.col("speed_over_ground") >= ACTIVE_SPEED_THRESHOLD
    )["timestamp"].to_list()

    duration_s = 0.0
    for i in range(1, len(active_ts)):
        dt = (active_ts[i] - active_ts[i - 1]).total_seconds()
        if dt <= MAX_GAP_SECONDS:
            duration_s += dt

    return round(duration_s, 2)


def main():
    db = duckdb.connect(settings.duckdb_path)

    rows = db.execute("""
        SELECT s.segment_id, s.parquet_path,
               st.duration_seconds as old_duration
        FROM segments s
        JOIN segment_statistics st ON s.segment_id = st.segment_id
        ORDER BY s.segment_id
    """).fetchall()

    print(f"Recomputing duration for {len(rows)} segments...\n")

    updated = 0
    for segment_id, parquet_path, old_dur in rows:
        new_dur = compute_active_duration(parquet_path)

        if old_dur != new_dur:
            db.execute(
                "UPDATE segment_statistics SET duration_seconds = ? WHERE segment_id = ?",
                [new_dur, segment_id],
            )
            diff = new_dur - old_dur
            pct = (diff / old_dur * 100) if old_dur else 0
            print(f"  {segment_id}: {old_dur:.1f}s -> {new_dur:.1f}s ({pct:+.1f}%)")
            updated += 1

    print(f"\nDone. Updated {updated}/{len(rows)} segments.")
    db.close()


if __name__ == "__main__":
    main()
