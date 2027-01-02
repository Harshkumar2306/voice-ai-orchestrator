"""Groq-powered web voice call pipeline: Whisper STT -> LLM -> Orpheus TTS.

Reads GROQ_API_KEY purely from the environment so secrets are never stored in code.
Uses httpx directly (zero extra dependencies) and gracefully falls back to browser
speech synthesis whenever Groq TTS preview limits or errors are encountered.
"""

from __future__ import annotations

import base64
import io
import os
import re
import time
import wave
from typing import Any, Optional

import httpx

GROQ_API_BASE = "https://api.groq.com/openai/v1"

DEFAULT_STT_MODEL = "whisper-large-v3-turbo"
DEFAULT_LLM_MODEL = "openai/gpt-oss-20b"
DEFAULT_TTS_MODEL = "canopylabs/orpheus-v1-english"
DEFAULT_TTS_VOICE = "diana"

ALLOWED_TTS_VOICES = ("diana", "daniel", "autumn", "austin", "hannah", "troy")

# Free neural voice fallback mapping (used automatically if primary TTS is unavailable/limited).
EDGE_TTS_VOICE_MAP = {
    "diana": "en-US-AvaMultilingualNeural",
    "autumn": "en-US-EmmaMultilingualNeural",
    "hannah": "en-US-AriaNeural",
    "daniel": "en-US-AndrewMultilingualNeural",
    "austin": "en-US-BrianMultilingualNeural",
    "troy": "en-US-GuyNeural",
}
MAX_TTS_CHUNK_CHARS = 190  # Orpheus enforces a 200-character limit per request.
MAX_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB safety cap (Groq free tier max is 25 MB).

LLM_FALLBACK_ORDER = (
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
)

STT_FALLBACK_ORDER = (
    "whisper-large-v3-turbo",
    "whisper-large-v3",
)

EXT_BY_MIME = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "mp4",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/flac": "flac",
}


def _sniff_audio_format(audio_bytes: bytes, mime_type: Optional[str], filename: Optional[str]) -> tuple[str, str]:
    """Detect the true audio container from magic bytes so Whisper always gets a valid mime/ext."""
    head = audio_bytes[:16]
    detected_mime: Optional[str] = None
    if head.startswith(b"RIFF") and len(audio_bytes) >= 12 and audio_bytes[8:12] == b"WAVE":
        detected_mime = "audio/wav"
    elif head.startswith(b"\x1a\x45\xdf\xa3"):
        detected_mime = "audio/webm"
    elif head.startswith(b"OggS"):
        detected_mime = "audio/ogg"
    elif head.startswith(b"fLaC"):
        detected_mime = "audio/flac"
    elif len(head) >= 8 and head[4:8] == b"ftyp":
        detected_mime = "audio/mp4"
    elif head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0):
        detected_mime = "audio/mpeg"

    if detected_mime:
        ext = EXT_BY_MIME[detected_mime]
        return detected_mime, f"turn.{ext}"

    return _normalize_mime_and_filename(mime_type, filename)


def _is_unreadable_or_short_audio(status_code: int, body: str) -> bool:
    if status_code != 400:
        return False
    lower = body.lower()
    return any(
        token in lower
        for token in (
            "too short",
            "could not process",
            "empty",
            "no audio",
            "invalid media",
            "minimum audio length",
            "file is corrupted",
        )
    )

END_CALL_TAG = "[END_CALL]"


