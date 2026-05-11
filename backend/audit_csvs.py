"""Audit all CSVs in unzipped_data/ through the ingestion pipeline.

Produces a summary table sorted by filename, flags files with 0 valid rows
or 0% GPS coverage, and prints aggregate stats.
"""

import sys
from pathlib import Path

# Ensure the backend package is importable
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.core.ingestion import ingest_csv


def main():
    data_dir = Path(__file__).resolve().parent.parent / "unzipped_data"
    csvs = sorted(data_dir.glob("*.csv"))

    if not csvs:
        print(f"No CSV files found in {data_dir}")
        return

    print(f"Auditing {len(csvs)} CSV files in {data_dir}\n")

    # Column headers
    hdr = (
        f"{'File':<25} {'Total':>8} {'Vessel':>8} {'Valid':>8} "
        f"{'Skip':>6} {'Err':>6} {'GPS%':>6} "
        f"{'OOB':>6} {'ConnErr':>6} {'InvSt':>6} {'Trips':>6} {'Status':<10}"
    )
    sep = "-" * len(hdr)

    results = []
    flagged = []

    for i, csv_path in enumerate(csvs, 1):
        try:
            out = ingest_csv(csv_path)
            r = out.result
            q = r.quality_report

            errs = q.error_types or {}
            oob = errs.get("gps_out_of_bounds", 0)
            conn = errs.get("connection_error", 0)
            inv = errs.get("invalid_vessel_state", 0)

            row = {
                "file": csv_path.name,
                "total": q.total_rows,
                "vessel": q.vessel_rows,
                "valid": q.valid_rows,
                "skip": q.skipped_rows,
                "err": q.error_rows,
                "gps": q.gps_coverage_percent,
                "oob": oob,
                "conn": conn,
                "inv": inv,
                "trips": r.row_count,
                "status": r.status,
                "time": q.processing_time_seconds,
            }
            results.append(row)

            flag = ""
            if q.valid_rows == 0:
                flag = "NO VALID ROWS"
            elif q.gps_coverage_percent < 50:
                flag = f"LOW GPS ({q.gps_coverage_percent:.0f}%)"

            if flag:
                flagged.append((csv_path.name, flag))

        except Exception as e:
            results.append({
                "file": csv_path.name,
                "total": 0, "vessel": 0, "valid": 0,
                "skip": 0, "err": 0, "gps": 0.0,
                "oob": 0, "conn": 0, "inv": 0,
                "trips": 0, "status": "ERROR", "time": 0,
            })
            flagged.append((csv_path.name, f"EXCEPTION: {e}"))

        # Progress
        print(f"\r  Processing {i}/{len(csvs)}: {csv_path.name}...", end="", flush=True)

    print("\r" + " " * 80 + "\r", end="")  # clear progress line

    # Print table
    print(hdr)
    print(sep)
    for r in results:
        line = (
            f"{r['file']:<25} {r['total']:>8,} {r['vessel']:>8,} {r['valid']:>8,} "
            f"{r['skip']:>6,} {r['err']:>6,} {r['gps']:>5.1f}% "
            f"{r['oob']:>6,} {r['conn']:>6,} {r['inv']:>6,} {r['trips']:>6,} {r['status']:<10}"
        )
        print(line)

    print(sep)

    # Aggregates
    total_files = len(results)
    total_valid = sum(r["valid"] for r in results)
    total_vessel = sum(r["vessel"] for r in results)
    total_trips = sum(r["trips"] for r in results)
    total_time = sum(r["time"] for r in results)
    success_count = sum(1 for r in results if r["valid"] > 0)

    print(f"\n{'='*60}")
    print(f"SUMMARY")
    print(f"{'='*60}")
    print(f"  Files audited:     {total_files}")
    print(f"  Files with data:   {success_count} / {total_files}")
    print(f"  Total vessel rows: {total_vessel:,}")
    print(f"  Total valid rows:  {total_valid:,}")
    print(f"  Total trip rows:   {total_trips:,}")
    print(f"  Processing time:   {total_time:.1f}s")

    if flagged:
        print(f"\n{'='*60}")
        print(f"FLAGGED FILES ({len(flagged)})")
        print(f"{'='*60}")
        for name, reason in flagged:
            print(f"  {name:<25} {reason}")
    else:
        print(f"\n  All files passed — no issues found.")


if __name__ == "__main__":
    main()
