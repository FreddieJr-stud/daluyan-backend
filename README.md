# M/B Dalaray — Real-Time Ferry Digital Shadow

Production data pipeline + REST API + dashboard for the **M/B Dalaray** electric ferry on the Pasig River. Part of the M/B Dalaray Digital Shadow thesis project (UP Diliman, EEEI Power Electronics Laboratory).

![M/B Dalaray](dalaray_pic.png)

## What it does

Ingests **1 Hz multi-channel telemetry** (speed, motor power, RPM, SOC, GPS, BMS) from the ferry, segments it into trips with a heading-reversal state machine, computes per-segment statistics, and serves it via async FastAPI to the operator dashboard and ML inference layer.

**Real production data:** 760 trip segments across 105 operating days, 245 BMS CSV files. Deployed behind **nginx + systemd** on the vessel's onboard computer.

## Stack

- **Backend:** Python 3.12, FastAPI (async, asyncpg, lifespan), Polars, DuckDB (persistent), Parquet
- **Frontend:** Next.js 15, TypeScript (strict), shadcn/ui, Tailwind, react-leaflet, Recharts
- **Deployment:** Docker, systemd, nginx
- **Tests:** pytest (63 passing, 3 skipped)

## Architecture

```mermaid
flowchart LR
    CSV["Raw CSV<br/>300–500 MB<br/>double-escaped JSON"] --> Parser["Polars parser<br/>unwraps response_raw"]
    Parser --> Seg["Trip segmentation<br/>state machine<br/>(3kn / 3s / ≥90° reversal)"]
    Seg --> DuckDB[("DuckDB store<br/>files · segments ·<br/>segment_statistics")]
    DuckDB --> Cache["FastAPI lifespan<br/>cache rehydration<br/>on boot"]
    Cache --> API["REST API"]
    API --> Dashboard["Next.js dashboard"]
    Seg -.->|189 quarantined| Gate["19-check<br/>verification gate"]
    Gate -.->|must pass| DuckDB
```

## Domain constants

| Constant | Value | Note |
|---|---|---|
| HV battery capacity | **160 kWh** | |
| Trip distance unit | nautical miles | multiply by 1.852 for km |
| Time zone | UTC+8 | Philippine Standard Time |
| `portBatteryStateOfChargePercent` | `127` | sensor-error sentinel — filtered |
| `sogValid` | `0` | discard GPS row |
| Arrival speed | `3.0 kn` | trip-end heuristic |
| Heading reversal threshold | `90°` | trip-end heuristic |

## Quick start

```bash
# Backend
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -e .
cp ../deploy/.env.example .env    # then edit
uvicorn app.main:app --reload

# Frontend
cd ../frontend
npm install
npm run dev
```

API: `http://localhost:8000/docs` · Frontend: `http://localhost:3000`

## Verification gate

`backend/verify_segmentation.py` runs a **19-check release gate** against the DuckDB store. Required to pass before any production deployment.

## Investigation log

[`backend/INVESTIGATION.md`](backend/INVESTIGATION.md) — detailed analysis log: parsing edge cases, segmentation tuning, sensor anomalies, per-trip diagnostics. Recommended reading for the design choices behind the segmentation thresholds.

## Data

Raw operational telemetry is **not included** in this repository (privacy + partner agreement with PEL). For research access contact the UP Diliman Power Electronics Laboratory.

## Related repos (publishing)

- **Daluyan Operator Dashboard** — multi-platform Flutter UI (Windows / Linux / iOS) + async Python Socket.IO server pushing 11 event types.
- **Ferry Digital Shadow** — 5 production XGBoost models (Trip SOC 0.687 % MAE, Realtime SOC 0.325 % MAE, Motor anomaly 96.4 % / 0.58 % FPR, Battery anomaly 100 % detection) + Raspberry Pi 5 ARM64 edge bundle.

## Status

Active thesis project (UP Diliman, EEEI). Manuscript and supporting code to be published with IEEE conference paper (examiner submission May 2026).

## Authors

Freddie Jr. R. Pagtulingan & S. N. B. Morales · Adviser: Lew Andrew R. Tria
Power Electronics Laboratory, EEEI, UP Diliman
