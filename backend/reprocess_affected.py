"""Re-process dates affected by the Int64 GPS truncation bug.

The bug: Polars inferred Int64 for lat/lon when parsed dicts mixed int 0
(vessel off) with float 14.559 (GPS active), truncating coords and causing
0 valid rows / 0% GPS.

This script queries the running backend to find all files for the affected
dates and re-submits them through the pipeline. Works on any machine.

Usage:
    1. Make sure the backend is running: uvicorn app.main:app --reload
    2. Run: python reprocess_affected.py
    3. Optional: python reprocess_affected.py --host 192.168.1.50 --port 8000
    4. Custom dates: python reprocess_affected.py --dates 2026-02-14 2026-02-16
"""

import argparse
import sys
import time

import httpx

# Dates identified by the audit as having 0 valid rows due to the bug.
# (20260215_PM excluded — genuinely all lat=0, not a bug)
DEFAULT_AFFECTED_DATES = [
    "2025-10-29",
    "2025-10-30",
    "2025-12-11",
    "2026-01-21",
    "2026-01-26",
    "2026-02-14",
    "2026-02-16",
    "2026-02-18",
]


def main():
    parser = argparse.ArgumentParser(description="Re-process bug-affected CSV dates")
    parser.add_argument("--host", default="localhost", help="Backend host (default: localhost)")
    parser.add_argument("--port", default=8000, type=int, help="Backend port (default: 8000)")
    parser.add_argument("--dates", nargs="+", default=None,
                        help="Override affected dates (default: 8 known dates from audit)")
    args = parser.parse_args()

    api = f"http://{args.host}:{args.port}"
    affected_dates = set(args.dates or DEFAULT_AFFECTED_DATES)

    # 1. Check server is reachable
    try:
        httpx.get(f"{api}/api/dates", timeout=5)
    except httpx.ConnectError:
        print(f"ERROR: Cannot reach backend at {api}")
        print("Start it first: uvicorn app.main:app --reload")
        sys.exit(1)

    print(f"Connected to backend at {api}\n")

    # 2. Get all uploaded files, filter to affected dates
    resp = httpx.get(f"{api}/api/files", timeout=10)
    if resp.status_code != 200:
        print(f"ERROR: Could not list files ({resp.status_code})")
        sys.exit(1)

    all_files = resp.json()

    reprocess_files = sorted(
        f["filename"] for f in all_files
        if f.get("date") in affected_dates
    )

    if not reprocess_files:
        print("No files found for the affected dates. Check that CSVs are in the raw directory.")
        sys.exit(1)

    dates_found = sorted({f["date"] for f in all_files if f.get("date") in affected_dates})
    print(f"Re-processing {len(dates_found)} dates, {len(reprocess_files)} files:\n")
    for name in reprocess_files:
        print(f"  {name}")

    # 3. Submit to pipeline
    print(f"\nSubmitting to pipeline...")
    resp = httpx.post(f"{api}/api/pipeline/run", json=reprocess_files, timeout=30)
    if resp.status_code != 200:
        print(f"ERROR: Pipeline request failed ({resp.status_code}): {resp.text}")
        sys.exit(1)

    job = resp.json()
    job_id = job["job_id"]
    print(f"Job started: {job_id}\n")

    # 4. Poll until complete
    while True:
        time.sleep(3)
        resp = httpx.get(f"{api}/api/pipeline/status/{job_id}", timeout=10)
        job = resp.json()
        status = job["status"]
        progress = job.get("progress", "")

        print(f"\r  Status: {status}  {progress}".ljust(60), end="", flush=True)

        if status in ("completed", "failed"):
            print()
            break

    print(f"\nPipeline finished: {status}")

    if status == "failed":
        print(f"Error: {job.get('error', 'unknown')}")
        sys.exit(1)

    # 5. Verify
    print("\nVerification:\n")
    print(f"  {'Date':<14} {'Segments':>8}")
    print(f"  {'-'*24}")

    for date in dates_found:
        resp = httpx.get(f"{api}/api/segments/{date}", timeout=10)
        if resp.status_code == 200:
            segs = resp.json()
            count = len(segs) if isinstance(segs, list) else 0
        else:
            count = "ERR"
        print(f"  {date:<12} {count:>8}")

    print("\nDone!")


if __name__ == "__main__":
    main()
