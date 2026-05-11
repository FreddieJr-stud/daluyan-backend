"""Chunked file upload endpoints for large CSV files."""

from __future__ import annotations

import logging
import re
import uuid

from fastapi import APIRouter, Form, HTTPException, UploadFile, File

from app.config import settings
from app.models.telemetry import ChunkAssembleRequest, ChunkUploadResponse, FileInfo

router = APIRouter(prefix="/api/upload", tags=["chunked-upload"])
logger = logging.getLogger(__name__)

MAX_CHUNK_BYTES = 95 * 1024 * 1024  # 95 MB hard limit per chunk


def _validate_upload_id(upload_id: str) -> None:
    """Ensure upload_id is a valid UUID to prevent path traversal."""
    try:
        uuid.UUID(upload_id)
    except ValueError:
        raise HTTPException(400, "upload_id must be a valid UUID")


@router.post("/chunk")
async def upload_chunk(
    file: UploadFile = File(...),
    upload_id: str = Form(...),
    chunk_index: int = Form(...),
    total_chunks: int = Form(...),
) -> ChunkUploadResponse:
    """Receive a single chunk of a large file upload."""
    try:
        _validate_upload_id(upload_id)

        if chunk_index < 0 or chunk_index >= total_chunks:
            raise HTTPException(400, f"chunk_index {chunk_index} out of range [0, {total_chunks})")
        if total_chunks < 1:
            raise HTTPException(400, "total_chunks must be >= 1")

        # Read chunk data and check size
        data = await file.read()
        if len(data) > MAX_CHUNK_BYTES:
            raise HTTPException(413, f"Chunk too large ({len(data)} bytes). Max {MAX_CHUNK_BYTES} bytes.")

        # Save chunk to disk
        chunk_dir = settings.chunks_dir / upload_id
        chunk_dir.mkdir(parents=True, exist_ok=True)
        chunk_path = chunk_dir / f"{chunk_index:04d}.part"
        chunk_path.write_bytes(data)

        # Count how many chunks received so far
        received = len(list(chunk_dir.glob("*.part")))
        status = "complete" if received == total_chunks else "receiving"

        logger.info(f"Chunk {chunk_index}/{total_chunks} for upload {upload_id} ({len(data)} bytes, {received} received)")

        return ChunkUploadResponse(
            upload_id=upload_id,
            chunk_index=chunk_index,
            chunks_received=received,
            total_chunks=total_chunks,
            status=status,
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception(f"Chunk upload failed: upload_id={upload_id}, chunk={chunk_index}/{total_chunks}")
        raise


@router.post("/assemble")
async def assemble_chunks(req: ChunkAssembleRequest) -> FileInfo:
    """Concatenate uploaded chunks into a single file in raw_dir."""
    try:
        _validate_upload_id(req.upload_id)

        if not req.filename.endswith(".csv"):
            raise HTTPException(400, "Only CSV files are accepted")

        chunk_dir = settings.chunks_dir / req.upload_id
        if not chunk_dir.exists():
            raise HTTPException(404, f"No chunks found for upload {req.upload_id}")

        # Verify all chunks are present
        parts = sorted(chunk_dir.glob("*.part"))
        if len(parts) != req.total_chunks:
            raise HTTPException(
                400,
                f"Expected {req.total_chunks} chunks, found {len(parts)}",
            )

        # Concatenate chunks into raw_dir
        dest = settings.raw_dir / req.filename
        assembled_size = 0
        with open(dest, "wb") as out:
            for part in parts:
                chunk_data = part.read_bytes()
                assembled_size += len(chunk_data)
                out.write(chunk_data)

        # Verify size
        if req.total_size > 0 and assembled_size != req.total_size:
            dest.unlink(missing_ok=True)
            raise HTTPException(
                400,
                f"Size mismatch: expected {req.total_size}, got {assembled_size}",
            )

        # Clean up chunk directory
        import shutil
        shutil.rmtree(chunk_dir, ignore_errors=True)

        logger.info(f"Assembled {req.filename} ({assembled_size} bytes) from {req.total_chunks} chunks")

        # Parse date/period from filename (same as upload.py)
        match = re.match(r"(\d{8})_(AM|PM)(_off)?\.csv", req.filename, re.IGNORECASE)
        date = None
        period = None
        data_type = None
        if match:
            raw = match.group(1)
            date = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
            period = match.group(2).upper()
            data_type = "off" if match.group(3) else "operational"

        return FileInfo(
            filename=req.filename,
            size_bytes=assembled_size,
            date=date,
            period=period,
            data_type=data_type,
            status="uploaded",
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception(f"Assemble failed: filename={req.filename}, upload_id={req.upload_id}")
        raise
