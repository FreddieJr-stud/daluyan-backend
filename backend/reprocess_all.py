"""Re-process ALL dates through the updated segmentation pipeline.

Queries the running backend for all uploaded files, submits them as a
single pipeline job, polls until completion, and prints before/after
segment counts.

Usage:
    1. Start the backend:  start-dev.bat  (or uvicorn app.main:app --reload)
    2. Run:  cd backend && python reprocess_all.py

The script saves before/after segment counts to reprocess_report.json.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import defaultdict
from pathlib import Path

import httpx

TIMEOUT = httpx.Timeout(30.0, connect=10.0)


def get_segment_counts(api: str) -> dict[str, int]:
    """Query segment counts per date from the API."""
    resp = httpx.get(f"{api}/api/data/statistics", timeout=TIMEOUT)
    resp.raise_for_status()
    data = resp.json()
    counts: dict[str, int] = defaultdict(int)
    for seg in data:
        sid = seg.get("segment_id", "")
        date = sid[:10]
        counts[date] += 1
    return dict(sorted(counts.items()))


def main():
    parser = argparse.ArgumentParser(description="Re-process all dates with updated segmentation")
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--port", default=8000, type=int)
    parser.add_argument("--dry-run", action="store_true", help="Show what would be submitted without running")
    args = parser.parse_args()

    api = f"http://{args.host}:{args.port}"

    # 1. Check server is reachable
    try:
        httpx.get(f"{api}/api/data/existing-dates", timeout=TIMEOUT)
    except httpx.ConnectError:
        print(f"ERROR: Cannot reach backend at {api}")
        print("Start it first: start-dev.bat")
        sys.exit(1)

    print(f"Connected to backend at {api}\n")

    # 2. Record BEFORE segment counts
    print("Recording BEFORE segment counts...")
    before = get_segment_counts(api)
    total_before = sum(before.values())
    print(f"  {total_before} segments across {len(before)} dates\n")

    # 3. Get all uploaded files (exclude _off charging files)
    resp = httpx.get(f"{api}/api/files", timeout=TIMEOUT)
    resp.raise_for_status()
    all_files = resp.json()

    operational_files = sorted(
        f["filename"] for f in all_files
        if "_off" not in f["filename"].lower()
    )

    dates_covered = sorted({f["date"] for f in all_files if f.get("date") and "_off" not in f["filename"].lower()})

    print(f"Found {len(operational_files)} operational files across {len(dates_covered)} dates")

    if args.dry_run:
        print("\n[DRY RUN] Would submit these files:")
        for f in operational_files:
            print(f"  {f}")
        print(f"\nDates: {', '.join(dates_covered)}")
        return

    # 4. Submit to pipeline
    print(f"\nSubmitting {len(operational_files)} files to pipeline...")
    resp = httpx.post(f"{api}/api/pipeline/run", json=operational_files, timeout=TIMEOUT)
    if resp.status_code != 200:
        print(f"ERROR: Pipeline request failed ({resp.status_code}): {resp.text}")
        sys.exit(1)

    job = resp.json()
    job_id = job["job_id"]
    print(f"Job started: {job_id}\n")

    # 5. Poll until complete
    start_time = time.time()
    while True:
        time.sleep(5)
        resp = httpx.get(f"{api}/api/pipeline/status/{job_id}", timeout=TIMEOUT)
        job = resp.json()
        status = job["status"]
        progress = job.get("progress", 0)
        message = job.get("message", "")
        elapsed = time.time() - start_time

        print(f"\r  [{elapsed:5.0f}s] {status:<20} {progress:6.1%}  {message}".ljust(80), end="", flush=True)

        if status in ("complete", "completed", "failed", "error"):
            print()
            break

    elapsed_total = time.time() - start_time
    print(f"\nPipeline finished: {status} ({elapsed_total:.0f}s)")

    if status == "failed":
        print(f"Error: {job.get('error', 'unknown')}")
        sys.exit(1)

    # 6. Record AFTER segment counts
    print("\nRecording AFTER segment counts...")
    after = get_segment_counts(api)
    total_after = sum(after.values())
    print(f"  {total_after} segments across {len(after)} dates\n")

    # 7. Compare
    all_dates = sorted(set(list(before.keys()) + list(after.keys())))
    print(f"{'Date':<14} {'Before':>8} {'After':>8} {'Diff':>8}")
    print(f"{'-'*40}")

    changed = 0
    for date in all_dates:
        b = before.get(date, 0)
        a = after.get(date, 0)
        diff = a - b
        marker = "" if diff == 0 else " *"
        print(f"  {date:<12} {b:>6} {a:>6} {diff:>+6}{marker}")
        if diff != 0:
            changed += 1

    print(f"{'-'*40}")
    print(f"  {'TOTAL':<12} {total_before:>6} {total_after:>6} {total_after - total_before:>+6}")
    print(f"\n  {changed} dates changed out of {len(all_dates)}")

    # 8. Save report
    report = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "elapsed_seconds": round(elapsed_total),
        "total_before": total_before,
        "total_after": total_after,
        "dates_changed": changed,
        "before": before,
        "after": after,
    }
    report_path = Path(__file__).parent / "reprocess_report.json"
    report_path.write_text(json.dumps(report, indent=2))
    print(f"\nReport saved to: {report_path}")


if __name__ == "__main__":
    main()
