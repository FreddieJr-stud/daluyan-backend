"""Tests for ridership Phase 1 (ingestion) and Phase 2 (segment enrichment).

Unit tests use in-memory DuckDB so they never touch the production database.
Integration tests use the real Excel file and are skipped if it is absent.
"""

from __future__ import annotations

from datetime import date, datetime, time
from pathlib import Path

import duckdb
import polars as pl
import pytest

from app.core.ridership import (
    MAX_PASSENGER_CAPACITY,
    _time_diff_seconds,
    compute_pob,
    enrich_segments_with_ridership,
    ensure_ridership_tables,
    ingest_ridership,
    parse_ridership_excel,
)

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

_BACKEND = Path(__file__).resolve().parent.parent
_RIDERSHIP_XLSX = next(
    (_BACKEND / "RidershipData").glob("*.xlsx")
    if (_BACKEND / "RidershipData").is_dir()
    else iter([]),
    None,
) or next(
    (_BACKEND.parent / "RidershipData").glob("*.xlsx")
    if (_BACKEND.parent / "RidershipData").is_dir()
    else iter([]),
    None,
)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _mem_db() -> duckdb.DuckDBPyConnection:
    """Create an isolated in-memory DuckDB with ridership tables."""
    db = duckdb.connect(":memory:")
    ensure_ridership_tables(db)
    return db


def _make_events(*args: tuple) -> pl.DataFrame:
    """Build a ridership DataFrame from (date, trip_time, station, load, unload) tuples."""
    records = [
        {
            "date": a[0],
            "trip_time": a[1],
            "station": a[2],
            "latitude": None,
            "longitude": None,
            "loading": a[3],
            "unloading": a[4],
        }
        for a in args
    ]
    return pl.DataFrame(records)


# ---------------------------------------------------------------------------
# Unit tests — compute_pob
# ---------------------------------------------------------------------------


class TestComputePob:
    def test_simple_downstream_trip(self):
        """10 board at A, 10 alight at B → POB is 10 during the leg."""
        df = _make_events(
            (date(2025, 11, 17), time(7, 0), "Guadalupe", 10, 0),
            (date(2025, 11, 17), time(7, 15), "Hulo", 0, 10),
        )
        result = compute_pob(df)
        pobs = result.get_column("passengers_on_board").to_list()
        assert pobs[0] == 10  # after Guadalupe: 10 on board
        assert pobs[1] == 0   # after Hulo: everyone alighted

    def test_progressive_loading(self):
        """Passengers accumulate across stations."""
        df = _make_events(
            (date(2025, 11, 17), time(7, 0), "Guadalupe", 5, 0),
            (date(2025, 11, 17), time(7, 15), "Hulo", 3, 0),
            (date(2025, 11, 17), time(7, 30), "Lambingan", 0, 8),
        )
        result = compute_pob(df)
        pobs = result.get_column("passengers_on_board").to_list()
        assert pobs[0] == 5
        assert pobs[1] == 8
        assert pobs[2] == 0

    def test_pob_clamp_upper(self):
        """POB must not exceed MAX_PASSENGER_CAPACITY."""
        df = _make_events(
            (date(2025, 11, 17), time(7, 0), "Guadalupe", 50, 0),  # over capacity
        )
        result = compute_pob(df)
        assert result["passengers_on_board"][0] == MAX_PASSENGER_CAPACITY

    def test_pob_clamp_lower(self):
        """POB must not go below 0 (data entry errors are absorbed)."""
        df = _make_events(
            (date(2025, 11, 17), time(7, 0), "Guadalupe", 0, 5),  # 5 alight from empty ferry
        )
        result = compute_pob(df)
        assert result["passengers_on_board"][0] == 0

    def test_per_day_reset(self):
        """Each calendar day starts from POB = 0."""
        df = _make_events(
            # Day 1: 10 board, never alight
            (date(2025, 11, 17), time(7, 0), "Guadalupe", 10, 0),
            # Day 2: should start fresh at 0
            (date(2025, 11, 19), time(7, 0), "Guadalupe", 3, 0),
        )
        result = compute_pob(df).sort(["date", "trip_time"])
        pobs = result.get_column("passengers_on_board").to_list()
        assert pobs[0] == 10  # Day 1
        assert pobs[1] == 3   # Day 2 (not 13)

    def test_empty_dataframe(self):
        """compute_pob on an empty DataFrame returns an empty DataFrame."""
        df = pl.DataFrame(
            schema={
                "date": pl.Date,
                "trip_time": pl.Time,
                "station": pl.Utf8,
                "latitude": pl.Float64,
                "longitude": pl.Float64,
                "loading": pl.Int32,
                "unloading": pl.Int32,
            }
        )
        result = compute_pob(df)
        assert len(result) == 0


# ---------------------------------------------------------------------------
# Unit tests — ingest_ridership (idempotency)
# ---------------------------------------------------------------------------


