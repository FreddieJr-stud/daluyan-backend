"""CSV ingestion pipeline using Polars for fast processing."""

from __future__ import annotations

import json
import time
from pathlib import Path

import polars as pl

from app.models.telemetry import (
    DataQualityReport,
    IngestionResult,
    VESSEL_FIELD_MAP,
)

from dataclasses import dataclass

# --------------------------------------------------------------------------- #
# Categorised vessel field registry (all 157 raw JSON keys)
# --------------------------------------------------------------------------- #

VESSEL_FIELD_CATEGORIES: list[dict] = [
    {
        "name": "Position & Navigation",
        "fields": [
            "currentPositionLatitude", "currentPositionLongitude",
            "currentPositionToggle", "speedOverGround", "speedOverGroundFixed",
            "speedOverGroundPercent", "speedThroughWater", "currentHeading",
            "trip", "sogValid", "headingDestination", "headingHome",
            "distanceDestination", "distanceHome", "maxSpeed",
            "socDestination", "socHome", "timeDestHour", "timeDestMinute",
            "timeHomeHour", "timeHomeMinute",
        ],
    },
    {
        "name": "Battery & SOC",
        "fields": [
            "batteryStateOfChargePercent", "hvBatteryCapacity", "hvBatteryType",
            "currentBatteryPower", "maxBatteryPower", "powerBalance",
            "portBatteryStateOfChargePercent", "portBatteryStateOfChargePercentVisible",
            "portBatteryConnectionState", "portHvBatteryVisible",
            "stbdBatteryConnectionState", "stbdHvBatteryVisible",
            "rangeBattery", "timeBattery", "timeToFullMinute",
        ],
    },
    {
        "name": "Motor & Drive",
        "fields": [
            "motorPowerCombined", "motorPowerCombinedPercent", "motorPowerLimit",
            "portMotorPower", "portMotorPowerPercent",
            "stbdMotorPower", "stbdMotorPowerPercent",
            "portRpmShaft", "portRpmShaftPercent",
            "stbdRpmShaft", "stbdRpmShaftPercent",
            "drivePowerConfirmed", "drivePowerConfirmedPercent", "driveType",
            "maxPower",
        ],
    },
    {
        "name": "Throttle & Gear",
        "fields": [
            "portThrottleGearState", "stbdThrottleGearState",
            "portDriveState", "stbdDriveState", "kickDownTimer",
        ],
    },
    {
        "name": "Charging",
        "fields": [
            "acChargerPowerPercent",
            "portAcChargerEnable", "portAcChargerPower", "portAcChargerVisible",
            "stbdAcChargerEnable", "stbdAcChargerPower", "stbdAcChargerVisible",
        ],
    },
    {
        "name": "Generator",
        "fields": [
            "portGenSetEnable", "portGenSetPower", "portGenSetPowerPercent",
            "portGenSetPowerConfirmedPercent", "portGenSetFuelConsumption",
            "portGenSetVisible",
            "stbdGenSetEnable", "stbdGenSetPower", "stbdGenSetPowerPercent",
            "stbdGenSetPowerConfirmedPercent", "stbdGenSetFuelConsumption",
            "stbdGenSetVisible",
            "gensetType", "runTimeGenset",
            "efficientGenSetPowerHmi", "maxGenSetPowerHmi", "minGenSetPowerHmi",
        ],
    },
    {
        "name": "Solar & Renewable",
        "fields": [
            "solarPower", "solarPower_hv", "hvSolarVisible", "lvSolarVisible",
            "maxSolarPower", "maxSolarPower_hv",
        ],
    },
    {
        "name": "DC-DC & DC-AC",
        "fields": [
            "dcacEnable", "dcacPower", "dcacPowerPercent",
            "dcacPowerConfirmed", "dcacPowerConfirmedPercent",
            "dcdcEnable", "dcdcPower", "dcdcPowerPercent",
            "dcdcPowerConfirmed", "dcdcPowerConfirmedPercent",
        ],
    },
    {
        "name": "Hydro & PTO",
        "fields": [
            "hydroGenerationPort", "hydroGenerationStbd",
            "ptoPower", "ptoPowerPercent", "ptoPowerConfirmed",
            "ptoPowerConfirmedPercent", "ptoVisible",
            "elPtxPower", "elPtxPowerPercent", "elPtxPowerConfirmed",
            "elPtxPowerConfirmedPercent", "elPtxVisible",
        ],
    },
    {
        "name": "Tank & Fuel",
        "fields": [
            "portTankLevel", "portTankLevelPercent", "portTankVisible",
            "stbdTankLevel", "stbdTankLevelPercent", "stbdTankVisible",
            "tankLevelCombinedPercent", "rangeFuel",
        ],
    },
    {
        "name": "Vessel State",
        "fields": [
            "vesselState", "systemState", "selectSystemMode",
            "recoveryState", "regenerationEnable", "regenerationPower",
            "regenerationPowerPercent",
            "starterBatteryVoltage", "starterBatteryVoltagePercent",
            "portStarterBatteryVisible", "stbdStarterBatteryVisible",
            "scuConnectionState", "nightModeActive",
        ],
    },
    {
        "name": "HMI & System",
        "fields": [
            "hmiDay", "hmiMonth", "hmiYear", "hmiHour", "hmiMinute", "hmiSecond",
            "hmiSmuIp", "serverCpuLoad", "serverMemoryUsage",
            "serverSoftwareVersion", "serverCompilationTime",
            "updateRateMs", "resolution", "debug",
            "displayEnable", "boxLinkEnable",
            "flashIsWritable", "gCommand", "gCommandState", "lengthUnit",
            "buttonCenterState", "buttonRightState",
        ],
    },
    {
        "name": "Low-Voltage Battery",
        "fields": [
            "lvBatteryCapacity", "lvBatteryMaxCapacity",
            "lvBatteryVoltage", "lvBatteryVoltagePercent",
            "lvBatteryStateOfChargePercent", "lvBatteryType",
        ],
    },
]


