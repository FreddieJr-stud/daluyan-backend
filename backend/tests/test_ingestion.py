"""Tests for the CSV ingestion pipeline."""

from pathlib import Path

from app.core.ingestion import ingest_csv, parse_vessel_json, combine_am_pm
from app.core.storage import save_to_parquet, load_parquet

FIXTURE = Path(__file__).parent / "fixtures" / "sample_100.csv"
REAL_PM = Path(__file__).resolve().parent.parent.parent / "Recent Raw files" / "20260209_PM.csv"
REAL_AM = Path(__file__).resolve().parent.parent.parent / "Recent Raw files" / "20260209_AM.csv"


def test_parse_vessel_json_valid():
    raw = '{"currentPositionLatitude":14.568,"currentPositionLongitude":121.048,"speedOverGround":5.2,"currentHeading":270,"batteryStateOfChargePercent":85,"hvBatteryCapacity":140,"motorPowerCombined":30,"portMotorPower":15,"stbdMotorPower":15,"trip":2.5,"currentBatteryPower":150,"vesselState":"On Operational","sogValid":1,"portBatteryStateOfChargePercent":85,"portRpmShaft":500,"stbdRpmShaft":500,"portThrottleGearState":"Forward","stbdThrottleGearState":"Forward","headingDestination":278,"distanceDestination":7200}'
    result = parse_vessel_json(raw)
    assert result is not None
    assert result["latitude"] == 14.568
    assert result["longitude"] == 121.048
    assert result["speed_over_ground"] == 5.2
    assert result["heading"] == 270
    assert result["motor_power_combined"] == 30


def test_parse_vessel_json_invalid():
    assert parse_vessel_json("not json") is None
    assert parse_vessel_json("") is None
    assert parse_vessel_json(None) is None


def test_ingest_fixture():
    output = ingest_csv(FIXTURE)
    r = output.result
    assert r.status == "success"
    assert r.row_count == 80
    assert r.quality_report is not None
    assert r.quality_report.total_rows == 100
    assert r.quality_report.vessel_rows == 80
    assert output.df is not None
    assert output.df.shape[0] == 80
    assert "timestamp" in output.df.columns
    assert "latitude" in output.df.columns
    assert "speed_over_ground" in output.df.columns


def test_ingest_fixture_gps_valid():
    output = ingest_csv(FIXTURE)
    df = output.df
    # All lat/lon should be within Manila bounds
    assert df["latitude"].min() >= 14.4
    assert df["latitude"].max() <= 14.7
    assert df["longitude"].min() >= 120.9
    assert df["longitude"].max() <= 121.2


def test_ingest_fixture_soc_clamped():
    output = ingest_csv(FIXTURE)
    df = output.df
    # SOC should be clamped to 0-100
    assert df["soc_percent"].min() >= 0.0
    assert df["soc_percent"].max() <= 100.0


def test_parquet_roundtrip():
    output = ingest_csv(FIXTURE)
    pq_path = save_to_parquet(output.df, "test_fixture.parquet")
    assert pq_path.exists()
    loaded = load_parquet(pq_path)
    assert loaded.shape == output.df.shape
    # Cleanup
    pq_path.unlink()


def test_ingest_real_pm():
    """Test with the real 411K-row PM file (if available)."""
    if not REAL_PM.exists():
        return  # Skip if real data not available

    output = ingest_csv(REAL_PM)
    r = output.result
    q = r.quality_report

    assert r.status == "success"
    assert q.total_rows > 400000
    assert q.vessel_rows > 15000
    assert q.valid_rows > 15000
    assert q.processing_time_seconds < 30  # Performance target
    assert output.df is not None


def test_combine_am_pm():
    """Test combining AM + PM files (if available)."""
    if not REAL_AM.exists() or not REAL_PM.exists():
        return

    output = combine_am_pm(REAL_AM, REAL_PM)
    r = output.result
    assert r.status == "success"
    assert output.df is not None
    # Combined should have more rows than either individual
    pm_output = ingest_csv(REAL_PM)
    assert output.df.shape[0] >= pm_output.df.shape[0]