class TestIngestRidership:
    def test_basic_insert(self):
        db = _mem_db()
        df = compute_pob(
            _make_events(
                (date(2025, 11, 17), time(7, 0), "Guadalupe", 10, 0),
                (date(2025, 11, 17), time(7, 15), "Hulo", 0, 10),
            )
        )
        n = ingest_ridership(db, df)
        assert n == 2

        count = db.execute("SELECT COUNT(*) FROM ridership").fetchone()[0]
        assert count == 2

    def test_idempotent(self):
        """Inserting the same data twice must not create duplicates."""
        db = _mem_db()
        df = compute_pob(
            _make_events(
                (date(2025, 11, 17), time(7, 0), "Guadalupe", 10, 0),
            )
        )
        ingest_ridership(db, df)
        ingest_ridership(db, df)  # second time — should REPLACE, not ADD

        count = db.execute("SELECT COUNT(*) FROM ridership").fetchone()[0]
        assert count == 1

    def test_pob_stored(self):
        db = _mem_db()
        df = compute_pob(
            _make_events(
                (date(2025, 11, 17), time(7, 0), "Guadalupe", 15, 0),
            )
        )
        ingest_ridership(db, df)
        pob = db.execute("SELECT passengers_on_board FROM ridership").fetchone()[0]
        assert pob == 15

    def test_empty_dataframe(self):
        db = _mem_db()
        df = pl.DataFrame(
            schema={
                "date": pl.Date,
                "trip_time": pl.Time,
                "station": pl.Utf8,
                "latitude": pl.Float64,
                "longitude": pl.Float64,
                "loading": pl.Int32,
                "unloading": pl.Int32,
                "passengers_on_board": pl.Int32,
            }
        )
        n = ingest_ridership(db, df)
        assert n == 0


# ---------------------------------------------------------------------------
# Unit tests — enrich_segments_with_ridership
# ---------------------------------------------------------------------------


class TestEnrichSegments:
    def _db_with_segment_and_ridership(
        self,
        dep_time: datetime,
        arr_time: datetime,
        dep_stn: str,
        arr_stn: str,
        ridership_events: list[tuple],
    ) -> duckdb.DuckDBPyConnection:
        db = _mem_db()

        # Add minimal segments table
        db.execute("""
            CREATE TABLE IF NOT EXISTS segments (
                segment_id VARCHAR PRIMARY KEY,
                filename VARCHAR,
                departure_station VARCHAR,
                arrival_station VARCHAR,
                direction VARCHAR,
                departure_time TIMESTAMP,
                arrival_time TIMESTAMP,
                row_start INTEGER,
                row_end INTEGER,
                parquet_path VARCHAR
            )
        """)
        db.execute(
            """INSERT INTO segments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ["2025-11-17_trip_001", "test.csv", dep_stn, arr_stn,
             "downstream", dep_time, arr_time, 0, 100, "test.parquet"],
        )

        # Ingest ridership
        df = compute_pob(_make_events(*ridership_events))
        ingest_ridership(db, df)

        return db

    def test_basic_enrichment(self):
        db = self._db_with_segment_and_ridership(
            dep_time=datetime(2025, 11, 17, 7, 5),
            arr_time=datetime(2025, 11, 17, 7, 16),
            dep_stn="Guadalupe",
            arr_stn="Hulo",
            ridership_events=[
                (date(2025, 11, 17), time(7, 5), "Guadalupe", 10, 0),
                (date(2025, 11, 17), time(7, 16), "Hulo", 0, 4),
            ],
        )
        n = enrich_segments_with_ridership(db)
        assert n == 1

        row = db.execute(
            "SELECT passengers_on_board, passengers_boarded, passengers_alighted, passenger_load_ratio "
            "FROM segment_ridership WHERE segment_id = '2025-11-17_trip_001'"
        ).fetchone()
        assert row is not None
        pob, boarded, alighted, ratio = row
        assert pob == 10
        assert boarded == 10
        assert alighted == 4
        assert abs(ratio - 10 / MAX_PASSENGER_CAPACITY) < 1e-9

    def test_no_ridership_data(self):
        """Enrichment with no ridership data returns 0 and doesn't crash."""
        db = _mem_db()
        db.execute("""
            CREATE TABLE IF NOT EXISTS segments (
                segment_id VARCHAR PRIMARY KEY, filename VARCHAR,
                departure_station VARCHAR, arrival_station VARCHAR,
                direction VARCHAR, departure_time TIMESTAMP,
                arrival_time TIMESTAMP, row_start INTEGER,
                row_end INTEGER, parquet_path VARCHAR
            )
        """)
        db.execute(
            "INSERT INTO segments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["2025-11-17_trip_001", "test.csv", "Guadalupe", "Hulo",
             "downstream", datetime(2025, 11, 17, 7, 5),
             datetime(2025, 11, 17, 7, 16), 0, 100, "test.parquet"],
        )
        n = enrich_segments_with_ridership(db)
        assert n == 0

    def test_enrichment_idempotent(self):
        """Running enrichment twice must not duplicate rows."""
        db = self._db_with_segment_and_ridership(
            dep_time=datetime(2025, 11, 17, 7, 5),
            arr_time=datetime(2025, 11, 17, 7, 16),
            dep_stn="Guadalupe",
            arr_stn="Hulo",
            ridership_events=[
                (date(2025, 11, 17), time(7, 5), "Guadalupe", 10, 0),
                (date(2025, 11, 17), time(7, 16), "Hulo", 0, 4),
            ],
        )
        enrich_segments_with_ridership(db)
        enrich_segments_with_ridership(db)  # second run

        count = db.execute("SELECT COUNT(*) FROM segment_ridership").fetchone()[0]
        assert count == 1

    def test_no_match_outside_window(self):
        """A ridership event >90 min away must not be matched."""
        db = self._db_with_segment_and_ridership(
            dep_time=datetime(2025, 11, 17, 7, 5),
            arr_time=datetime(2025, 11, 17, 7, 16),
            dep_stn="Guadalupe",
            arr_stn="Hulo",
            ridership_events=[
                # 3 hours before the segment — too far away
                (date(2025, 11, 17), time(4, 0), "Guadalupe", 10, 0),
                (date(2025, 11, 17), time(4, 15), "Hulo", 0, 10),
            ],
        )
        n = enrich_segments_with_ridership(db)
        assert n == 0