def _infer_json_type(value) -> str:
    """Return a simple type string for a JSON value."""
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int):
        return "int"
    if isinstance(value, float):
        return "float"
    return "str"


def get_vessel_field_categories(raw_dir: Path) -> list[dict]:
    """Return the categorised field list, enriched with type info from a real CSV row.

    Falls back to the static category list with type='unknown' if no CSV is available.
    """
    # Try to read one vessel row to discover actual types
    type_map: dict[str, str] = {}
    for csv_path in sorted(raw_dir.glob("*.csv")):
        if "_off" in csv_path.name:
            continue
        try:
            with open(csv_path, "r", encoding="utf-8", errors="replace") as f:
                f.readline()  # skip header
                for line in f:
                    if not line[:5].startswith("20"):
                        continue
                    parts = line.split(",", 2)
                    if len(parts) < 3:
                        continue
                    ts, req, raw = parts[0], parts[1], parts[2].rstrip("\n\r")
                    if req != "vessel":
                        continue
                    s = raw.strip()
                    if s.startswith('"') and s.endswith('"'):
                        s = s[1:-1].replace('""', '"')
                    data = json.loads(s)
                    type_map = {k: _infer_json_type(v) for k, v in data.items()}
                    break
            if type_map:
                break
        except Exception:
            continue

    result: list[dict] = []
    seen: set[str] = set()
    for cat in VESSEL_FIELD_CATEGORIES:
        fields = []
        for key in cat["fields"]:
            fields.append({"key": key, "type": type_map.get(key, "unknown")})
            seen.add(key)
        result.append({"name": cat["name"], "fields": fields})

    # Append any fields not in the static categories as "Other"
    if type_map:
        extra = sorted(set(type_map.keys()) - seen)
        if extra:
            result.append({
                "name": "Other",
                "fields": [{"key": k, "type": type_map[k]} for k in extra],
            })

    return result


def _unescape_csv_json(raw: str) -> str | None:
    """Strip outer CSV quotes and unescape "" → " for JSON parsing."""
    if not raw:
        return None
    s = raw.strip()
    if s.startswith('"') and s.endswith('"'):
        s = s[1:-1].replace('""', '"')
    return s


