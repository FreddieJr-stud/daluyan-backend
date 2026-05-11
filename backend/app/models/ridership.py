"""Pydantic models for ridership data."""

from __future__ import annotations

from datetime import date, time

from pydantic import BaseModel


class RidershipEvent(BaseModel):
    """A single station stop recorded by the crew."""

    date: date
    trip_time: time
    station: str
    latitude: float | None = None
    longitude: float | None = None
    loading: int = 0
    unloading: int = 0
    passengers_on_board: int | None = None


class RidershipImportResult(BaseModel):
    """Result returned after importing a ridership Excel file."""

    rows_parsed: int
    rows_ingested: int
    segments_enriched: int
    source_file: str


class SegmentRidership(BaseModel):
    """Ridership metrics computed for a single trip segment."""

    segment_id: str
    passengers_on_board: int | None = None
    passengers_boarded: int | None = None
    passengers_alighted: int | None = None
    passenger_load_ratio: float | None = None


class DailyRidershipSummary(BaseModel):
    """Aggregated ridership for one operating day."""

    date: str
    total_boardings: int
    total_alightings: int
    peak_pob: int
    num_stops: int


class StationRidershipSummary(BaseModel):
    """Aggregated loading/unloading for one station across all dates."""

    station: str
    latitude: float | None = None
    longitude: float | None = None
    total_loading: int
    total_unloading: int
    net_flow: int


class SegmentRidershipRow(BaseModel):
    """Joined segment + statistics + ridership data for scatter plots."""

    segment_id: str
    date: str
    direction: str
    departure_station: str
    arrival_station: str
    passengers_on_board: int | None = None
    passenger_load_ratio: float | None = None
    energy_economy_kwh_per_km: float | None = None
    avg_speed: float | None = None
    distance_km: float | None = None
