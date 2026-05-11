"""Verify that the segmentation fix is correctly applied and data is consistent.

This script checks three things:
  1. CODE CHECK: segmentation.py has the correct post-fix constants
  2. DATA CHECK: DuckDB segment counts match expected totals
  3. PARQUET CHECK: parquet trip files exist and match DuckDB records

Run from the backend directory:
    cd Daluyan_V2/backend
    python verify_segmentation.py

No backend server required. Works on any machine with the repo + DuckDB file.

Expected output (all PASS):
    [PASS] SPEED_ARRIVING_KN = 3.0 (was 1.0 before fix)
    [PASS] ARRIVING_DWELL_S = 3.0 (was 30.0 before fix)
    [PASS] HEADING_REVERSAL_DEG = 90.0 (added in fix)
    [PASS] visited_other_station logic present
    [PASS] heading_reversed logic present
    [PASS] Total segments: 946 (expected >= 900)
    [PASS] Unique dates: 96 (expected >= 90)
    [PASS] Uploaded files: 182
    ...
"""

from __future__ import annotations

import importlib
import inspect
import sys
from pathlib import Path

# ---------------------------------------------------------------------------
# Configuration — update these if data grows after future retrains
# ---------------------------------------------------------------------------
EXPECTED_MIN_SEGMENTS = 900     # floor so future data additions still pass
EXPECTED_MIN_DATES = 90         # floor so future data additions still pass
EXPECTED_EXACT_SEGMENTS = 990   # exact count as of Apr 11, 2026 (data through Mar 31)
EXPECTED_EXACT_DATES = 102

# Post-fix constant values (from Mar 7, 2026 fix)
EXPECTED_SPEED_ARRIVING_KN = 3.0    # was 1.0 before fix
EXPECTED_ARRIVING_DWELL_S = 3.0     # was 30.0 before fix
EXPECTED_HEADING_REVERSAL_DEG = 90.0  # did not exist before fix


def _status(passed: bool, msg: str) -> bool:
    tag = "\033[92m[PASS]\033[0m" if passed else "\033[91m[FAIL]\033[0m"
    print(f"  {tag} {msg}")
    return passed


def check_code() -> list[bool]:
    """Verify segmentation.py has the correct post-fix constants and logic."""
    print("\n=== 1. CODE CHECK: segmentation.py constants ===")
    results = []

    # Import the module
    backend_dir = Path(__file__).resolve().parent
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))

    try:
        import app.core.segmentation as seg
    except ImportError as e:
        print(f"  \033[91m[FAIL]\033[0m Cannot import segmentation module: {e}")
        print("        Make sure you run this from the backend/ directory.")
        return [False]

    # Check constants
    results.append(_status(
        seg.SPEED_ARRIVING_KN == EXPECTED_SPEED_ARRIVING_KN,
        f"SPEED_ARRIVING_KN = {seg.SPEED_ARRIVING_KN} (was 1.0 before fix, expected {EXPECTED_SPEED_ARRIVING_KN})"
    ))
    results.append(_status(
        seg.ARRIVING_DWELL_S == EXPECTED_ARRIVING_DWELL_S,
        f"ARRIVING_DWELL_S = {seg.ARRIVING_DWELL_S} (was 30.0 before fix, expected {EXPECTED_ARRIVING_DWELL_S})"
    ))
    results.append(_status(
        seg.HEADING_REVERSAL_DEG == EXPECTED_HEADING_REVERSAL_DEG,
        f"HEADING_REVERSAL_DEG = {seg.HEADING_REVERSAL_DEG} (added in fix, expected {EXPECTED_HEADING_REVERSAL_DEG})"
    ))

    # Check that key logic is present in source code
    source = inspect.getsource(seg.segment_trips)

    has_visited = "visited_other_station" in source
    results.append(_status(has_visited, "visited_other_station logic present" if has_visited
                           else "MISSING: visited_other_station (return-to-departure detection)"))

    has_reversal = "heading_reversed" in source
    results.append(_status(has_reversal, "heading_reversed logic present" if has_reversal
                           else "MISSING: heading_reversed (turnaround detection)"))

    has_heading_diff = "_heading_diff" in source
    results.append(_status(has_heading_diff, "_heading_diff() called for reversal detection" if has_heading_diff
                           else "MISSING: _heading_diff() call"))

    return results