def parse_vessel_json_full(raw: str) -> dict | None:
    """Parse a double-escaped JSON string and return ALL fields (not just VESSEL_FIELD_MAP)."""
    try:
        s = _unescape_csv_json(raw)
        if s is None:
            return None
        return json.loads(s)
    except (json.JSONDecodeError, TypeError):
        return None


def parse_raw_csv_full(filepaths: list[Path], fields: set[str] | None = None) -> list[dict]:
    """Parse raw CSVs and return JSON fields for each vessel row.

    Args:
        filepaths: Raw CSV file paths.
        fields: If provided, only extract these keys (+ 'timestamp') from each
                JSON object.  Significantly faster than extracting all 157 keys.

    Returns a list of dicts, each with 'timestamp' + requested (or all) raw JSON keys.
    """
    rows: list[dict] = []
    _loads = json.loads  # local ref avoids repeated attribute lookup
    for filepath in filepaths:
        if not filepath.exists():
            continue
        with open(filepath, "r", encoding="utf-8", errors="replace") as f:
            f.readline()  # skip header
            for line in f:
                if not line[:5].startswith("20"):
                    continue
                parts = line.split(",", 2)
                if len(parts) < 3:
                    continue
                ts, req, raw = parts[0], parts[1], parts[2].rstrip("\n\r")
                if req != "vessel":
                    continue
                if "Can not find" in raw or "HTTP" in raw or "timeout" in raw:
                    continue
                s = _unescape_csv_json(raw)
                if s is None:
                    continue
                try:
                    data = _loads(s)
                except (json.JSONDecodeError, TypeError):
                    continue
                if fields is not None:
                    row = {k: data.get(k) for k in fields}
                else:
                    row = data
                row["timestamp"] = ts
                rows.append(row)
    return rows


@dataclass
class IngestionOutput:
    """Internal result carrying both the Pydantic model and the raw DataFrame."""
    result: IngestionResult
    df: pl.DataFrame | None = None

# Manila metro area bounding box for GPS validation
MANILA_LAT_MIN, MANILA_LAT_MAX = 14.4, 14.7
MANILA_LON_MIN, MANILA_LON_MAX = 120.9, 121.2


def _read_csv_robust(filepath: Path) -> tuple[int, pl.DataFrame]:
    """Read a raw CSV robustly, handling embedded newlines in response_raw.

    Some files have literal newlines inside the quoted response_raw JSON.
    Polars' CSV engine can't handle the combination of "" escaping + multi-line
    fields, so we read line-by-line and split on the first 2 commas instead.

    Returns (total_line_count, vessel_rows_dataframe).
    """
    timestamps: list[str] = []
    request_inputs: list[str] = []
    response_raws: list[str] = []
    total_lines = 0

    with open(filepath, "r", encoding="utf-8", errors="replace") as f:
        header = f.readline()  # skip header
        for line in f:
            # Only count lines that start with a timestamp (YYYY/)
            # Lines without this prefix are continuation fragments from
            # multi-line response_raw fields — skip them.
            if not line[:5].startswith("20"):
                continue
            total_lines += 1
            parts = line.split(",", 2)
            if len(parts) < 3:
                continue
            ts, req, raw = parts[0], parts[1], parts[2].rstrip("\n\r")
            timestamps.append(ts)
            request_inputs.append(req)
            response_raws.append(raw)

    df = pl.DataFrame({
        "timestamp": timestamps,
        "request_input": request_inputs,
        "response_raw": response_raws,
    })
    return total_lines, df


def scan_csv(filepath: Path) -> tuple[int, pl.DataFrame]:
    """Read a raw CSV and filter to vessel rows only.

    Returns (total_row_count, vessel_rows_dataframe).
    """
    total, df = _read_csv_robust(filepath)
    vessel_df = df.filter(pl.col("request_input") == "vessel")
    return total, vessel_df