class GroqVoiceError(RuntimeError):
    """Structured error raised by the Groq voice pipeline."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


def _groq_api_key() -> str:
    return (os.getenv("GROQ_API_KEY") or "").strip()


def _stt_models() -> list[str]:
    primary = (os.getenv("GROQ_STT_MODEL") or DEFAULT_STT_MODEL).strip()
    return _dedupe([primary, *STT_FALLBACK_ORDER])


def _llm_models() -> list[str]:
    primary = (os.getenv("GROQ_VOICE_MODEL") or os.getenv("GROQ_MODEL") or DEFAULT_LLM_MODEL).strip()
    return _dedupe([primary, *LLM_FALLBACK_ORDER])


def _tts_model() -> str:
    return (os.getenv("GROQ_TTS_MODEL") or DEFAULT_TTS_MODEL).strip()


def resolve_voice(voice: Optional[str] = None) -> str:
    candidate = (voice or os.getenv("GROQ_TTS_VOICE") or DEFAULT_TTS_VOICE).strip().lower()
    if candidate in ALLOWED_TTS_VOICES:
        return candidate
    return DEFAULT_TTS_VOICE


def _dedupe(items: list[str] | tuple[str, ...]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


def voice_config_status() -> dict[str, Any]:
    """Return non-secret readiness metadata for the Groq web voice pipeline."""
    return {
        "configured": bool(_groq_api_key()),
        "provider": "groq",
        "stt_model": _stt_models()[0],
        "llm_model": _llm_models()[0],
        "tts_model": _tts_model(),
        "tts_voice": resolve_voice(),
        "available_voices": list(ALLOWED_TTS_VOICES),
        "tts_fallback": "browser_speech_synthesis",
    }


def _require_api_key() -> str:
    key = _groq_api_key()
    if not key:
        raise GroqVoiceError(
            "Voice calling is not configured on the server yet.",
            status_code=503,
        )
    return key


# In-memory cooldown cache so org-blocked / terms-pending models aren't retried on every turn.
MODEL_COOLDOWN_SECONDS = 600.0
_model_cooldown_until: dict[str, float] = {}


def _is_in_cooldown(key: str) -> bool:
    until = _model_cooldown_until.get(key)
    if until is None:
        return False
    if time.monotonic() >= until:
        _model_cooldown_until.pop(key, None)
        return False
    return True


def _mark_cooldown(key: str, seconds: float = MODEL_COOLDOWN_SECONDS) -> None:
    _model_cooldown_until[key] = time.monotonic() + seconds


def _is_model_unavailable(status_code: int, body: str) -> bool:
    if status_code not in (400, 403, 404):
        return False
    lower = body.lower()
    return any(
        token in lower
        for token in (
            "model_not_found",
            "does not exist",
            "decommissioned",
            "deprecated",
            "not available",
            "do not have access",
            "enterprise",
            "blocked at the organization level",
            "blocked at the project level",
            "requires terms acceptance",
            "org admin",
            "project admin",
            "restricted",
        )
    )


def _extract_error_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
        err = payload.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(err, str):
            return err
    except Exception:
        pass
    return f"HTTP {response.status_code}"


def build_opening_line(company_name: str, customer_name: str) -> str:
    clean_company = (company_name or "our team").strip()
    clean_name = (customer_name or "").strip()
    if clean_name and clean_name.lower() not in ("guest", "test", "web caller", "browser test"):
        first_name = clean_name.split()[0]
        return f"Hi {first_name}, this is the AI assistant calling from {clean_company}. How are you doing today?"
    return f"Hi there, this is the AI assistant calling from {clean_company}. How are you doing today?"


def _clean_for_speech(text: str) -> str:
    """Strip reasoning tags, markdown symbols, and extra whitespace before TTS."""
    cleaned = re.sub(r"<think>.*?</think>", "", text or "", flags=re.DOTALL | re.IGNORECASE)
    cleaned = cleaned.replace(END_CALL_TAG, "")
    cleaned = re.sub(r"[*_`#>]+", "", cleaned)
    cleaned = re.sub(r"\[[^\]]{1,24}\]", "", cleaned)  # Strip accidental bracket directions.
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _split_tts_chunks(text: str, max_chars: int = MAX_TTS_CHUNK_CHARS) -> list[str]:
    """Split text cleanly into chunks <= max_chars without cutting words when possible."""
    cleaned = _clean_for_speech(text)
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", cleaned) if s.strip()]
    chunks: list[str] = []
    current = ""

    for sentence in sentences:
        if len(sentence) <= max_chars:
            candidate = f"{current} {sentence}".strip() if current else sentence
            if len(candidate) <= max_chars:
                current = candidate
            else:
                if current:
                    chunks.append(current)
                current = sentence
            continue

        # Sentence itself exceeds limit; pack by words.
        if current:
            chunks.append(current)
            current = ""
        words = sentence.split()
        for word in words:
            if len(word) > max_chars:
                if current:
                    chunks.append(current)
                    current = ""
                for idx in range(0, len(word), max_chars):
                    chunks.append(word[idx : idx + max_chars])
                continue
            candidate = f"{current} {word}".strip() if current else word
            if len(candidate) <= max_chars:
                current = candidate
            else:
                chunks.append(current)
                current = word

    if current:
        chunks.append(current)
    # Keep voice turns crisp and avoid draining preview TTS quotas.
    return chunks[:3]


def _concat_wav_chunks(wav_blobs: list[bytes]) -> bytes:
    """Concatenate one or more PCM WAV byte blobs with matching params."""
    if len(wav_blobs) == 1:
        return wav_blobs[0]

    params = None
    frames: list[bytes] = []
    for blob in wav_blobs:
        try:
            with wave.open(io.BytesIO(blob), "rb") as reader:
                chunk_params = reader.getparams()
                if params is None:
                    params = chunk_params
                elif (
                    chunk_params.nchannels != params.nchannels
                    or chunk_params.sampwidth != params.sampwidth
                    or chunk_params.framerate != params.framerate
                ):
                    return wav_blobs[0]
                frames.append(reader.readframes(reader.getnframes()))
        except wave.Error:
            return wav_blobs[0]

    if params is None:
        return wav_blobs[0]

    out = io.BytesIO()
    with wave.open(out, "wb") as writer:
        writer.setnchannels(params.nchannels)
        writer.setsampwidth(params.sampwidth)
        writer.setframerate(params.framerate)
        for chunk in frames:
            writer.writeframes(chunk)
    return out.getvalue()


def _normalize_mime_and_filename(mime_type: Optional[str], filename: Optional[str]) -> tuple[str, str]:
    base_mime = (mime_type or "audio/webm").split(";")[0].strip().lower()
    if base_mime not in EXT_BY_MIME:
        base_mime = "audio/webm"
    ext = EXT_BY_MIME[base_mime]
    safe_name = (filename or f"utterance.{ext}").strip()
    if "." not in safe_name:
        safe_name = f"{safe_name}.{ext}"
    return base_mime, os.path.basename(safe_name)


def decode_audio_base64(audio_base64: str) -> bytes:
    """Decode base64 audio (optionally with data URI prefix) and enforce size cap."""
    raw = (audio_base64 or "").strip()
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1]
    if not raw:
        raise GroqVoiceError("Empty audio recording received.", status_code=400)
    try:
        audio_bytes = base64.b64decode(raw, validate=False)
    except Exception as exc:
        raise GroqVoiceError("Invalid base64 audio payload.", status_code=400) from exc
    if not audio_bytes:
        raise GroqVoiceError("Empty audio recording received.", status_code=400)
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise GroqVoiceError("Audio clip is too large (max 15 MB per turn).", status_code=400)
    return audio_bytes


async def transcribe_audio(
    audio_bytes: bytes,
    mime_type: Optional[str] = "audio/webm",
    filename: Optional[str] = None,
    language: Optional[str] = None,
    client: Optional[httpx.AsyncClient] = None,
) -> dict[str, Any]:
    """Transcribe customer speech via Groq Whisper."""
    api_key = _require_api_key()
    if not audio_bytes:
        raise GroqVoiceError("Audio clip is empty.", status_code=400)
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise GroqVoiceError("Audio clip is too large (max 15 MB per turn).", status_code=400)

    clean_mime, clean_name = _sniff_audio_format(audio_bytes, mime_type, filename)
    headers = {"Authorization": f"Bearer {api_key}"}

    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=30.0)
    try:
        candidates = [m for m in _stt_models() if not _is_in_cooldown(f"stt:{m}")]
        if not candidates:
            raise GroqVoiceError(
                "Server speech transcription is disabled in provider settings.",
                status_code=503,
            )
        org_blocked_count = 0
        for model in candidates:
            data: dict[str, str] = {
                "model": model,
                "response_format": "json",
                "temperature": "0.0",
            }
            if language and re.fullmatch(r"[a-z]{2}", language.strip().lower()):
                data["language"] = language.strip().lower()

            started = time.perf_counter()
            response = await http.post(
                f"{GROQ_API_BASE}/audio/transcriptions",
                headers=headers,
                data=data,
                files={"file": (clean_name, audio_bytes, clean_mime)},
            )
            elapsed_ms = int(round((time.perf_counter() - started) * 1000))

            if response.status_code == 200:
                payload = response.json()
                return {
                    "text": (payload.get("text") or "").strip(),
                    "model": model,
                    "latency_ms": elapsed_ms,
                }

            err_msg = _extract_error_message(response)
            print(
                f"[groq_voice] STT {model} ({clean_mime}, {len(audio_bytes)}B) HTTP {response.status_code}: {err_msg}",
                flush=True,
            )
            if _is_unreadable_or_short_audio(response.status_code, err_msg):
                # Treat near-empty/corrupt browser fragments silently so the call keeps listening.
                return {
                    "text": "",
                    "model": model,
                    "latency_ms": elapsed_ms,
                }
            if _is_model_unavailable(response.status_code, err_msg):
                _mark_cooldown(f"stt:{model}")
                org_blocked_count += 1
                continue
            if response.status_code == 401:
                raise GroqVoiceError("Voice service authentication failed. Please update the API key in server settings.", status_code=503)
            if response.status_code == 429:
                raise GroqVoiceError(
                    "Voice service rate limit reached. Wait a moment and try speaking again.",
                    status_code=429,
                )
            raise GroqVoiceError("Could not transcribe speech right now. Please try again.", status_code=502)

        if org_blocked_count == len(candidates):
            raise GroqVoiceError(
                "Server speech transcription is disabled in provider settings.",
                status_code=503,
            )
        raise GroqVoiceError("Speech transcription is temporarily unavailable.", status_code=502)
    except GroqVoiceError:
        raise
    except httpx.TimeoutException as exc:
        raise GroqVoiceError("Transcription timed out. Please try again.", status_code=504) from exc
    except httpx.HTTPError as exc:
        raise GroqVoiceError("Network error while transcribing speech.", status_code=502) from exc
    finally:
        if owns_client:
            await http.aclose()


def _build_voice_system_prompt(company_name: str, customer_name: str, instructions: str) -> str:
    clean_company = (company_name or "our company").strip()
    clean_customer = (customer_name or "the customer").strip()
    clean_instructions = (instructions or "Qualify the lead politely and find out their needs and timeline.").strip()
    return (
        f"You are a natural, friendly AI voice agent calling on behalf of {clean_company}.\n"
        f"You are speaking live on a voice call with {clean_customer}.\n\n"
        f"Workspace instructions:\n{clean_instructions}\n\n"
        "Speaking rules (strict):\n"
        "- Reply in 1 to 2 short, conversational sentences (under 35 words / 180 characters when possible).\n"
        "- Write plain spoken English only: no markdown, no bullets, no emojis, no asterisks, no stage directions.\n"
        "- Ask at most one clear follow-up question per turn.\n"
        "- If the caller asks to stop calling, opt out, or says goodbye after finishing, acknowledge politely "
        f"and append {END_CALL_TAG} at the very end.\n"
        "- Do not invent prices, guarantees, or policies not given in the workspace instructions."
    )


async def generate_voice_reply(
    company_name: str,
    customer_name: str,
    instructions: str,
    history: list[dict[str, str]],
    client: Optional[httpx.AsyncClient] = None,
) -> dict[str, Any]:
    """Generate the next short spoken AI reply via Groq Chat Completions."""
    api_key = _require_api_key()
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    messages: list[dict[str, str]] = [
        {
            "role": "system",
            "content": _build_voice_system_prompt(company_name, customer_name, instructions),
        }
    ]
    # Keep the latest 20 turns so token usage stays tiny on Groq's free tier.
    for item in history[-20:]:
        role = item.get("role", "").lower()
        content = (item.get("content") or "").strip()
        if not content:
            continue
        if role in ("user", "customer"):
            messages.append({"role": "user", "content": content[:1500]})
        elif role in ("assistant", "ai"):
            messages.append({"role": "assistant", "content": content[:1500]})

    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=30.0)
    try:
        candidates = [m for m in _llm_models() if not _is_in_cooldown(f"llm:{m}")] or _llm_models()
        for model in candidates:
            body: dict[str, Any] = {
                "model": model,
                "messages": messages,
                "temperature": 0.4,
                "max_tokens": 180,
            }
            if model.startswith("openai/gpt-oss"):
                body["reasoning_effort"] = "low"

            started = time.perf_counter()
            response = await http.post(
                f"{GROQ_API_BASE}/chat/completions",
                headers=headers,
                json=body,
            )
            elapsed_ms = int(round((time.perf_counter() - started) * 1000))

            if response.status_code == 200:
                payload = response.json()
                raw_content = (
                    ((payload.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                )
                end_call = END_CALL_TAG in raw_content
                reply = _clean_for_speech(raw_content)
                if not reply:
                    reply = "Sorry, could you say that one more time?"
                return {
                    "reply": reply,
                    "model": model,
                    "end_call_suggested": end_call,
                    "latency_ms": elapsed_ms,
                }

            err_msg = _extract_error_message(response)
            print(f"[groq_voice] LLM {model} HTTP {response.status_code}: {err_msg}", flush=True)
            if response.status_code == 400 and "reasoning_effort" in err_msg.lower():
                body.pop("reasoning_effort", None)
                retry = await http.post(
                    f"{GROQ_API_BASE}/chat/completions",
                    headers=headers,
                    json=body,
                )
                if retry.status_code == 200:
                    payload = retry.json()
                    raw_content = (
                        ((payload.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                    )
                    end_call = END_CALL_TAG in raw_content
                    reply = _clean_for_speech(raw_content) or "Sorry, could you say that one more time?"
                    return {
                        "reply": reply,
                        "model": model,
                        "end_call_suggested": end_call,
                        "latency_ms": int(round((time.perf_counter() - started) * 1000)),
                    }
                err_msg = _extract_error_message(retry)
                print(f"[groq_voice] LLM {model} (retry) HTTP {retry.status_code}: {err_msg}", flush=True)

            if _is_model_unavailable(response.status_code, err_msg):
                _mark_cooldown(f"llm:{model}")
                continue
            if response.status_code == 401:
                raise GroqVoiceError("Voice service authentication failed. Please update the API key in server settings.", status_code=503)
            if response.status_code == 429:
                raise GroqVoiceError(
                    "AI reply rate limit reached. Wait a few seconds and try again.",
                    status_code=429,
                )
            raise GroqVoiceError("Could not generate a reply right now. Please try again.", status_code=502)

        raise GroqVoiceError("AI assistant is temporarily unavailable.", status_code=502)
    except GroqVoiceError:
        raise
    except httpx.TimeoutException as exc:
        raise GroqVoiceError("AI response timed out. Please try again.", status_code=504) from exc
    except httpx.HTTPError as exc:
        raise GroqVoiceError("Network error while generating reply.", status_code=502) from exc
    finally:
        if owns_client:
            await http.aclose()


async def _edge_tts_synthesize(text: str, voice: str) -> Optional[bytes]:
    """Synthesize natural neural MP3 audio via edge-tts as a free high-quality fallback."""
    clean = _clean_for_speech(text)
    if not clean:
        return None
    try:
        import edge_tts
    except ImportError:
        return None

    edge_voice = EDGE_TTS_VOICE_MAP.get(voice, EDGE_TTS_VOICE_MAP[DEFAULT_TTS_VOICE])
    communicate = edge_tts.Communicate(clean, edge_voice, rate="+2%")
    buf = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio" and chunk.get("data"):
            buf.write(chunk["data"])
    data = buf.getvalue()
    return data if data else None


async def synthesize_speech(
    text: str,
    voice: Optional[str] = None,
    client: Optional[httpx.AsyncClient] = None,
) -> dict[str, Any]:
    """Synthesize natural speech: Orpheus WAV -> neural MP3 fallback -> browser fallback."""
    chosen_voice = resolve_voice(voice)
    model = _tts_model()
    chunks = _split_tts_chunks(text)

    if not chunks:
        return {
            "audio_base64": None,
            "mime_type": None,
            "voice": chosen_voice,
            "model": model,
            "tts_source": "browser_fallback",
            "tts_error": None,
            "latency_ms": 0,
        }

    started = time.perf_counter()
    orpheus_error: Optional[str] = None
    api_key = _groq_api_key()

    if api_key and not _is_in_cooldown(f"tts:{model}"):
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        owns_client = client is None
        http = client or httpx.AsyncClient(timeout=30.0)
        try:
            wav_blobs: list[bytes] = []
            failed = False
            for chunk in chunks:
                response = await http.post(
                    f"{GROQ_API_BASE}/audio/speech",
                    headers=headers,
                    json={
                        "model": model,
                        "voice": chosen_voice,
                        "input": chunk,
                        "response_format": "wav",
                    },
                )
                if response.status_code != 200:
                    orpheus_error = _extract_error_message(response)
                    print(f"[groq_voice] TTS {model} HTTP {response.status_code}: {orpheus_error}", flush=True)
                    if _is_model_unavailable(response.status_code, orpheus_error):
                        _mark_cooldown(f"tts:{model}")
                    failed = True
                    break
                wav_blobs.append(response.content)

            if not failed and wav_blobs:
                combined = _concat_wav_chunks(wav_blobs)
                return {
                    "audio_base64": base64.b64encode(combined).decode("ascii"),
                    "mime_type": "audio/wav",
                    "voice": chosen_voice,
                    "model": model,
                    "tts_source": "groq_orpheus",
                    "tts_error": None,
                    "latency_ms": int(round((time.perf_counter() - started) * 1000)),
                }
        except Exception as exc:
            orpheus_error = type(exc).__name__
        finally:
            if owns_client:
                await http.aclose()
    else:
        orpheus_error = "Voice key not configured."

    # Tier 2: Free neural MP3 voice (sounds far more natural than default browser TTS).
    try:
        neural_mp3 = await _edge_tts_synthesize(" ".join(chunks), chosen_voice)
        if neural_mp3:
            return {
                "audio_base64": base64.b64encode(neural_mp3).decode("ascii"),
                "mime_type": "audio/mpeg",
                "voice": chosen_voice,
                "model": "neural_voice",
                "tts_source": "neural_fallback",
                "tts_error": None,
                "latency_ms": int(round((time.perf_counter() - started) * 1000)),
            }
    except Exception:
        pass

    return {
        "audio_base64": None,
        "mime_type": None,
        "voice": chosen_voice,
        "model": model,
        "tts_source": "browser_fallback",
        "tts_error": orpheus_error,
        "latency_ms": int(round((time.perf_counter() - started) * 1000)),
    }


def format_transcript(history: list[dict[str, str]]) -> str:
    """Format conversation history into speaker-labeled lines expected by LangGraph."""
    lines: list[str] = []
    for turn in history:
        role = (turn.get("role") or "").strip().lower()
        content = (turn.get("content") or "").strip()
        if not content:
            continue
        speaker = "AI" if role in ("assistant", "ai") else "User"
        lines.append(f"{speaker}: {content}")
    return "\n".join(lines)
