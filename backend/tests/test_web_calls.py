import asyncio
import base64
import io
import wave
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

import access
import agent
import database
import groq_voice
import main


def _make_wav(duration_frames: int = 80, framerate: int = 8000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(framerate)
        w.writeframes(b"\x00\x00" * duration_frames)
    return buf.getvalue()


@pytest.fixture
def web_lab():
    from mongomock_motor import AsyncMongoMockClient

    db = AsyncMongoMockClient().web_lab
    with (
        patch.object(main, "db", db),
        patch.object(database, "db", db),
        patch.object(access, "db", db),
        patch.object(agent, "db", db),
        TestClient(main.app) as client,
    ):
        def register(name):
            res = client.post(
                "/api/auth/register",
                json={"full_name": name, "email": f"{name}@example.org", "password": "local example only"},
            )
            assert res.status_code == 200, res.text
            return {"Authorization": "Bearer " + res.json()["access_token"]}

        owner, other = register("Owner"), register("Other")
        cid = client.post(
            "/api/companies",
            headers=owner,
            json={"name": "Dream Homes", "instructions": "Qualify buyers looking in the next 3 months."},
        ).json()["company"]["_id"]
        lead = client.post(
            "/api/customers",
            headers=owner,
            json={"company_id": cid, "name": "Priya Patel", "phone_number": "+919876543210"},
        ).json()["_id"]
        yield client, db, owner, other, cid, lead


def test_clean_and_chunk_tts_respects_orpheus_limit():
    raw = (
        "<think>internal note</think> **Hello!** This is a longer spoken reply designed to test "
        "chunking cleanly across sentence boundaries. We want every single chunk sent to Groq Orpheus "
        "to stay safely under two hundred characters so requests never fail! [END_CALL]"
    )
    cleaned = groq_voice._clean_for_speech(raw)
    assert "<think>" not in cleaned
    assert "[END_CALL]" not in cleaned
    assert "**" not in cleaned
    chunks = groq_voice._split_tts_chunks(raw)
    assert len(chunks) >= 2
    assert all(len(c) <= groq_voice.MAX_TTS_CHUNK_CHARS for c in chunks)


def test_concat_wav_chunks_round_trips():
    wav_a = _make_wav(100)
    wav_b = _make_wav(150)
    merged = groq_voice._concat_wav_chunks([wav_a, wav_b])
    with wave.open(io.BytesIO(merged), "rb") as reader:
        assert reader.getnframes() == 250
        assert reader.getframerate() == 8000


def test_sniff_audio_format_and_short_audio_guard():
    wav_bytes = _make_wav(100)
    assert groq_voice._sniff_audio_format(wav_bytes, "audio/webm", "turn.webm") == ("audio/wav", "turn.wav")
    assert groq_voice._sniff_audio_format(b"\x1a\x45\xdf\xa3" + b"\x00" * 16, "application/octet-stream", None) == ("audio/webm", "turn.webm")
    assert groq_voice._sniff_audio_format(b"OggS" + b"\x00" * 16, "audio/webm", None) == ("audio/ogg", "turn.ogg")
    assert groq_voice._sniff_audio_format(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8, "audio/webm", None) == ("audio/mp4", "turn.mp4")
    assert groq_voice._is_unreadable_or_short_audio(400, "could not process file - is it a valid media file?") is True
    assert groq_voice._is_unreadable_or_short_audio(400, "Audio file is too short.") is True
    assert groq_voice._is_unreadable_or_short_audio(500, "server error") is False
    assert groq_voice._is_model_unavailable(403, "The model `whisper-large-v3-turbo` is blocked at the organization level.") is True
    assert groq_voice._is_model_unavailable(400, "The model `canopylabs/orpheus-v1-english` requires terms acceptance.") is True
    groq_voice._mark_cooldown("stt:test-cooldown", 60)
    assert groq_voice._is_in_cooldown("stt:test-cooldown") is True
    groq_voice._model_cooldown_until.pop("stt:test-cooldown", None)


def test_web_call_status_auth_and_no_secret_leak(web_lab):
    client, _, owner, *_ = web_lab
    assert client.get("/api/web-calls/status").status_code == 401
    res = client.get("/api/web-calls/status", headers=owner)
    assert res.status_code == 200
    body = res.json()
    assert body["configured"] is False
    assert body["provider"] == "groq"
    assert "api_key" not in body
    assert "hannah" in body["available_voices"]


def test_web_call_start_turn_and_tenant_isolation(web_lab):
    client, _, owner, other, cid, lead = web_lab
    assert client.post("/api/web-calls/start", headers=other, json={"company_id": cid}).status_code == 404
    assert client.post("/api/web-calls/start", headers=owner, json={"company_id": cid}).status_code == 503

    fake_wav = base64.b64encode(_make_wav()).decode("ascii")
    mock_tts = {
        "audio_base64": fake_wav,
        "mime_type": "audio/wav",
        "voice": "hannah",
        "model": "canopylabs/orpheus-v1-english",
        "tts_source": "groq_orpheus",
        "tts_error": None,
        "latency_ms": 110,
    }
    mock_stt = {"text": "Yes, I want to buy a house next month.", "model": "whisper-large-v3-turbo", "latency_ms": 180}
    mock_llm = {
        "reply": "Great! What budget range and neighborhood are you targeting?",
        "model": "openai/gpt-oss-20b",
        "end_call_suggested": False,
        "latency_ms": 220,
    }

    with (
        patch.dict("os.environ", {"GROQ_API_KEY": "test-placeholder"}),
        patch.object(main, "synthesize_speech", AsyncMock(return_value=mock_tts)),
        patch.object(main, "transcribe_audio", AsyncMock(return_value=mock_stt)),
        patch.object(main, "generate_voice_reply", AsyncMock(return_value=mock_llm)),
    ):
        started = client.post(
            "/api/web-calls/start",
            headers=owner,
            json={"company_id": cid, "customer_id": lead, "voice": "hannah"},
        )
        assert started.status_code == 200, started.text
        start_data = started.json()
        assert start_data["tts_source"] == "groq_orpheus"
        assert "Priya" in start_data["first_message"]

        turn = client.post(
            "/api/web-calls/turn",
            headers=owner,
            json={
                "company_id": cid,
                "customer_id": lead,
                "session_id": start_data["session_id"],
                "audio_base64": fake_wav,
                "mime_type": "audio/wav",
                "history": [{"role": "assistant", "content": start_data["first_message"]}],
            },
        )
        assert turn.status_code == 200, turn.text
        turn_data = turn.json()
        assert turn_data["user_text"] == mock_stt["text"]
        assert turn_data["reply"] == mock_llm["reply"]
        assert turn_data["audio_base64"] == fake_wav
        assert turn_data["opt_out_detected"] is False
        assert turn_data["latency_ms"]["stt"] == 180
        assert turn_data["latency_ms"]["llm"] == 220
        assert turn_data["latency_ms"]["tts"] == 110


def test_web_call_turn_empty_audio_and_opt_out(web_lab):
    client, _, owner, _, cid, lead = web_lab
    fake_wav = base64.b64encode(_make_wav()).decode("ascii")
    mock_tts = {
        "audio_base64": None,
        "mime_type": None,
        "voice": "hannah",
        "model": "canopylabs/orpheus-v1-english",
        "tts_source": "browser_fallback",
        "tts_error": "Rate limit",
        "latency_ms": 40,
    }

    with (
        patch.object(main, "transcribe_audio", AsyncMock(return_value={"text": "", "model": "whisper-large-v3-turbo", "latency_ms": 90})),
        patch.object(main, "generate_voice_reply", AsyncMock(return_value={"reply": "Understood, goodbye.", "model": "openai/gpt-oss-20b", "end_call_suggested": True, "latency_ms": 120})),
        patch.object(main, "synthesize_speech", AsyncMock(return_value=mock_tts)),
    ):
        empty = client.post(
            "/api/web-calls/turn",
            headers=owner,
            json={"company_id": cid, "customer_id": lead, "audio_base64": fake_wav, "mime_type": "audio/wav"},
        )
        assert empty.status_code == 200
        assert empty.json()["heard_nothing"] is True

        opt_out = client.post(
            "/api/web-calls/turn",
            headers=owner,
            json={"company_id": cid, "customer_id": lead, "user_text": "Please do not call me again."},
        )
        assert opt_out.status_code == 200
        data = opt_out.json()
        assert data["opt_out_detected"] is True
        assert data["end_call_suggested"] is True
        assert data["tts_source"] == "browser_fallback"


def test_web_call_complete_dry_run_and_save_to_crm(web_lab):
    client, db, owner, _, cid, lead = web_lab
    history = [
        {"role": "assistant", "content": "Hi Priya, are you looking to buy soon?"},
        {"role": "user", "content": "No thanks, please don't call me again."},
    ]

    dry = client.post(
        "/api/web-calls/complete",
        headers=owner,
        json={"company_id": cid, "customer_id": lead, "save_to_crm": False, "history": history},
    )
    assert dry.status_code == 200, dry.text
    assert dry.json()["saved"] is False
    assert dry.json()["evaluation"]["status_outcome"] == "NOT_INTERESTED"
    assert asyncio.run(db.call_logs.count_documents({})) == 0

    saved = client.post(
        "/api/web-calls/complete",
        headers=owner,
        json={
            "company_id": cid,
            "customer_id": lead,
            "session_id": "demo-session-1",
            "duration_seconds": 28,
            "save_to_crm": True,
            "history": history,
        },
    )
    assert saved.status_code == 200, saved.text
    saved_data = saved.json()
    assert saved_data["saved"] is True
    assert saved_data["evaluation"]["status_outcome"] == "NOT_INTERESTED"
    logs = client.get(f"/api/call-logs/{cid}", headers=owner).json()["call_logs"]
    assert len(logs) == 1
    assert logs[0]["source"] == "web_call"
    assert logs[0]["duration_seconds"] == 28
    assert logs[0]["outcome"] == "NOT_INTERESTED"

    # Opt-out must flag do_not_call on the customer record
    customer = asyncio.run(db.customers.find_one({}))
    assert customer["do_not_call"] is True

    # Duplicate session ID must not insert a second call log
    dup = client.post(
        "/api/web-calls/complete",
        headers=owner,
        json={"company_id": cid, "customer_id": lead, "session_id": "demo-session-1", "save_to_crm": True, "history": history},
    )
    assert dup.status_code == 200
    assert dup.json().get("duplicate") is True
    assert asyncio.run(db.call_logs.count_documents({})) == 1
