"""Pipeline control endpoints."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException

from app.models.telemetry import PipelineJob
from app.services.pipeline import create_job, get_job, run_pipeline

router = APIRouter(prefix="/api/pipeline", tags=["pipeline"])


@router.post("/run")
async def start_pipeline(
    filenames: list[str],
    background_tasks: BackgroundTasks,
) -> PipelineJob:
    """Trigger the processing pipeline for the given files."""
    if not filenames:
        raise HTTPException(400, "At least one filename is required")

    job = create_job(filenames)
    background_tasks.add_task(run_pipeline, job.job_id)
    return job


@router.get("/status/{job_id}")
async def pipeline_status(job_id: str) -> PipelineJob:
    """Poll the status of a pipeline job."""
    job = get_job(job_id)
    if not job:
        raise HTTPException(404, f"Job {job_id} not found")
    return job
