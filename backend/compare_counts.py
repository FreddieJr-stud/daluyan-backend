"""Compare before/after segment counts from re-processing."""
import json
import sys
from collections import defaultdict

import httpx

api = "http://127.0.0.1:8000"
resp = httpx.get(f"{api}/api/data/statistics", timeout=30)
resp.raise_for_status()
data = resp.json()

counts = defaultdict(int)
for seg in data:
    sid = seg.get("segment_id", "")
    date = sid[:10]
    counts[date] += 1

total = sum(counts.values())
print(f"AFTER: {total} segments across {len(counts)} dates\n")

before = {
    "2025-09-30": 3, "2025-10-01": 2, "2025-10-28": 2, "2025-10-29": 6,
    "2025-10-30": 4, "2025-11-04": 3, "2025-11-05": 4, "2025-11-11": 5,
    "2025-11-12": 2, "2025-11-17": 6, "2025-11-19": 9, "2025-11-21": 10,
    "2025-11-24": 12, "2025-11-26": 9, "2025-11-28": 9, "2025-12-01": 10,
    "2025-12-02": 3, "2025-12-03": 12, "2025-12-04": 11, "2025-12-05": 8,
    "2025-12-06": 8, "2025-12-08": 8, "2025-12-09": 9, "2025-12-11": 9,
    "2025-12-12": 9, "2025-12-15": 10, "2025-12-16": 9, "2025-12-17": 14,
    "2025-12-18": 11, "2025-12-19": 11, "2025-12-20": 9, "2025-12-22": 10,
    "2025-12-23": 11, "2026-01-05": 11, "2026-01-06": 12, "2026-01-07": 8,
    "2026-01-08": 10, "2026-01-12": 9, "2026-01-13": 11, "2026-01-14": 8,
    "2026-01-15": 11, "2026-01-16": 11, "2026-01-17": 10, "2026-01-19": 11,
    "2026-01-21": 11, "2026-01-22": 10, "2026-01-23": 11, "2026-01-24": 10,
    "2026-01-26": 11, "2026-01-27": 10, "2026-01-28": 11, "2026-01-29": 9,
    "2026-01-30": 4, "2026-01-31": 12, "2026-02-03": 1, "2026-02-04": 12,
    "2026-02-05": 12, "2026-02-06": 12, "2026-02-07": 12, "2026-02-09": 11,
    "2026-02-12": 9, "2026-02-13": 2, "2026-02-14": 12, "2026-02-16": 11,
    "2026-02-17": 11, "2026-02-18": 11, "2026-02-19": 12, "2026-02-20": 12,
    "2026-02-23": 12, "2026-02-24": 24, "2026-02-25": 11, "2026-02-26": 10,
    "2026-02-27": 12, "2026-02-28": 10, "2026-03-01": 1, "2026-03-02": 11,
    "2026-03-03": 1, "2026-03-04": 1, "2026-03-05": 1, "2026-03-06": 24,
}

all_dates = sorted(set(list(before.keys()) + list(counts.keys())))

print(f"{'Date':<14} {'Before':>8} {'After':>8} {'Diff':>8}")
print("-" * 42)

changed = 0
for date in all_dates:
    b = before.get(date, 0)
    a = counts.get(date, 0)
    diff = a - b
    marker = " *" if diff != 0 else ""
    print(f"  {date:<12} {b:>6} {a:>6} {diff:>+6}{marker}")
    if diff != 0:
        changed += 1

total_before = sum(before.values())
print("-" * 42)
print(f"  {'TOTAL':<12} {total_before:>6} {total:>6} {total - total_before:>+6}")
print(f"\n  {changed} dates changed out of {len(all_dates)}")

# Save report
report = {
    "total_before": total_before,
    "total_after": total,
    "dates_changed": changed,
    "before": before,
    "after": dict(sorted(counts.items())),
}
with open("reprocess_report.json", "w") as f:
    json.dump(report, f, indent=2)
print("\nReport saved to reprocess_report.json")
