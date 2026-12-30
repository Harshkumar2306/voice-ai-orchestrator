"""Read-only production preflight check for env vars and MongoDB unique index readiness.

Usage:
    python backend/preflight_check.py
    python backend/preflight_check.py "mongodb+srv://<user>:<password>@<cluster>/"

Never modifies the database and never prints secret values.
"""
import asyncio
import os
import re
import sys
from collections import Counter

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient

E164_RE = re.compile(r"^\+[1-9][0-9]{6,14}$")


def _status(level: str, label: str, detail: str) -> None:
    print(f"[{level:4s}] {label}: {detail}")


def check_env() -> int:
    issues = 0
    jwt_secret = os.getenv("JWT_SECRET", "")
    if len(jwt_secret.encode("utf-8")) >= 32:
        _status("PASS", "JWT_SECRET", f"set ({len(jwt_secret.encode('utf-8'))} bytes)")
    else:
        _status("FAIL", "JWT_SECRET", "missing or shorter than 32 bytes (startup will fail)")
        issues += 1

    frontend_url = os.getenv("FRONTEND_URL", "")
    if frontend_url.startswith(("http://", "https://")) and "*" not in frontend_url:
        _status("PASS", "FRONTEND_URL", frontend_url)
    else:
        _status("FAIL", "FRONTEND_URL", "must be exact browser origin (e.g. https://voice-ai-orchestrator.vercel.app)")
        issues += 1

    public_url = os.getenv("PUBLIC_URL", "")
    if public_url.startswith("https://") and not public_url.rstrip("/").endswith("/api"):
        _status("PASS", "PUBLIC_URL", public_url.rstrip("/"))
    else:
        _status("WARN", "PUBLIC_URL", "should be HTTPS without trailing /api before enabling outbound dialing")

    webhook_token = os.getenv("VAPI_WEBHOOK_TOKEN", "")
    if len(webhook_token) >= 32:
        _status("PASS", "VAPI_WEBHOOK_TOKEN", f"set ({len(webhook_token)} chars)")
    else:
        _status("WARN", "VAPI_WEBHOOK_TOKEN", "missing or < 32 chars (webhooks will return 401)")

    for key in ("VAPI_API_KEY", "VAPI_PHONE_NUMBER_ID", "VAPI_CREDENTIAL_ID"):
        if os.getenv(key):
            _status("PASS", key, "configured")
        else:
            _status("WARN", key, "not set (outbound dialing disabled)")

    if os.getenv("OPENAI_API_KEY") or os.getenv("GROQ_API_KEY"):
        providers = [p for p in ("OPENAI_API_KEY", "GROQ_API_KEY") if os.getenv(p)]
        _status("PASS", "LLM_KEYS", f"configured: {', '.join(providers)}")
    else:
        _status("WARN", "LLM_KEYS", "none set (offline triage sends positive leads to NEEDS_REVIEW)")

    if os.getenv("USE_MOCK_DB") == "1":
        _status("WARN", "USE_MOCK_DB", "set to 1 (in-memory only; use 0 in production)")
    return issues


async def check_database(uri: str, db_name: str) -> int:
    issues = 0
    client = AsyncIOMotorClient(uri, serverSelectionTimeoutMS=8000, connectTimeoutMS=8000)
    try:
        await client.admin.command("ping")
        db = client[db_name]
        _status("PASS", "MONGODB", f"connected to db '{db_name}'")

        # 1. Workspaces missing owner_id
        ownerless = await db.companies.count_documents(
            {"$or": [{"owner_id": {"$exists": False}}, {"owner_id": None}, {"owner_id": ""}]}
        )
        if ownerless:
            _status("FAIL", "companies.owner_id", f"{ownerless} workspace(s) lack owner_id (will be hidden)")
            issues += 1
        else:
            _status("PASS", "companies.owner_id", "all workspaces have owner_id")

        # 2. Users: duplicate normalized emails & provider_access flag
        users = await db.users.find({}, {"email": 1, "provider_access": 1}).to_list(None)
        email_counts = Counter((u.get("email") or "").strip().lower() for u in users)
        dup_emails = sum(1 for email, n in email_counts.items() if not email or n > 1)
        if dup_emails:
            _status("FAIL", "users.email", f"{dup_emails} missing or duplicate normalized email group(s)")
            issues += 1
        else:
            _status("PASS", "users.email", f"{len(users)} unique normalized email(s)")

        unapproved = sum(1 for u in users if u.get("provider_access") is not True)
        if unapproved:
            _status("WARN", "users.provider_access", f"{unapproved}/{len(users)} account(s) lack provider_access=true")
        else:
            _status("PASS", "users.provider_access", "all accounts approved")

        # 3. Customers: duplicate (company_id, phone_number) & invalid E.164
        customers = await db.customers.find({}, {"company_id": 1, "phone_number": 1}).to_list(None)
        pair_counts = Counter((c.get("company_id"), c.get("phone_number")) for c in customers)
        dup_pairs = sum(1 for _, n in pair_counts.items() if n > 1)
        bad_phones = sum(
            1 for c in customers
            if not E164_RE.fullmatch(re.sub(r"[\s\-().]", "", str(c.get("phone_number") or "")))
        )
        if dup_pairs:
            _status("FAIL", "customers.unique_phone", f"{dup_pairs} duplicate (company_id, phone_number) group(s)")
            issues += 1
        else:
            _status("PASS", "customers.unique_phone", f"{len(customers)} unique contact pair(s)")
        if bad_phones:
            _status("WARN", "customers.phone_format", f"{bad_phones} non-E.164 phone number(s)")

        # 4. Call logs: missing, 'unknown', or duplicate vapi_call_id
        logs = await db.call_logs.find({}, {"vapi_call_id": 1}).to_list(None)
        call_id_counts = Counter(log.get("vapi_call_id") for log in logs)
        bad_call_ids = sum(
            1 for cid, n in call_id_counts.items() if not cid or cid == "unknown" or n > 1
        )
        if bad_call_ids:
            _status("FAIL", "call_logs.vapi_call_id", f"{bad_call_ids} missing/'unknown'/duplicate call ID group(s)")
            issues += 1
        else:
            _status("PASS", "call_logs.vapi_call_id", f"{len(logs)} unique call ID(s)")

        # 5. Legacy notifications missing company_id
        legacy_notifs = await db.notifications.count_documents({"company_id": {"$exists": False}})
        if legacy_notifs:
            _status("WARN", "notifications.company_id", f"{legacy_notifs} legacy notification(s) will be hidden")
        else:
            _status("PASS", "notifications.company_id", "no legacy notifications")
    finally:
        client.close()
    return issues


async def main() -> int:
    load_dotenv()
    load_dotenv("backend/.env")
    print("=== Voice AI Orchestrator Production Preflight ===")
    issues = check_env()
    uri = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else os.getenv("MONGODB_URI", "")
    db_name = os.getenv("DB_NAME", "krid_ai_db")
    if uri and os.getenv("USE_MOCK_DB") != "1":
        print("\n--- MongoDB Atlas Read-Only Readiness ---")
        issues += await check_database(uri, db_name)
    else:
        _status("WARN", "MONGODB", "pass MONGODB_URI env or CLI arg to check Atlas index readiness")
    print(f"\nPreflight complete: {issues} blocker(s).")
    return 1 if issues else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
