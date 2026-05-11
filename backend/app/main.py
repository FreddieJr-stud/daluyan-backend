import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.api.upload import router as upload_router
from app.api.chunked_upload import router as chunked_upload_router
from app.api.pipeline import router as pipeline_router
from app.api.data import router as data_router
from app.api.ridership import router as ridership_router
from app.api.charging import router as charging_router
from app.api.stt import router as stt_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def _cleanup_stale_chunks() -> None:
    """Delete chunk directories older than chunk_timeout_minutes."""
    import shutil
    import time

    chunks_dir = settings.chunks_dir
    if not chunks_dir.exists():
        return

    cutoff = time.time() - settings.chunk_timeout_minutes * 60
    for d in chunks_dir.iterdir():
        if d.is_dir() and d.stat().st_mtime < cutoff:
            logger.info(f"Cleaning stale chunk dir: {d.name}")
            shutil.rmtree(d, ignore_errors=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup/shutdown lifecycle — rehydrate caches from persisted DuckDB."""
    from app.services.pipeline import rehydrate_caches
    rehydrate_caches()
    _cleanup_stale_chunks()
    yield


app = FastAPI(
    title=settings.app_name,
    description="Digital Shadow pipeline for E-Ferry telemetry on the Pasig River",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(upload_router)
app.include_router(chunked_upload_router)
app.include_router(pipeline_router)
app.include_router(data_router)
app.include_router(ridership_router)
app.include_router(charging_router)
app.include_router(stt_router)


@app.get("/")
async def root():
    return {"status": "ok", "app": settings.app_name, "version": "2.0.0"}
