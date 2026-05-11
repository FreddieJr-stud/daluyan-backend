# M/B Dalaray — Repository Sync & Verification Guide

**Last updated:** April 11, 2026
**Author:** Fred (with Claude Code)

This guide helps verify that your local copy of the thesis repo is correctly
set up and in sync. It covers the data pipeline, segmentation engine, ML models,
and backend server. Use this after pulling the repo to a new machine or when
troubleshooting mismatches between collaborators.

---

## Table of Contents

1. [Quick Health Check](#1-quick-health-check)
2. [Environment Prerequisites](#2-environment-prerequisites)
3. [Segmentation Verification](#3-segmentation-verification)
4. [DuckDB Data Verification](#4-duckdb-data-verification)
5. [Model Artifacts Verification](#5-model-artifacts-verification)
6. [Backend Pipeline Verification](#6-backend-pipeline-verification)
7. [Sync Procedures](#7-sync-procedures)
8. [Expected Values Reference](#8-expected-values-reference)
9. [Known Platform Differences](#9-known-platform-differences)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Quick Health Check

Run this first. It checks code constants, DuckDB counts, and parquet integrity
in one shot (19 checks):

```bash
cd Daluyan_V2/backend
python verify_segmentation.py
```

**If all 19 checks pass** — you're in sync. You can stop here.

**If any checks fail** — continue to the relevant section below.

---

## 2. Environment Prerequisites

### Python Version

The project requires **Python >= 3.11**. We develop on Python 3.12.
Python 3.14 also works but has some quirks (see [Known Platform Differences](#9-known-platform-differences)).

```bash
python --version
```

### Required Packages (Backend)

From `Daluyan_V2/backend/pyproject.toml`:

```
fastapi >= 0.115.0
uvicorn[standard] >= 0.30.0
polars >= 1.0.0
duckdb >= 1.0.0
pydantic >= 2.0.0
pydantic-settings >= 2.0.0
python-multipart >= 0.0.9
openpyxl >= 3.1.0
httpx >= 0.27.0
```

Dev dependencies: `pytest >= 8.0.0`, `pytest-asyncio >= 0.23.0`

Install:
```bash
cd Daluyan_V2/backend
pip install -e ".[dev]"
```

### Required Packages (ML Models)

From `Ferry_digial_shadow/Models/`:
```
xgboost
numpy
scipy
polars
duckdb
optuna          # only for training
scikit-learn    # only for training
matplotlib      # only for plots
```

### Frontend (if needed)

```bash
cd Daluyan_V2/frontend
npm install
```

---

## 3. Segmentation Verification

The segmentation engine was fixed on March 7, 2026 (commits `035e06e`, `ccb7904`).
The fix added heading reversal detection, relaxed arrival thresholds, and
return-to-departure tracking. Full details in `Ferry_digial_shadow/Models/TRAINING_LOG.md`
under "Trip Segmentation Fix (Mar 6-7, 2026)".

### Step 1: Verify the fix is in your code

```bash
cd Daluyan_V2/backend

# Check the commit exists in your history
git log --oneline --grep="heading reversal" -- app/core/segmentation.py
```

**Expected:** You should see commit `ccb7904 Restore improved segmentation...`

### Step 2: Verify constants

```bash
python -c "
from app.core.segmentation import SPEED_ARRIVING_KN, ARRIVING_DWELL_S, HEADING_REVERSAL_DEG
print(f'SPEED_ARRIVING_KN = {SPEED_ARRIVING_KN} (expected 3.0)')
print(f'ARRIVING_DWELL_S = {ARRIVING_DWELL_S} (expected 3.0)')
print(f'HEADING_REVERSAL_DEG = {HEADING_REVERSAL_DEG} (expected 90.0)')
"
```

**Expected output:**
```
SPEED_ARRIVING_KN = 3.0 (expected 3.0)
ARRIVING_DWELL_S = 3.0 (expected 3.0)
HEADING_REVERSAL_DEG = 90.0 (expected 90.0)
```

**If values are wrong (1.0, 30.0, or HEADING_REVERSAL_DEG doesn't exist):**
You have the old segmentation. Run `git pull origin main` and verify again.

### Step 3: Run unit tests

```bash
cd Daluyan_V2/backend
python -m pytest tests/test_segmentation.py -v
```

**Expected:** All 6 tests pass.

---

## 4. DuckDB Data Verification

**IMPORTANT:** The DuckDB file (`data/daluyan.duckdb`) and parquet files
(`data/parquet/`) are **git-ignored**. They are NOT synced via git. Each
collaborator has their own copy built by uploading raw CSVs through the
backend pipeline.

### Step 1: Check DuckDB exists

```bash
ls -lh Daluyan_V2/backend/data/daluyan.duckdb
```

**Expected:** File exists, approximately 23 MB.

**If missing:** You need to start the backend and upload raw CSV files
(see [Sync Procedures](#7-sync-procedures)).

### Step 2: Query segment counts

Make sure no other process is using the DuckDB (stop the backend first if
running), then:

```bash
cd Daluyan_V2/backend
python -c "
import duckdb
con = duckdb.connect('data/daluyan.duckdb', read_only=True)
total = con.execute('SELECT COUNT(*) FROM segments').fetchone()[0]
dates = con.execute('SELECT COUNT(DISTINCT CAST(departure_time AS DATE)) FROM segments').fetchone()[0]
date_range = con.execute('SELECT MIN(CAST(departure_time AS DATE)), MAX(CAST(departure_time AS DATE)) FROM segments').fetchone()
files = con.execute('SELECT COUNT(*) FROM files').fetchone()[0]
print(f'Total segments: {total}')
print(f'Unique dates:   {dates}')
print(f'Date range:     {date_range[0]} to {date_range[1]}')
print(f'Uploaded files: {files}')
con.close()
"
```

**Expected (as of April 11, 2026):**
```
Total segments: 990
Unique dates:   102
Date range:     2025-09-30 to 2026-03-31
Uploaded files: 182
```

### Step 3: Check all DuckDB tables

```bash
cd Daluyan_V2/backend
python -c "
import duckdb
con = duckdb.connect('data/daluyan.duckdb', read_only=True)
tables = con.execute('SHOW TABLES').fetchall()
for t in tables:
    count = con.execute(f'SELECT COUNT(*) FROM {t[0]}').fetchone()[0]
    print(f'{t[0]}: {count}')
con.close()
"
```

**Expected tables and approximate row counts:**

| Table | Expected Rows | Notes |
|-------|--------------|-------|
| `segments` | 990 | Trip segments (990 with Mar 23-31 data) |
| `files` | 182 | Uploaded CSV files |
| `weather_hourly` | ~2,400+ | Hourly weather observations |
| `segment_statistics` | 990 | Per-segment computed stats |
| `ridership` | varies | Daily ridership records |
| `segment_ridership` | ~493+ | Per-segment ridership matches |
| `charging_sessions` | varies | Charging session records |
| `charging_telemetry` | varies | BMS charging telemetry |

### Step 4: Spot-check high-change segmentation dates

These dates changed the most after the segmentation fix. If your counts
don't match, your DuckDB may have been built with the old segmentation code.

```bash
cd Daluyan_V2/backend
python -c "
import duckdb
con = duckdb.connect('data/daluyan.duckdb', read_only=True)
checks = [
    ('2025-10-28', 16, 'was 2 before fix'),
    ('2025-11-05', 22, 'was 4 before fix'),
    ('2025-11-11', 25, 'was 5 before fix'),
    ('2025-11-12', 22, 'was 2 before fix'),
]
for date, expected, note in checks:
    count = con.execute(
        'SELECT COUNT(*) FROM segments WHERE CAST(departure_time AS DATE) = ?', [date]
    ).fetchone()[0]
    status = 'OK' if count >= expected else 'MISMATCH'
    print(f'[{status}] {date}: {count} segments (expected >= {expected}, {note})')
con.close()
"
```

**Expected:** All should show `[OK]`. If any show `[MISMATCH]`, your data was
segmented with the old code — see [Sync Procedures](#7-sync-procedures).

---

## 5. Model Artifacts Verification

The ML model artifacts are in `Ferry_digial_shadow/Models/artifacts/` and
**are tracked by git** (unlike the DuckDB). After pulling, they should match.

### Production models (v10.5)

Check these files exist:

```bash
cd Ferry_digial_shadow/Models/artifacts

# Model 1A — Trip-level SOC (5-seed ensemble + quantile models)
ls soc_trip_model.json soc_trip_model_seed{137,256,512,1024}.json soc_trip_model_q{10,90}.json soc_trip_metadata.json

# Model 1B — Realtime SOC (5-seed ensemble)
ls soc_realtime_model.json soc_realtime_model_seed{137,256,512,1024}.json soc_realtime_metadata.json

# Model 2 — Motor anomaly (4 reconstruction models)
ls anomaly_port_motor_power.json anomaly_port_rpm.json anomaly_stbd_motor_power.json anomaly_stbd_rpm.json anomaly_metadata.json

# Model 3a — Charging battery anomaly
ls battery_charging_port_cell_v_spread.json battery_charging_stbd_cell_v_spread.json battery_charging_port_pack_current.json battery_charging_stbd_pack_current.json battery_charging_metadata.json battery_charging_statistics.json battery_charging_thresholds.json

# Model 3b — Operational battery anomaly
ls battery_operational_port_cell_v_spread.json battery_operational_stbd_cell_v_spread.json battery_operational_port_cell_t_spread.json battery_operational_stbd_cell_t_spread.json battery_operational_metadata.json battery_operational_statistics.json battery_operational_thresholds.json

# Shared
ls feature_statistics.json conformal_trip.json conformal_realtime.json thresholds.json
```

**All files should exist and be dated March 26, 2026 (v10.5 retrain).**

### Feature store (git-tracked)

```bash
ls -lh Ferry_digial_shadow/Models/artifacts/feature_store/
```

**Expected:**

| File | Size |
|------|------|
| `trip_features.parquet` | ~109 KB |
| `realtime_features.parquet` | ~3.2 MB |
| `anomaly_features.parquet` | ~4.8 MB |
| `bms_charging_features.parquet` | ~4.1 MB |
| `bms_operational_features.parquet` | ~3.9 MB |

### RPi5 bundle

```bash
ls Ferry_digial_shadow/Models/rpi5_bundle/
```

Should contain `inference/` directory with inference scripts and model files.

---

## 6. Backend Pipeline Verification

### Start the backend

```bash
cd Daluyan_V2/backend
uvicorn app.main:app --reload
```

The server runs on `http://localhost:8000` by default.

### Health check

Open in browser or run:
```bash
python -c "import httpx; print(httpx.get('http://localhost:8000/').json())"
```

### Verify API endpoints

```bash
python -c "
import httpx
api = 'http://localhost:8000'
# Check segment count
resp = httpx.get(f'{api}/api/data/statistics', timeout=30)
segments = resp.json()
print(f'Segments via API: {len(segments)}')
# Check dates
resp = httpx.get(f'{api}/api/data/existing-dates', timeout=10)
dates = resp.json()
print(f'Dates via API: {len(dates)}')
"
```

**Expected:**
```
Segments via API: 990
Dates via API: 102
```

---

## 7. Sync Procedures

### If DuckDB is missing or has fewer segments

Your DuckDB is built locally by uploading raw CSVs through the backend.
The raw CSVs are in `Daluyan_V2/zipped_data/` (git-tracked).

**Option A: Upload through the frontend**
1. Start backend: `cd Daluyan_V2/backend && uvicorn app.main:app --reload`
2. Start frontend: `cd Daluyan_V2/frontend && npm run dev`
3. Open `http://localhost:3000` and upload CSV files via the UI

**Option B: Upload via API**
```bash
cd Daluyan_V2/backend

# Upload a single file
python -c "
import httpx
with open('../zipped_data/20260323_AM.csv', 'rb') as f:
    resp = httpx.post('http://localhost:8000/api/upload',
                      files={'file': ('20260323_AM.csv', f, 'text/csv')},
                      timeout=120)
    print(resp.json())
"
```

**Option C: Re-process all files (if DuckDB exists but segments are wrong)**

This requires the backend to be running:
```bash
cd Daluyan_V2/backend
python reprocess_all.py
```

This re-submits all uploaded files through the segmentation pipeline and
reports before/after segment counts.

### If DuckDB has old segmentation (low segment counts for Oct-Nov 2025)

1. Verify your code has the fix: `git log --oneline --grep="heading reversal"`
2. Start the backend
3. Run `python reprocess_all.py`
4. Re-run `python verify_segmentation.py`

### If model artifacts are missing or outdated

Model artifacts are git-tracked. Just pull:
```bash
git pull origin main
```

If git shows conflicts in `.json` model files, **do not auto-resolve** —
consult with Fred first.

---

## 8. Expected Values Reference

### Summary (as of April 11, 2026)

| Metric | Expected Value |
|--------|---------------|
| Total segments | 990 |
| Unique dates | 102 |
| Date range | 2025-09-30 to 2026-03-31 |
| Uploaded files | 182 |
| Upstream trips | 512 |
| Downstream trips | 449 |
| Unknown direction | 17 |
| Idle segments | 12 |
| Departure stations | 10 unique |
| Charging dates | 74 |
| Ridership dates | 59 |

### Per-Date Segment Counts (complete)

| Date | Segments | | Date | Segments | | Date | Segments |
|------|----------|-|------|----------|-|------|----------|
| 2025-09-30 | 5 | | 2025-12-18 | 11 | | 2026-02-17 | 11 |
| 2025-10-01 | 3 | | 2025-12-19 | 11 | | 2026-02-18 | 11 |
| 2025-10-28 | 16 | | 2025-12-20 | 9 | | 2026-02-19 | 12 |
| 2025-10-29 | 10 | | 2025-12-21 | 1 | | 2026-02-20 | 12 |
| 2025-10-30 | 7 | | 2025-12-22 | 11 | | 2026-02-21 | 1 |
| 2025-11-04 | 6 | | 2025-12-23 | 11 | | 2026-02-23 | 12 |
| 2025-11-05 | 22 | | 2026-01-05 | 11 | | 2026-02-24 | 24 |
| 2025-11-11 | 25 | | 2026-01-06 | 12 | | 2026-02-25 | 11 |
| 2025-11-12 | 22 | | 2026-01-07 | 10 | | 2026-02-26 | 10 |
| 2025-11-17 | 9 | | 2026-01-08 | 11 | | 2026-02-27 | 12 |
| 2025-11-19 | 11 | | 2026-01-12 | 12 | | 2026-02-28 | 11 |
| 2025-11-21 | 11 | | 2026-01-13 | 12 | | 2026-03-01 | 1 |
| 2025-11-24 | 12 | | 2026-01-14 | 9 | | 2026-03-02 | 11 |
| 2025-11-26 | 12 | | 2026-01-15 | 11 | | 2026-03-03 | 1 |
| 2025-11-28 | 11 | | 2026-01-16 | 11 | | 2026-03-04 | 1 |
| 2025-12-01 | 11 | | 2026-01-17 | 11 | | 2026-03-05 | 1 |
| 2025-12-02 | 7 | | 2026-01-19 | 11 | | 2026-03-06 | 24 |
| 2025-12-03 | 12 | | 2026-01-21 | 12 | | 2026-03-08 | 1 |
| 2025-12-04 | 13 | | 2026-01-22 | 10 | | 2026-03-09 | 12 |
| 2025-12-05 | 10 | | 2026-01-23 | 12 | | 2026-03-10 | 11 |
| 2025-12-06 | 9 | | 2026-01-24 | 10 | | 2026-03-11 | 10 |
| 2025-12-08 | 9 | | 2026-01-26 | 11 | | 2026-03-12 | 11 |
| 2025-12-09 | 9 | | 2026-01-27 | 10 | | 2026-03-13 | 11 |
| 2025-12-11 | 9 | | 2026-01-28 | 12 | | 2026-03-14 | 6 |
| 2025-12-12 | 10 | | 2026-01-29 | 10 | | 2026-03-19 | 1 |
| 2025-12-15 | 12 | | 2026-01-30 | 6 | | 2026-03-20 | 10 |
| 2025-12-16 | 11 | | 2026-01-31 | 12 | | 2026-03-21 | 11 |
| 2025-12-17 | 14 | | 2026-02-03 | 1 | | 2026-03-22 | 1 |
| | | | 2026-02-04 | 12 | | 2026-03-23 | 10 |
| | | | 2026-02-05 | 12 | | 2026-03-24 | 10 |
| | | | 2026-02-06 | 12 | | 2026-03-25 | 10 |
| | | | 2026-02-07 | 12 | | 2026-03-26 | 11 |
| | | | 2026-02-08 | 1 | | 2026-03-30 | 2 |
| | | | 2026-02-09 | 11 | | 2026-03-31 | 1 |
| | | | 2026-02-11 | 1 | | | |
| | | | 2026-02-12 | 9 | | | |
| | | | 2026-02-13 | 2 | | | |
| | | | 2026-02-14 | 12 | | | |
| | | | 2026-02-15 | 1 | | | |
| | | | 2026-02-16 | 11 | | | |

### Model Performance (v10.5 production)

| Model | Metric | Value |
|-------|--------|-------|
| 1A (trip SOC) | Fixed Test MAE | 0.687% |
| 1B (realtime SOC) | Fixed Test MAE | 0.325% |
| 2 (motor anomaly) | Detection rate | 96.4% |
| 2 (motor anomaly) | False positive rate | 0.58% |
| 3a (charging battery) | Detection rate | 100% |
| 3a (charging battery) | p99 threshold | 2.751 |
| 3b (operational battery) | Detection rate | 100% |
| 3b (operational battery) | False positive rate | 1.6% |

---

## 9. Known Platform Differences

### ARM64 vs x86_64 (RPi5 vs workstation)

When the segmentation code was deployed to the Raspberry Pi 5 (ARM64), we
observed a **1-segment difference** (860 vs 861) due to floating-point
precision differences at a threshold boundary. This is expected and documented
in `TRAINING_LOG.md`.

This means: if comparing segment counts between machines of different
architectures, a difference of +/- 1 segment is normal.

### Python 3.14 quirks

Python 3.14 works but:
- Some `adb` commands may not be available (not relevant for data pipeline)
- MQTT libraries may have compatibility issues (not relevant for offline use)
- Port 5000 may conflict with other services on some machines

### Windows path issues

All paths in the codebase use forward slashes or `pathlib.Path` for
cross-compatibility. If you encounter path errors:
- Make sure you're running from the correct directory (`Daluyan_V2/backend/`)
- Use forward slashes in any manual commands

---

## 10. Troubleshooting

### "DuckDB is locked" / "Cannot open file"

**Cause:** Another Python process (usually the backend server) has the DuckDB
file open.

**Fix:** Either:
- Stop the backend server before running verification scripts
- Use the API endpoints instead (see [Backend Pipeline Verification](#6-backend-pipeline-verification))
- The verification script queries DuckDB in read-only mode, which usually works
  alongside the backend. If it doesn't, stop the backend first.

### "ModuleNotFoundError: No module named 'app'"

**Cause:** You're not in the `Daluyan_V2/backend/` directory.

**Fix:** `cd Daluyan_V2/backend` before running any scripts.

### Segment count mismatch (lower than expected)

**Possible causes:**

1. **Missing data files:** Not all raw CSVs have been uploaded. Check which
   dates are missing:
   ```bash
   cd Daluyan_V2/backend
   python -c "
   import duckdb
   con = duckdb.connect('data/daluyan.duckdb', read_only=True)
   dates = con.execute('SELECT DISTINCT CAST(departure_time AS DATE) as d FROM segments ORDER BY d').fetchall()
   print(f'Dates in DB: {len(dates)}')
   print('Last 5 dates:', [str(d[0]) for d in dates[-5:]])
   con.close()
   "
   ```

2. **Old segmentation code:** Your DuckDB was built before the segmentation fix.
   Check the spot-check dates (Section 4, Step 4). If Oct 28 shows 2 instead
   of 16, you need to re-process.

3. **Partial upload:** Some files failed during upload. Check the files table:
   ```bash
   python -c "
   import duckdb
   con = duckdb.connect('data/daluyan.duckdb', read_only=True)
   print(con.execute('SELECT COUNT(*) FROM files').fetchone()[0], 'files uploaded')
   con.close()
   "
   ```
   Expected: 182 files. If fewer, upload the missing CSVs.

### Segment count mismatch (higher than expected)

If you have MORE segments than expected, you may have uploaded duplicate files
or test data. Check for unusual dates:

```bash
cd Daluyan_V2/backend
python -c "
import duckdb
con = duckdb.connect('data/daluyan.duckdb', read_only=True)
rows = con.execute('''
    SELECT CAST(departure_time AS DATE) as d, COUNT(*) as n
    FROM segments
    GROUP BY d
    ORDER BY d
''').fetchall()
for d, n in rows:
    print(f'{d}: {n}')
con.close()
"
```

Compare the output against the per-date table in [Section 8](#8-expected-values-reference).

### Backend won't start

1. Check Python version: `python --version` (need >= 3.11)
2. Check dependencies: `pip install -e ".[dev]"`
3. Check port availability: `netstat -an | grep 8000`
4. Try a different port: `uvicorn app.main:app --reload --port 8001`

### Git merge conflicts in model files (.json)

Model artifact `.json` files are large serialized XGBoost models. **Do not
attempt to manually resolve merge conflicts** in these files. Instead:

1. Keep the version from `main` (the latest retrained models)
2. Contact Fred before overwriting model files
3. If you need to retrain: `cd Ferry_digial_shadow/Models && python -m train.retrain --model all`

---

## Appendix: File Inventory

### Git-tracked (synced via `git pull`)

- `Daluyan_V2/backend/app/` — Backend source code (segmentation, pipeline, API)
- `Daluyan_V2/backend/tests/` — Unit tests
- `Daluyan_V2/backend/verify_segmentation.py` — Verification script
- `Daluyan_V2/frontend/` — Next.js dashboard
- `Daluyan_V2/zipped_data/` — Raw telemetry CSVs (upload these to build DuckDB)
- `Ferry_digial_shadow/Models/artifacts/` — Trained model files (v10.5)
- `Ferry_digial_shadow/Models/rpi5_bundle/` — RPi5 deployment package
- `Ferry_digial_shadow/Models/TRAINING_LOG.md` — Full training history
- `Ferry_digial_shadow/Models/RETRAIN_LOG.md` — Retrain run log

### Git-ignored (local only, must be rebuilt)

- `Daluyan_V2/backend/data/daluyan.duckdb` — Main database (rebuild by uploading CSVs)
- `Daluyan_V2/backend/data/parquet/` — Trip parquet files (generated by pipeline)
- `Daluyan_V2/backend/data/raw/` — Processed raw data
- `*.duckdb.wal` — DuckDB write-ahead log (transient)
