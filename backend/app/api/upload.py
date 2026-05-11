"""File upload endpoints."""

from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, UploadFile, File, HTTPException

from app.config import settings
from app.models.telemetry import FileInfo

router = APIRouter(prefix="/api", tags=["upload"])


@router.post("/upload")
async def upload_file(file: UploadFile = File(...)) -> FileInfo:
    """Upload a raw CSV file for processing."""
    if not file.filename or not file.filename.endswith(".csv"):
        raise HTTPException(400, "Only CSV files are accepted")

    # Check file size
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)

    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if size > max_bytes:
        raise HTTPException(413, f"File too large. Max {settings.max_upload_size_mb}MB")

    dest = settings.raw_dir / file.filename
    with open(dest, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # Extract date/period/data_type from filename
    import re
    match = re.match(r"(\d{8})_(AM|PM)(_off)?\.csv", file.filename, re.IGNORECASE)
    date = None
    period = None
    data_type = None
    if match:
        raw = match.group(1)
        date = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
        period = match.group(2).upper()
        data_type = "off" if match.group(3) else "operational"

    return FileInfo(
        filename=file.filename,
        size_bytes=size,
        date=date,
        period=period,
        data_type=data_type,
        status="uploaded",
    )


@router.get("/files")
async def list_files() -> list[FileInfo]:
    """List all uploaded and processed files."""
    files = []
    for path in sorted(settings.raw_dir.glob("*.csv")):
        import re
        match = re.match(r"(\d{8})_(AM|PM)(_off)?\.csv", path.name, re.IGNORECASE)
        date = None
        period = None
        data_type = None
        if match:
            raw = match.group(1)
            date = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
            period = match.group(2).upper()
            data_type = "off" if match.group(3) else "operational"

        # Check if processed
        parquet = settings.parquet_dir / f"{path.stem}.parquet"
        status = "processed" if parquet.exists() else "uploaded"

        files.append(FileInfo(
            filename=path.name,
            size_bytes=path.stat().st_size,
            date=date,
            period=period,
            data_type=data_type,
            status=status,
        ))
    return files
