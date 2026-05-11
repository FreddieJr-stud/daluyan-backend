"""Tests for the charging data pipeline.

Unit tests use in-memory DuckDB so they never touch the production database.
Integration tests use real off-data CSVs and are skipped if the off_data/ directory is absent.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

import duckdb
import pytest

from app.core.charging import (
    _extract_bms,
    _extract_charger,
    _extract_vessel,
    _parse_json,
    ensure_charging_tables,
    get_charging_dates,
    ingest_charging_csv,
)

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

_BACKEND = Path(__file__).resolve().parent.parent
_OFF_DATA_DIR = _BACKEND.parent / "off_data"
_FIRST_CSV = next(iter(sorted(_OFF_DATA_DIR.glob("*.csv"))), None) if _OFF_DATA_DIR.is_dir() else None

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _mem_db() -> duckdb.DuckDBPyConnection:
    """Create an isolated in-memory DuckDB with charging tables."""
    db = duckdb.connect(":memory:")
    ensure_charging_tables(db)
    return db


def _write_test_csv(tmp_path: Path) -> Path:
    """Write a minimal synthetic off-data CSV for testing.

    Contains rows for vessel, OneAries_IP_3, OneAries_IP_4, and BCL25 charger
    devices across 3 timestamps (minutes).
    """
    header = "timestamp,request_input,response_raw\n"

    vessel_data = {
        "batteryStateOfChargePercent": 45.0,
        "portAcChargerPower": 50.0,
        "stbdAcChargerPower": 50.0,
    }
    vessel_data_2 = {
        "batteryStateOfChargePercent": 50.0,
        "portAcChargerPower": 55.0,
        "stbdAcChargerPower": 55.0,
    }
    vessel_data_3 = {
        "batteryStateOfChargePercent": 55.0,
        "portAcChargerPower": 40.0,
        "stbdAcChargerPower": 40.0,
    }

    bms_port = {
        "gMaxCellTemperature": 32.5,
        "gPackVoltage": 700.0,
        "gCurrent": 80.0,
        "gStateOfHealth": 98.5,
        "gStateOfCharge": 44.0,
    }
    bms_port_2 = {**bms_port, "gMaxCellTemperature": 33.0, "gStateOfCharge": 49.0}
    bms_port_3 = {**bms_port, "gMaxCellTemperature": 33.5, "gStateOfCharge": 54.0}

    bms_stbd = {
        "gMaxCellTemperature": 31.0,
        "gPackVoltage": 698.0,
        "gCurrent": 78.0,
        "gStateOfHealth": 97.0,
        "gStateOfCharge": 46.0,
    }
    bms_stbd_2 = {**bms_stbd, "gMaxCellTemperature": 31.5, "gStateOfCharge": 51.0}
    bms_stbd_3 = {**bms_stbd, "gMaxCellTemperature": 32.0, "gStateOfCharge": 56.0}

    charger_port = {"gActDcPower": 55.0, "gState": "Charging"}
    charger_stbd = {"gActDcPower": 52.0, "gState": "Charging"}

    def _escape(d: dict) -> str:
        """Double-escape JSON like the real CSV format."""
        raw = json.dumps(d)
        escaped = raw.replace('"', '""')
        return f'"{escaped}"'

    rows = []
    for i, (v, bp, bs) in enumerate([
        (vessel_data, bms_port, bms_stbd),
        (vessel_data_2, bms_port_2, bms_stbd_2),
        (vessel_data_3, bms_port_3, bms_stbd_3),
    ]):
        ts = f"2025/12/16 22:{i:02d}:00.000"
        rows.append(f"{ts},vessel,{_escape(v)}")
        rows.append(f"{ts},device/OneAries_IP_3_ID_49,{_escape(bp)}")
        rows.append(f"{ts},device/OneAries_IP_4_ID_49,{_escape(bs)}")
        rows.append(f"{ts},device/BCL25_700_8_CH_IP_3_ID_33,{_escape(charger_port)}")
        rows.append(f"{ts},device/BCL25_700_8_CH_IP_4_ID_33,{_escape(charger_stbd)}")

    csv_path = tmp_path / "20251216_PM_off.csv"
    csv_path.write_text(header + "\n".join(rows) + "\n", encoding="utf-8")
    return csv_path


# ---------------------------------------------------------------------------
# Unit tests — ensure_charging_tables
# ---------------------------------------------------------------------------


class TestEnsureChargingTables:
    def test_tables_created(self):
        db = _mem_db()
        tables = [r[0] for r in db.execute("SHOW TABLES").fetchall()]
        assert "charging_sessions" in tables
        assert "charging_telemetry" in tables

    def test_idempotent(self):
        db = _mem_db()
        # Calling again should not raise
        ensure_charging_tables(db)
        tables = [r[0] for r in db.execute("SHOW TABLES").fetchall()]
        assert "charging_sessions" in tables


# ---------------------------------------------------------------------------
# Unit tests — _parse_json
# ---------------------------------------------------------------------------


class TestParseJson:
    def test_valid_json(self):
        result = _parse_json('{"key": "value"}')
        assert result == {"key": "value"}

    def test_double_escaped_json(self):
        raw = '"{""key"": ""value""}"'
        result = _parse_json(raw)
        assert result == {"key": "value"}

    def test_invalid_json(self):
        assert _parse_json("not json at all") is None

    def test_empty_string(self):
        assert _parse_json("") is None


# ---------------------------------------------------------------------------
# Unit tests — _extract_vessel
# ---------------------------------------------------------------------------


class TestExtractVessel:
    def test_soc_extraction(self):
        data = {"batteryStateOfChargePercent": 75.0, "portAcChargerPower": 10, "stbdAcChargerPower": 20}
        result = _extract_vessel(data)
        assert result["soc_percent"] == 75.0
        assert result["charger_power_kw"] == 30

    def test_soc_clamping_127(self):
        """SOC value of 127 (sensor error) should be clamped to 100."""
        data = {"batteryStateOfChargePercent": 127, "portAcChargerPower": 0, "stbdAcChargerPower": 0}
        result = _extract_vessel(data)
        assert result["soc_percent"] == 100

    def test_charger_state_charging(self):
        data = {"batteryStateOfChargePercent": 50, "portAcChargerPower": 50, "stbdAcChargerPower": 50}
        result = _extract_vessel(data)
        assert result["charger_state"] == "charging"

    def test_charger_state_idle(self):
        data = {"batteryStateOfChargePercent": 50, "portAcChargerPower": 0, "stbdAcChargerPower": 0}
        result = _extract_vessel(data)
        assert result["charger_state"] == "idle"


# ---------------------------------------------------------------------------
# Unit tests — _extract_bms
# ---------------------------------------------------------------------------


class TestExtractBms:
    def test_temperature(self):
        data = {"gMaxCellTemperature": 35.0, "gPackVoltage": 700, "gCurrent": 80, "gStateOfHealth": 99}
        result = _extract_bms(data, "port")
        assert result["port_temp_c"] == 35.0

    def test_voltage_current(self):
        data = {"gMaxCellTemperature": 30, "gPackVoltage": 710.5, "gCurrent": 85.2, "gStateOfHealth": 98}
        result = _extract_bms(data, "stbd")
        assert result["stbd_voltage"] == 710.5
        assert result["stbd_current"] == 85.2

    def test_soh(self):
        data = {"gMaxCellTemperature": 30, "gPackVoltage": 700, "gCurrent": 80, "gStateOfHealth": 96.5}
        result = _extract_bms(data, "port")
        assert result["port_soh"] == 96.5


# ---------------------------------------------------------------------------
# Unit tests — _extract_charger
# ---------------------------------------------------------------------------


class TestExtractCharger:
    def test_dc_power(self):
        data = {"gActDcPower": 55.0, "gState": "Charging"}
        result = _extract_charger(data)
        assert result["charger_dc_power"] == 55.0

    def test_gstate(self):
        data = {"gActDcPower": 0, "gState": "InitReset"}
        result = _extract_charger(data)
        assert result["charger_gstate"] == "InitReset"


# ---------------------------------------------------------------------------
# Unit tests — ingest_charging_csv
# ---------------------------------------------------------------------------


class TestIngestChargingCsv:
    def test_ingest_synthetic(self, tmp_path):
        """Ingest synthetic CSV and verify session is created with correct date."""
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()
        result = ingest_charging_csv(csv_path, db)

        assert result["error"] is None
        assert result["date"] == "2025-12-16"

    def test_telemetry_rows_inserted(self, tmp_path):
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()
        ingest_charging_csv(csv_path, db)

        count = db.execute("SELECT COUNT(*) FROM charging_telemetry").fetchone()[0]
        assert count > 0

    def test_soc_increases(self, tmp_path):
        """SOC should increase during charging (start < end)."""
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()
        ingest_charging_csv(csv_path, db)

        row = db.execute("SELECT soc_start, soc_end FROM charging_sessions").fetchone()
        assert row is not None
        soc_start, soc_end = row
        assert soc_start < soc_end

    def test_energy_added_positive(self, tmp_path):
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()
        ingest_charging_csv(csv_path, db)

        energy = db.execute("SELECT energy_added_kwh FROM charging_sessions").fetchone()[0]
        assert energy > 0

    def test_idempotent(self, tmp_path):
        """Re-ingesting the same file should not create duplicate rows."""
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()

        ingest_charging_csv(csv_path, db)
        count1 = db.execute("SELECT COUNT(*) FROM charging_telemetry").fetchone()[0]

        ingest_charging_csv(csv_path, db)
        count2 = db.execute("SELECT COUNT(*) FROM charging_telemetry").fetchone()[0]

        assert count1 == count2


# ---------------------------------------------------------------------------
# Unit tests — get_charging_dates
# ---------------------------------------------------------------------------


class TestGetChargingDates:
    def test_returns_correct_dates(self, tmp_path):
        csv_path = _write_test_csv(tmp_path)
        db = _mem_db()
        ingest_charging_csv(csv_path, db)

        dates = get_charging_dates(db)
        assert "2025-12-16" in dates

    def test_empty_db(self):
        db = _mem_db()
        dates = get_charging_dates(db)
        assert dates == []


# ---------------------------------------------------------------------------
# Integration tests (skip if off_data/ absent)
# ---------------------------------------------------------------------------


@pytest.mark.skipif(_FIRST_CSV is None, reason="No off_data CSV files found")
class TestIntegration:
    """Tests that run against a real off-data CSV file."""

    def test_telemetry_rows_positive(self):
        db = _mem_db()
        result = ingest_charging_csv(_FIRST_CSV, db)
        assert result["telemetry_rows"] > 0

    def test_session_soc_in_range(self):
        db = _mem_db()
        ingest_charging_csv(_FIRST_CSV, db)

        row = db.execute("SELECT soc_start, soc_end FROM charging_sessions").fetchone()
        assert row is not None
        soc_start, soc_end = row
        assert 0 <= soc_start <= 100
        assert 0 <= soc_end <= 100

    def test_energy_added_positive(self):
        db = _mem_db()
        ingest_charging_csv(_FIRST_CSV, db)

        energy = db.execute("SELECT energy_added_kwh FROM charging_sessions").fetchone()[0]
        assert energy > 0
