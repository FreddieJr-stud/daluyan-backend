"""Tests for the auto-segmentation engine."""

from pathlib import Path

from app.core.ingestion import ingest_csv
from app.core.segmentation import segment_trips, extract_segment_data
from app.core.stations import haversine_m, station_within_geofence, classify_direction, STATION_BY_NAME

REAL_PM = Path(__file__).resolve().parent.parent.parent / "Recent Raw files" / "20260209_PM.csv"


def test_haversine_known_distance():
    # Guadalupe to Escolta is roughly 8.2 km
    d = haversine_m(14.56811, 121.04792, 14.59653, 120.97761)
    assert 7000 < d < 9000


def test_geofence_at_guadalupe():
    stn = station_within_geofence(14.56811, 121.04792)
    assert stn is not None
    assert stn.name == "Guadalupe"


def test_geofence_outside():
    # Middle of the river, not near any station
    stn = station_within_geofence(14.58, 121.03)
    assert stn is None


def test_direction_classification():
    assert classify_direction(STATION_BY_NAME["Guadalupe"], STATION_BY_NAME["Escolta"]) == "downstream"
    assert classify_direction(STATION_BY_NAME["Escolta"], STATION_BY_NAME["Guadalupe"]) == "upstream"
    assert classify_direction(STATION_BY_NAME["Guadalupe"], STATION_BY_NAME["Guadalupe"]) == "unknown"


def test_segment_real_data():
    """Test segmentation on real Feb 9 PM data."""
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)

    # Should find multiple trips
    assert len(segments) >= 5

    # First trip should be downstream from Guadalupe area
    first = segments[0]
    assert first.departure_station == "Guadalupe"
    assert first.direction == "downstream"

    # Should have both downstream and upstream trips
    directions = {s.direction for s in segments}
    assert "downstream" in directions
    assert "upstream" in directions

    # All segments should have valid row ranges
    for seg in segments:
        assert seg.row_start < seg.row_end
        assert seg.departure_time is not None
        assert seg.arrival_time is not None
        assert seg.departure_time < seg.arrival_time


def test_extract_segment_data():
    """Test extracting telemetry for a single segment."""
    if not REAL_PM.exists():
        return

    output = ingest_csv(REAL_PM)
    segments = segment_trips(output.df)

    if not segments:
        return

    seg = segments[0]
    data = extract_segment_data(output.df, seg)

    assert len(data) == seg.row_end - seg.row_start + 1
    assert "latitude" in data.columns
    assert "speed_over_ground" in data.columns
