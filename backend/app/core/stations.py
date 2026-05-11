"""Ferry station registry with GPS coordinates and geofencing."""

from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Station:
    name: str
    latitude: float
    longitude: float
    geofence_radius_m: float = 200.0
    active: bool = True
    order: int = 0  # east-to-west ordering (0 = easternmost)


# All 9 stations along the Pasig River, ordered east → west
STATIONS: list[Station] = [
    Station("Napindan",          14.55713, 121.06836, order=0),
    Station("Guadalupe",        14.56811, 121.04792, order=1),
    Station("Hulo",             14.56794, 121.03364, order=2),
    Station("Valenzuela",       14.57400, 121.02578, active=False, order=3),  # under repair
    Station("Lambingan",        14.58731, 121.01847, order=4),
    Station("Sta Ana",          14.58236, 121.01167, active=False, order=5),  # under repair
    Station("PUP",              14.59603, 121.01072, order=6),
    Station("Quinta",           14.59572, 120.98142, order=7),
    Station("Escolta",          14.59653, 120.97761, order=8),
]

STATION_BY_NAME: dict[str, Station] = {s.name: s for s in STATIONS}

# Earth radius in meters
EARTH_RADIUS_M = 6_371_000.0


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate distance between two GPS points in meters using Haversine formula."""
    lat1_r, lon1_r = math.radians(lat1), math.radians(lon1)
    lat2_r, lon2_r = math.radians(lat2), math.radians(lon2)

    dlat = lat2_r - lat1_r
    dlon = lon2_r - lon1_r

    a = math.sin(dlat / 2) ** 2 + math.cos(lat1_r) * math.cos(lat2_r) * math.sin(dlon / 2) ** 2
    c = 2 * math.asin(math.sqrt(a))

    return EARTH_RADIUS_M * c


def nearest_station(lat: float, lon: float) -> tuple[Station | None, float]:
    """Find the nearest station and the distance to it in meters.

    Returns (station, distance_m) or (None, inf) if no station is within range.
    """
    best_station = None
    best_dist = float("inf")

    for station in STATIONS:
        dist = haversine_m(lat, lon, station.latitude, station.longitude)
        if dist < best_dist:
            best_dist = dist
            best_station = station

    return best_station, best_dist


def station_within_geofence(lat: float, lon: float) -> Station | None:
    """Return the station if the point is within any station's geofence, else None."""
    station, dist = nearest_station(lat, lon)
    if station is not None and dist <= station.geofence_radius_m:
        return station
    return None


def classify_direction(departure: Station, arrival: Station) -> str:
    """Classify trip direction based on station order (east→west = downstream)."""
    if arrival.order > departure.order:
        return "downstream"  # westward toward Escolta
    elif arrival.order < departure.order:
        return "upstream"    # eastward toward Maintenance Dock
    else:
        return "unknown"