# ---------------------------------------------------------------------------
# Helper unit tests
# ---------------------------------------------------------------------------


class TestHelpers:
    def test_time_diff_same(self):
        assert _time_diff_seconds(time(7, 5), time(7, 5)) == 0.0

    def test_time_diff_one_minute(self):
        assert _time_diff_seconds(time(7, 5), time(7, 6)) == 60.0

    def test_time_diff_commutative(self):
        a, b = time(7, 0), time(8, 30)
        assert _time_diff_seconds(a, b) == _time_diff_seconds(b, a)


# ---------------------------------------------------------------------------
# Integration tests (skip if Excel file is absent)
# ---------------------------------------------------------------------------


@pytest.mark.skipif(_RIDERSHIP_XLSX is None, reason="No ridership Excel file found")
class TestIntegration:
    """These tests hit the real Excel file and an in-memory DuckDB."""

    def test_parse_returns_dataframe(self):
        df = parse_ridership_excel(_RIDERSHIP_XLSX)
        assert len(df) > 0
        assert "date" in df.columns
        assert "trip_time" in df.columns
        assert "station" in df.columns
        assert "loading" in df.columns
        assert "unloading" in df.columns

    def test_pob_within_bounds(self):
        df = compute_pob(parse_ridership_excel(_RIDERSHIP_XLSX))
        pobs = df.get_column("passengers_on_board").to_list()
        assert all(0 <= p <= MAX_PASSENGER_CAPACITY for p in pobs), \
            f"POB out of bounds: {[p for p in pobs if not (0 <= p <= MAX_PASSENGER_CAPACITY)]}"

    def test_ingest_and_re_ingest(self):
        db = _mem_db()
        df = compute_pob(parse_ridership_excel(_RIDERSHIP_XLSX))

        n1 = ingest_ridership(db, df)
        assert n1 == len(df)

        n2 = ingest_ridership(db, df)  # re-import same data
        assert n2 == n1

        # Row count must still equal original
        count = db.execute("SELECT COUNT(*) FROM ridership").fetchone()[0]
        assert count == len(df)

    def test_dates_span_nov25_to_jan26(self):
        """After year-correction, Nov/Dec should be 2025 and Jan should be 2026."""
        df = parse_ridership_excel(_RIDERSHIP_XLSX)
        years = set(df.get_column("date").dt.year().unique().to_list())
        assert years.issubset({2025, 2026}), f"Unexpected years: {years}"
        assert 2025 in years

        # No Nov/Dec dates should remain as 2026 (they were a data-entry error)
        nov_dec_2026 = df.filter(
            (pl.col("date").dt.year() == 2026) & (pl.col("date").dt.month() >= 11)
        )
        assert len(nov_dec_2026) == 0, (
            f"Found {len(nov_dec_2026)} Nov/Dec 2026 dates that should have been corrected to 2025"
        )

    def test_known_stations_present(self):
        df = parse_ridership_excel(_RIDERSHIP_XLSX)
        stations = set(df.get_column("station").to_list())
        expected = {"Guadalupe", "Hulo", "Lambingan", "PUP", "Quinta", "Escolta"}
        assert expected.issubset(stations), f"Missing stations: {expected - stations}"
