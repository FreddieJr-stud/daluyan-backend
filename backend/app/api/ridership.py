"""Ridership API endpoints.

GET /api/ridership/daily   – ridership events for a specific date
GET /api/ridership/summary – per-station aggregates across all dates
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.core.ridership import ensure_ridership_tables
from app.core.storage import get_cursor, get_db
from app.models.ridership import (
    DailyRidershipSummary,
    RidershipEvent,
    SegmentRidershipRow,
    StationRidershipSummary,
)

router = APIRouter(prefix="/api/ridership", tags=["ridership"])


def _cursor():
    """Get a fresh DuckDB cursor for thread-safe queries."""
    ensure_ridership_tables(get_db())
    return get_cursor()


@router.get("/daily", response_model=list[RidershipEvent])
def get_daily_ridership(date: str = Query(..., description="Date in YYYY-MM-DD format")):
    """Return all ridership events (station stops) for a given date."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT date, trip_time, station, latitude, longitude,
                  loading, unloading, passengers_on_board
           FROM ridership
           WHERE date = ?
           ORDER BY trip_time""",
        [date],
    ).fetchall()
    cur.close()

    if not rows:
        return []

    cols = ["date", "trip_time", "station", "latitude", "longitude",
            "loading", "unloading", "passengers_on_board"]
    return [RidershipEvent(**dict(zip(cols, r))) for r in rows]


@router.get("/dates", response_model=list[str])
def get_ridership_dates():
    """Return all dates that have ridership data, sorted ascending."""
    cur = _cursor()
    rows = cur.execute(
        "SELECT DISTINCT CAST(date AS VARCHAR) FROM ridership ORDER BY date"
    ).fetchall()
    cur.close()
    return [r[0] for r in rows]


@router.get("/summary/daily", response_model=list[DailyRidershipSummary])
def get_daily_ridership_summary():
    """Return per-day aggregated ridership statistics."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT
               CAST(date AS VARCHAR)  AS date,
               SUM(loading)           AS total_boardings,
               SUM(unloading)         AS total_alightings,
               MAX(passengers_on_board) AS peak_pob,
               COUNT(*)               AS num_stops
           FROM ridership
           GROUP BY date
           ORDER BY date"""
    ).fetchall()
    cur.close()

    return [
        DailyRidershipSummary(
            date=r[0],
            total_boardings=r[1] or 0,
            total_alightings=r[2] or 0,
            peak_pob=r[3] or 0,
            num_stops=r[4] or 0,
        )
        for r in rows
    ]


@router.get("/summary/stations", response_model=list[StationRidershipSummary])
def get_station_ridership_summary():
    """Return per-station aggregated loading/unloading across all dates."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT
               station,
               AVG(latitude)   AS latitude,
               AVG(longitude)  AS longitude,
               SUM(loading)    AS total_loading,
               SUM(unloading)  AS total_unloading,
               SUM(loading) - SUM(unloading) AS net_flow
           FROM ridership
           GROUP BY station
           ORDER BY total_loading DESC"""
    ).fetchall()
    cur.close()

    return [
        StationRidershipSummary(
            station=r[0],
            latitude=r[1],
            longitude=r[2],
            total_loading=r[3] or 0,
            total_unloading=r[4] or 0,
            net_flow=r[5] or 0,
        )
        for r in rows
    ]


@router.get("/segments", response_model=list[SegmentRidershipRow])
def get_ridership_segments():
    """Return segments joined with ridership and statistics data."""
    cur = _cursor()
    rows = cur.execute(
        """SELECT
               s.segment_id,
               CAST(CAST(s.departure_time AS DATE) AS VARCHAR) AS date,
               s.direction,
               s.departure_station,
               s.arrival_station,
               sr.passengers_on_board,
               sr.passenger_load_ratio,
               ss.energy_economy_kwh_per_km,
               ss.avg_speed,
               ss.distance_km
           FROM segments s
           JOIN segment_ridership sr ON sr.segment_id = s.segment_id
           LEFT JOIN segment_statistics ss ON ss.segment_id = s.segment_id
           WHERE sr.passengers_on_board IS NOT NULL
           ORDER BY s.departure_time"""
    ).fetchall()
    cur.close()

    cols = [
        "segment_id", "date", "direction", "departure_station",
        "arrival_station", "passengers_on_board", "passenger_load_ratio",
        "energy_economy_kwh_per_km", "avg_speed", "distance_km",
    ]
    return [SegmentRidershipRow(**dict(zip(cols, r))) for r in rows]
