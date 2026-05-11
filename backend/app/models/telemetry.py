"""Pydantic schemas for vessel telemetry data."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


# Mapping from raw JSON keys to clean field names
VESSEL_FIELD_MAP: dict[str, str] = {
    "currentPositionLatitude": "latitude",
    "currentPositionLongitude": "longitude",
    "speedOverGround": "speed_over_ground",
    "currentHeading": "heading",
    "batteryStateOfChargePercent": "soc_percent",
    "hvBatteryCapacity": "hv_battery_capacity",
    "motorPowerCombined": "motor_power_combined",
    "portMotorPower": "port_motor_power",
    "stbdMotorPower": "stbd_motor_power",
    "trip": "trip_nm",
    "currentBatteryPower": "battery_power",
    "vesselState": "vessel_state",
    "sogValid": "sog_valid",
    "portBatteryStateOfChargePercent": "port_soc_percent",
    "portRpmShaft": "port_rpm",
    "stbdRpmShaft": "stbd_rpm",
    "portThrottleGearState": "port_throttle",
    "stbdThrottleGearState": "stbd_throttle",
    "headingDestination": "heading_destination",
    "distanceDestination": "distance_destination",
}

# Fields to extract from the raw JSON (keys of the map above)
VESSEL_FIELDS: list[str] = list(VESSEL_FIELD_MAP.keys())


class VesselTelemetry(BaseModel):
    """A single processed vessel telemetry record."""

    timestamp: datetime
    latitude: float
    longitude: float
    speed_over_ground: float = 0.0
    heading: float = 0.0
    soc_percent: float = 0.0
    hv_battery_capacity: float = 0.0
    motor_power_combined: float = 0.0
    port_motor_power: float = 0.0
    stbd_motor_power: float = 0.0
    trip_nm: float = 0.0
    battery_power: float = 0.0
    vessel_state: str = ""
    sog_valid: int = 0
    port_soc_percent: float = 0.0
    port_rpm: float = 0.0
    stbd_rpm: float = 0.0
    port_throttle: str = ""
    stbd_throttle: str = ""
    heading_destination: float = 0.0
    distance_destination: float = 0.0


class DataQualityReport(BaseModel):
    """Quality report generated after CSV ingestion."""

    filename: str
    total_rows: int = 0
    vessel_rows: int = 0
    valid_rows: int = 0
    skipped_rows: int = 0
    error_rows: int = 0
    gps_coverage_percent: float = 0.0
    error_types: dict[str, int] = Field(default_factory=dict)
    processing_time_seconds: float = 0.0

    @property
    def summary(self) -> str:
        return (
            f"{self.filename}: {self.total_rows} total, "
            f"{self.vessel_rows} vessel, {self.valid_rows} valid, "
            f"{self.skipped_rows} skipped, GPS {self.gps_coverage_percent:.1f}%"
        )


class IngestionResult(BaseModel):
    """Result of a CSV ingestion operation."""

    status: str  # "success" | "error"
    filename: str
    output_path: Optional[str] = None
    quality_report: Optional[DataQualityReport] = None
    error: Optional[str] = None
    row_count: int = 0


class FileInfo(BaseModel):
    """Information about an uploaded/processed file."""

    filename: str
    size_bytes: int
    date: Optional[str] = None
    period: Optional[str] = None  # "AM" | "PM" | "FULL"
    data_type: Optional[str] = None  # "operational" | "off"
    status: str = "uploaded"  # "uploaded" | "processing" | "processed" | "error"
    quality_report: Optional[DataQualityReport] = None


class ChunkUploadResponse(BaseModel):
    """Response after receiving a single chunk."""

    upload_id: str
    chunk_index: int
    chunks_received: int
    total_chunks: int
    status: str  # "receiving" | "complete"


class ChunkAssembleRequest(BaseModel):
    """Request to assemble uploaded chunks into a final file."""

    upload_id: str
    filename: str
    total_chunks: int
    total_size: int


class PipelineStatus(str, Enum):
    PENDING = "pending"
    INGESTING = "ingesting"
    FETCHING_WEATHER = "fetching_weather"
    SEGMENTING = "segmenting"
    COMPUTING_STATS = "computing_stats"
    COMPLETE = "complete"
    ERROR = "error"


class PipelineJob(BaseModel):
    """Tracks a pipeline processing job."""

    job_id: str
    status: PipelineStatus = PipelineStatus.PENDING
    filenames: list[str] = Field(default_factory=list)
    progress: float = 0.0
    message: str = ""
    error: Optional[str] = None
    results: list[IngestionResult] = Field(default_factory=list)
