"""Speech-to-text API endpoint for Dalaray voice assistant."""

import logging
from fastapi import APIRouter, File, UploadFile, HTTPException

from app.services.vosk_stt import vosk_service

logger = logging.getLogger(__name__)

router = APIRouter(tags=["stt"])


@router.post("/stt")
async def transcribe_audio(audio: UploadFile = File(...)):
    """
    Transcribe uploaded audio using Vosk.

    Accepts: PCM 16-bit mono 16kHz audio (raw or WAV).
    Returns: {"text": str, "confidence": float, "language": str}
    """
    try:
        audio_bytes = await audio.read()
        if not audio_bytes:
            raise HTTPException(status_code=400, detail="Empty audio file")

        result = vosk_service.transcribe(audio_bytes)
        return result

    except HTTPException:
        raise
    except Exception as e:
        logger.error("STT transcription failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/stt/status")
async def stt_status():
    """Check if Vosk STT is available and loaded."""
    return {
        "available": True,
        "loaded": vosk_service.loaded,
    }