def parse_vessel_json(raw: str) -> dict | None:
    """Parse a double-escaped JSON string from response_raw into selected fields.

    The raw CSV field looks like: "{""key"":value,...}"
    We strip outer quotes and unescape "" → " before JSON parsing.
    """
    try:
        if not raw:
            return None
        # Strip outer CSV quotes and unescape double-quotes
        s = raw.strip()
        if s.startswith('"') and s.endswith('"'):
            s = s[1:-1].replace('""', '"')
        data = json.loads(s)
    except (json.JSONDecodeError, TypeError):
        return None

    TEXT_FIELDS = ("vessel_state", "port_throttle", "stbd_throttle")
    result = {}
    for raw_key, clean_key in VESSEL_FIELD_MAP.items():
        val = data.get(raw_key)
        if val is not None:
            # Cast numeric fields to float so Polars infers Float64 (not Int64)
            # — prevents truncation of e.g. lat 14.559 → 14 when mixed with int 0
            if clean_key in TEXT_FIELDS:
                result[clean_key] = val
            else:
                try:
                    result[clean_key] = float(val)
                except (ValueError, TypeError):
                    result[clean_key] = 0.0
        else:
            result[clean_key] = 0.0 if clean_key not in TEXT_FIELDS else ""
    return result


def _parse_row_batch(json_strings: list[str]) -> list[dict]:
    """Parse a batch of JSON strings, returning dicts for valid rows."""
    results = []
    for s in json_strings:
        parsed = parse_vessel_json(s)
        if parsed is not None:
            results.append(parsed)
    return results


def ingest_csv(filepath: Path) -> IngestionOutput:
    """Full ingestion pipeline for a single raw CSV file.

    Steps:
    1. Lazy-scan and filter to vessel rows
    2. Collect the vessel rows
    3. Parse JSON from each row
    4. Validate GPS coordinates
    5. Return as a Polars DataFrame
    """
    start = time.perf_counter()
    filename = filepath.name

    quality = DataQualityReport(filename=filename)

    # Steps 1-2: Read CSV robustly and filter to vessel rows
    total_rows, vessel_df = scan_csv(filepath)
    quality.total_rows = total_rows
    quality.vessel_rows = len(vessel_df)

    if quality.vessel_rows == 0:
        quality.processing_time_seconds = time.perf_counter() - start
        return IngestionOutput(
            result=IngestionResult(
                status="error",
                filename=filename,
                error="No vessel rows found in file",
                quality_report=quality,
            )
        )

    # Step 3: Parse JSON from response_raw
    timestamps = vessel_df["timestamp"].to_list()
    json_strings = vessel_df["response_raw"].to_list()

    parsed_rows: list[dict] = []
    error_counts: dict[str, int] = {}

    for ts, raw_json in zip(timestamps, json_strings):
        if not raw_json or not isinstance(raw_json, str):
            error_counts["empty_response"] = error_counts.get("empty_response", 0) + 1
            continue

        # Check for known error patterns
        if "Can not find" in raw_json or "HTTP" in raw_json or "timeout" in raw_json:
            error_counts["connection_error"] = error_counts.get("connection_error", 0) + 1
            continue

        parsed = parse_vessel_json(raw_json)
        if parsed is None:
            error_counts["json_parse_error"] = error_counts.get("json_parse_error", 0) + 1
            continue

        # Check for invalid vessel state
        if parsed.get("vessel_state") == "Invalid" or parsed.get("vessel_state") == "Invalid (255)":
            error_counts["invalid_vessel_state"] = error_counts.get("invalid_vessel_state", 0) + 1
            # Still keep the row — vessel state "Invalid (255)" appears on valid rows

        parsed["timestamp"] = ts
        parsed_rows.append(parsed)

    quality.error_rows = sum(error_counts.values())
    quality.error_types = error_counts

    if not parsed_rows:
        quality.processing_time_seconds = time.perf_counter() - start
        return IngestionOutput(
            result=IngestionResult(
                status="error",
                filename=filename,
                error="No parseable vessel rows found",
                quality_report=quality,
            )
        )

    # Step 4: Build DataFrame and validate
    df = pl.DataFrame(parsed_rows)

    # Parse timestamps
    df = df.with_columns(
        pl.col("timestamp")
        .str.strptime(pl.Datetime, "%Y/%m/%d %H:%M:%S%.f")
        .alias("timestamp")
    )

    # Cast numeric fields
    numeric_cols = [
        "latitude", "longitude", "speed_over_ground", "heading",
        "soc_percent", "hv_battery_capacity", "motor_power_combined",
        "port_motor_power", "stbd_motor_power", "trip_nm",
        "battery_power", "port_soc_percent", "port_rpm", "stbd_rpm",
        "heading_destination", "distance_destination",
    ]
    for col in numeric_cols:
        if col in df.columns:
            df = df.with_columns(pl.col(col).cast(pl.Float64, strict=False))

    df = df.with_columns(pl.col("sog_valid").cast(pl.Int32, strict=False))

    # Step 5: GPS validation — skip rows with lat/lon = 0 or outside Manila bounds
    before_gps = len(df)
    df = df.filter(
        (pl.col("latitude") != 0.0) & (pl.col("longitude") != 0.0)
        & (pl.col("latitude") >= MANILA_LAT_MIN)
        & (pl.col("latitude") <= MANILA_LAT_MAX)
        & (pl.col("longitude") >= MANILA_LON_MIN)
        & (pl.col("longitude") <= MANILA_LON_MAX)
    )
    gps_filtered = before_gps - len(df)
    if gps_filtered > 0:
        quality.error_types["gps_out_of_bounds"] = gps_filtered

    # Clamp SOC to 0-100 (sensor error: portBatteryStateOfChargePercent can be 127)
    df = df.with_columns(
        pl.when(pl.col("soc_percent") > 100).then(100.0)
        .when(pl.col("soc_percent") < 0).then(0.0)
        .otherwise(pl.col("soc_percent"))
        .alias("soc_percent"),
        pl.when(pl.col("port_soc_percent") > 100).then(100.0)
        .when(pl.col("port_soc_percent") < 0).then(0.0)
        .otherwise(pl.col("port_soc_percent"))
        .alias("port_soc_percent"),
    )

    # Sort by timestamp
    df = df.sort("timestamp")

    quality.valid_rows = len(df)
    quality.skipped_rows = quality.vessel_rows - quality.valid_rows

    # GPS coverage: % of rows where sog_valid == 1
    if len(df) > 0:
        gps_valid_count = df.filter(pl.col("sog_valid") == 1).height
        quality.gps_coverage_percent = (gps_valid_count / len(df)) * 100
    else:
        quality.gps_coverage_percent = 0.0

    quality.processing_time_seconds = time.perf_counter() - start

    return IngestionOutput(
        result=IngestionResult(
            status="success",
            filename=filename,
            quality_report=quality,
            row_count=len(df),
        ),
        df=df,
    )


