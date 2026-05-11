"""Vosk speech-to-text service with lazy model loading and idle unload."""

import asyncio
import json
import logging
import wave
import io
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# Model directory — download models here
MODEL_DIR = Path(__file__).parent.parent.parent / "models" / "vosk"
EN_MODEL = "vosk-model-small-en-us-0.15"
FIL_MODEL = "vosk-model-small-tl-ph-0.1"  # May not exist; fall back to EN

IDLE_TIMEOUT_S = 300  # 5 minutes


class VoskSttService:
    """Lazy-loading Vosk STT with automatic idle unload."""

    def __init__(self):
        self._en_model = None
        self._fil_model = None
        self._idle_task: Optional[asyncio.Task] = None
        self._loaded = False

    @property
    def loaded(self) -> bool:
        return self._loaded

    def _load_models(self):
        """Load Vosk models on first use."""
        if self._loaded:
            return

        try:
            from vosk import Model, SetLogLevel

            SetLogLevel(-1)  # Suppress Vosk logs

            en_path = MODEL_DIR / EN_MODEL
            if en_path.exists():
                logger.info("Loading Vosk EN model from %s", en_path)
                self._en_model = Model(str(en_path))
            else:
                logger.warning("Vosk EN model not found at %s", en_path)

            fil_path = MODEL_DIR / FIL_MODEL
            if fil_path.exists():
                logger.info("Loading Vosk Filipino model from %s", fil_path)
                self._fil_model = Model(str(fil_path))
            else:
                logger.info("Vosk Filipino model not found — using EN only")

            self._loaded = self._en_model is not None
            logger.info("Vosk models loaded (EN=%s, FIL=%s)",
                        self._en_model is not None, self._fil_model is not None)

        except ImportError:
            logger.error("vosk package not installed — run: pip install vosk")
            self._loaded = False

    def _unload_models(self):
        """Free model memory."""
        self._en_model = None
        self._fil_model = None
        self._loaded = False
        logger.info("Vosk models unloaded (idle timeout)")

    def _reset_idle_timer(self):
        """Reset the idle unload timer."""
        if self._idle_task and not self._idle_task.done():
            self._idle_task.cancel()
        self._idle_task = asyncio.create_task(self._idle_unload())

    async def _idle_unload(self):
        """Unload models after idle timeout."""
        await asyncio.sleep(IDLE_TIMEOUT_S)
        self._unload_models()

    def transcribe(self, audio_bytes: bytes, sample_rate: int = 16000) -> dict:
        """
        Transcribe raw PCM audio bytes.

        Accepts WAV (auto-detected) or raw 16-bit mono PCM at sample_rate.
        Tries both EN and FIL models (if loaded) and returns the longer result.
        Returns: {"text": str, "confidence": float, "language": str}
        """
        self._load_models()
        self._reset_idle_timer()

        if not self._loaded:
            logger.warning("No Vosk models available — returning empty transcript")
            return {"text": "", "confidence": 0.0, "language": "en"}

        # Auto-detect WAV vs raw PCM
        pcm_bytes = audio_bytes
        detected_rate = sample_rate
        if audio_bytes[:4] == b"RIFF":
            try:
                with wave.open(io.BytesIO(audio_bytes)) as wf:
                    detected_rate = wf.getframerate()
                    pcm_bytes = wf.readframes(wf.getnframes())
            except Exception as e:
                logger.warning("WAV parse failed, treating as raw PCM: %s", e)

        try:
            from vosk import KaldiRecognizer
        except ImportError:
            return {"text": "", "confidence": 0.0, "language": "en"}

        results = []
        for lang, model in [("en", self._en_model), ("fil", self._fil_model)]:
            if model is None:
                continue
            rec = KaldiRecognizer(model, detected_rate)
            rec.AcceptWaveform(pcm_bytes)
            raw = json.loads(rec.FinalResult())
            text = raw.get("text", "").strip()
            if text:
                results.append((lang, text))

        if not results:
            return {"text": "", "confidence": 0.0, "language": "en"}

        best = max(results, key=lambda r: len(r[1]))
        return {
            "text": best[1],
            "confidence": 0.8 if best[1] else 0.0,
            "language": best[0],
        }


# Singleton instance
vosk_service = VoskSttService()
