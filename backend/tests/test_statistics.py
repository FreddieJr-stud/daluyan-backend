"""Tests for the statistics computation engine."""

from pathlib import Path

from app.core.ingestion import ingest_csv
from app.core.segmentation import segment_trips
from app.core.statistics import (
    compute_segment_stats,
    compute_all_stats,
    compute_daily_summary,
    export_stats_excel,
    export_stats_csv,
)

REAL_PM = Path(__file__).resolve().parent.parent.parent / "Recent Raw files" / "20260209_PM.csv"


def test_compute_stats_real_data():
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)
    stats = compute_all_stats(output.df, segments)

    assert len(stats) == len(segments)

    for s in stats:
        assert s.segment_id != ""
        assert s.distance_km >= 0
        assert s.duration_seconds > 0
        assert s.first_soc >= s.last_soc or s.soc_energy_kwh <= 0  # SOC should decrease or energy is negative


def test_downstream_vs_upstream_economy():
    """Upstream should use more energy per km than downstream (fighting current)."""
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)
    stats = compute_all_stats(output.df, segments)

    ds = [s for s in stats if s.direction == "downstream" and s.energy_economy_kwh_per_km]
    us = [s for s in stats if s.direction == "upstream" and s.energy_economy_kwh_per_km]

    if ds and us:
        avg_ds = sum(s.energy_economy_kwh_per_km for s in ds) / len(ds)
        avg_us = sum(s.energy_economy_kwh_per_km for s in us) / len(us)
        # Upstream should be more energy-intensive
        assert avg_us > avg_ds


def test_daily_summary():
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)
    stats = compute_all_stats(output.df, segments)
    summary = compute_daily_summary(stats, "2026-02-09")

    assert summary.total_trips == len(stats)
    assert summary.total_distance_km > 0
    assert summary.total_motor_energy_kwh > 0
    assert summary.downstream_trips > 0
    assert summary.upstream_trips > 0


def test_export_excel():
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)
    stats = compute_all_stats(output.df, segments)

    buf = export_stats_excel(stats, "2026-02-09")
    assert len(buf.getvalue()) > 0


def test_export_csv():
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)
    stats = compute_all_stats(output.df, segments)

    csv_str = export_stats_csv(stats)
    assert "segment_id" in csv_str
    assert "trip_001" in csv_str