def combine_am_pm(am_path: Path | None, pm_path: Path | None) -> IngestionOutput:
    """Combine AM and PM CSVs for the same date into a single result."""
    dfs = []
    qualities = []

    for path in [am_path, pm_path]:
        if path is None or not path.exists():
            continue
        output = ingest_csv(path)
        if output.result.status == "success" and output.df is not None:
            dfs.append(output.df)
            if output.result.quality_report:
                qualities.append(output.result.quality_report)

    if not dfs:
        return IngestionOutput(
            result=IngestionResult(
                status="error",
                filename="combined",
                error="No valid data from AM or PM files",
            )
        )

    combined_df = pl.concat(dfs).sort("timestamp")

    # Merge quality reports
    merged_quality = DataQualityReport(
        filename="combined",
        total_rows=sum(q.total_rows for q in qualities),
        vessel_rows=sum(q.vessel_rows for q in qualities),
        valid_rows=len(combined_df),
        skipped_rows=sum(q.skipped_rows for q in qualities),
        error_rows=sum(q.error_rows for q in qualities),
        gps_coverage_percent=sum(q.gps_coverage_percent for q in qualities) / len(qualities) if qualities else 0,
        processing_time_seconds=sum(q.processing_time_seconds for q in qualities),
    )
    # Merge error types
    for q in qualities:
        for k, v in q.error_types.items():
            merged_quality.error_types[k] = merged_quality.error_types.get(k, 0) + v

    return IngestionOutput(
        result=IngestionResult(
            status="success",
            filename="combined",
            quality_report=merged_quality,
            row_count=len(combined_df),
        ),
        df=combined_df,
    )
