#!/usr/bin/env python3
"""One-shot ridership import script.

Usage (from backend/ directory with venv active):

    python scripts/import_ridership.py
        Imports the first .xlsx file found in RidershipData/ (relative to backend/).

    python scripts/import_ridership.py path/to/file.xlsx
        Imports the specified Excel file.

After importing, the script also runs Phase 2 (segment enrichment) so that
all existing segments get ridership metrics immediately.
"""

from __future__ import annotations

import sys
from pathlib import Path

# Make sure the backend package is importable when run from the backend/ dir.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.core.ridership import (
    compute_pob,
    enrich_segments_with_ridership,
    ingest_ridership,
    parse_ridership_excel,
)
from app.core.storage import get_db


def _resolve_path(arg: str | None) -> Path:
    """Resolve the Excel file path from CLI arg or auto-discover."""
    if arg:
        p = Path(arg)
        if not p.exists():
            # Try relative to backend/
            p = Path(__file__).parent.parent / arg
        if not p.exists():
            print(f"ERROR: File not found: {arg}")
            sys.exit(1)
        return p

    # Auto-discover: look for .xlsx in RidershipData/ sibling of backend/
    candidates = [
        Path(__file__).parent.parent / "RidershipData",
        Path(__file__).parent.parent.parent / "RidershipData",
    ]
    for folder in candidates:
        if folder.is_dir():
            xlsx_files = sorted(folder.glob("*.xlsx"))
            if xlsx_files:
                return xlsx_files[0]

    print("ERROR: No .xlsx file found. Pass the path as an argument.")
    sys.exit(1)


def main() -> None:
    path = _resolve_path(sys.argv[1] if len(sys.argv) > 1 else None)
    print(f"Importing ridership data from: {path}")

    # --- Phase 1: parse & ingest ---
    print("Parsing Excel file...")
    df_raw = parse_ridership_excel(path)
    print(f"  Parsed {len(df_raw)} ridership events")

    print("Computing passengers-on-board...")
    df = compute_pob(df_raw)

    db = get_db()
    # Clear previous ridership data to avoid stale rows from prior imports
    from app.core.ridership import ensure_ridership_tables
    ensure_ridership_tables(db)
    db.execute("DELETE FROM ridership")
    db.execute("DELETE FROM segment_ridership")

    print("Ingesting into DuckDB...")
    n_ingested = ingest_ridership(db, df)
    print(f"  Ingested {n_ingested} rows into `ridership` table")

    # --- Phase 2: segment enrichment ---
    print("Enriching segments with ridership data...")
    n_enriched = enrich_segments_with_ridership(db)
    print(f"  Matched ridership to {n_enriched} segments")

    print("\nDone!")
    print(f"  Source file  : {path.name}")
    print(f"  Events parsed: {len(df_raw)}")
    print(f"  Rows ingested: {n_ingested}")
    print(f"  Segs enriched: {n_enriched}")


if __name__ == "__main__":
    main()