def check_duckdb() -> list[bool]:
    """Verify DuckDB segment counts match expected totals."""
    print("\n=== 2. DATA CHECK: DuckDB segment counts ===")
    results = []

    db_path = Path(__file__).resolve().parent / "data" / "daluyan.duckdb"
    if not db_path.exists():
        print(f"  \033[91m[FAIL]\033[0m DuckDB not found at {db_path}")
        print("        If this is a fresh clone, you need the DuckDB file from the data pipeline.")
        return [False]

    try:
        import duckdb
    except ImportError:
        print("  \033[91m[FAIL]\033[0m duckdb package not installed. Run: pip install duckdb")
        return [False]

    con = duckdb.connect(str(db_path), read_only=True)

    try:
        # Total segments
        total = con.execute("SELECT COUNT(*) FROM segments").fetchone()[0]
        results.append(_status(
            total >= EXPECTED_MIN_SEGMENTS,
            f"Total segments: {total} (expected >= {EXPECTED_MIN_SEGMENTS}, exact v10.5 = {EXPECTED_EXACT_SEGMENTS})"
        ))

        # Unique dates
        dates = con.execute(
            "SELECT COUNT(DISTINCT CAST(departure_time AS DATE)) FROM segments"
        ).fetchone()[0]
        results.append(_status(
            dates >= EXPECTED_MIN_DATES,
            f"Unique dates: {dates} (expected >= {EXPECTED_MIN_DATES}, exact v10.5 = {EXPECTED_EXACT_DATES})"
        ))

        # Uploaded files
        files = con.execute("SELECT COUNT(*) FROM files").fetchone()[0]
        results.append(_status(files > 0, f"Uploaded files: {files}"))

        # Direction distribution (should have both upstream and downstream)
        directions = con.execute(
            "SELECT direction, COUNT(*) as cnt FROM segments GROUP BY direction ORDER BY cnt DESC"
        ).fetchall()
        dir_dict = {d[0]: d[1] for d in directions}
        has_both = "upstream" in dir_dict and "downstream" in dir_dict
        results.append(_status(
            has_both,
            f"Directions: {', '.join(f'{d}={c}' for d, c in dir_dict.items())}"
        ))

        # Station coverage (should have multiple departure stations)
        stations = con.execute(
            "SELECT COUNT(DISTINCT departure_station) FROM segments"
        ).fetchone()[0]
        results.append(_status(
            stations >= 5,
            f"Unique departure stations: {stations} (expected >= 5 of 9)"
        ))

        # Date range
        date_range = con.execute(
            "SELECT MIN(CAST(departure_time AS DATE)), MAX(CAST(departure_time AS DATE)) FROM segments"
        ).fetchone()
        results.append(_status(
            True,
            f"Date range: {date_range[0]} to {date_range[1]}"
        ))

        # Per-date segment counts for high-change dates (spot check the fix)
        print("\n  --- Spot-check: dates most affected by segmentation fix ---")
        spot_checks = [
            ("2025-10-28", 16, "was 2 before fix"),
            ("2025-11-05", 22, "was 4 before fix"),
            ("2025-11-11", 25, "was 5 before fix"),
            ("2025-11-12", 22, "was 2 before fix"),
        ]
        for date_str, expected_min, note in spot_checks:
            count = con.execute(
                "SELECT COUNT(*) FROM segments WHERE CAST(departure_time AS DATE) = ?",
                [date_str]
            ).fetchone()[0]
            passed = count >= expected_min
            results.append(_status(
                passed,
                f"{date_str}: {count} segments (expected >= {expected_min}, {note})"
            ))

    finally:
        con.close()

    return results


def check_parquet() -> list[bool]:
    """Verify parquet trip files exist and match DuckDB records."""
    print("\n=== 3. PARQUET CHECK: trip file integrity ===")
    results = []

    parquet_dir = Path(__file__).resolve().parent / "data" / "parquet"
    if not parquet_dir.exists():
        print(f"  \033[93m[SKIP]\033[0m Parquet directory not found at {parquet_dir}")
        print("        Parquet files are generated by the data pipeline.")
        return []

    parquet_files = sorted(parquet_dir.glob("*.parquet"))
    results.append(_status(
        len(parquet_files) > 0,
        f"Parquet files found: {len(parquet_files)}"
    ))

    if not parquet_files:
        return results

    # Cross-reference with DuckDB
    db_path = Path(__file__).resolve().parent / "data" / "daluyan.duckdb"
    if db_path.exists():
        try:
            import duckdb
            con = duckdb.connect(str(db_path), read_only=True)
            db_paths = con.execute(
                "SELECT parquet_path FROM segments WHERE parquet_path IS NOT NULL"
            ).fetchall()
            con.close()

            db_filenames = {Path(p[0]).name for p in db_paths}
            disk_filenames = {f.name for f in parquet_files}

            # Files in DB but not on disk
            missing_on_disk = db_filenames - disk_filenames
            results.append(_status(
                len(missing_on_disk) == 0,
                f"DB records with matching parquet files: {len(db_filenames - missing_on_disk)}/{len(db_filenames)}"
                + (f" ({len(missing_on_disk)} missing on disk)" if missing_on_disk else "")
            ))

            # Files on disk but not in DB (orphans)
            orphans = disk_filenames - db_filenames
            if orphans:
                results.append(_status(True, f"Orphan parquet files (on disk, not in DB): {len(orphans)}"))

        except ImportError:
            pass

    return results


def main():
    print("=" * 60)
    print("  M/B Dalaray Segmentation Verification")
    print("  Checks that the Mar 7, 2026 segmentation fix is applied")
    print("=" * 60)

    all_results = []
    all_results.extend(check_code())
    all_results.extend(check_duckdb())
    all_results.extend(check_parquet())

    # Summary
    passed = sum(1 for r in all_results if r)
    failed = sum(1 for r in all_results if not r)
    total = len(all_results)

    print("\n" + "=" * 60)
    if failed == 0:
        print(f"  \033[92mALL {total} CHECKS PASSED\033[0m")
        print("  Segmentation fix is correctly applied and data is consistent.")
    else:
        print(f"  \033[91m{failed} of {total} CHECKS FAILED\033[0m")
        print("  Review the failures above. Common causes:")
        print("  - Code not pulled: run 'git pull origin main'")
        print("  - Missing DuckDB: copy data/daluyan.duckdb from the data pipeline")
        print("  - Old segmentation: re-run the data pipeline to re-segment")
    print("=" * 60)

    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
