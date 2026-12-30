# Production Migration & Deployment Guide

> **Important:** The `653bbb1` hardening release introduced strict multi-tenant ownership, signed Vapi webhooks, session revocation, consent tracking, and unique MongoDB indexes. Run this checklist before deploying the updated backend against an existing MongoDB Atlas database.

## 1. Run the Read-Only Preflight Check

Before updating Render or creating unique indexes, run the read-only preflight audit (it never modifies data and never prints secret values):

```sh
python backend/preflight_check.py "mongodb+srv://<username>:<password>@<cluster>/"
```

Resolve every `[FAIL]` item before booting the new API container.

## 2. Database Preparation (Stage First)

Pause outbound traffic, back up Atlas, and test restoration plus migration on a private staging copy first.

1. **Workspace ownership (`companies.owner_id`)**: Never grant the first registrant ownership of legacy data. Assign each workspace's `owner_id` to its verified user's string `_id`. Ownerless workspaces remain hidden.
2. **Legacy notifications**: Review historical `notifications` lacking `company_id` and purge or quarantine misdirected copies under your retention policy.
3. **Unique emails (`users.email`)**: Reconcile any duplicate normalized (lowercased) email addresses before creating the unique index.
4. **Unique contacts (`customers`)**: Normalize phone numbers to E.164 format (`+[1-9][0-9]{6,14}`) and resolve duplicate `(company_id, phone_number)` pairs within each workspace.
5. **Suppression list (`suppressions`)**: Populate `_id` as `<company_id>:<normalized_e164_phone>` for all prior opt-outs. Exclude demo contacts.
6. **Unique call IDs (`call_logs.vapi_call_id`)**: Reconcile duplicate, missing, or `'unknown'` provider call IDs before startup.
7. **Controlled index conversion**: Prior indexes on `users.email` and `call_logs.vapi_call_id` were non-unique. Drop/recreate them in a controlled window before startup — `ensure_indexes()` intentionally fails startup on index conflicts.

## 3. Required Backend Environment Variables

Set these in Render (or your container host). Never put private secrets in `VITE_*` variables:

| Variable | Requirement |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `DB_NAME` | Database name (default: `krid_ai_db`) |
| `USE_MOCK_DB` | `0` in production (`1` is in-memory local testing only) |
| `JWT_SECRET` | Private stable random string, **at least 32 bytes** (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `FRONTEND_URL` | Exact browser origin without trailing slash (e.g. `https://voice-ai-orchestrator.vercel.app`) |
| `PUBLIC_URL` | HTTPS backend URL **without** `/api` (e.g. `https://voice-ai-orchestrator.onrender.com`) |
| `VAPI_API_KEY` | Vapi private API key |
| `VAPI_PHONE_NUMBER_ID` | Vapi outbound phone number ID |
| `VAPI_CREDENTIAL_ID` | Vapi server credential ID sending `Authorization: Bearer <VAPI_WEBHOOK_TOKEN>` |
| `VAPI_WEBHOOK_TOKEN` | Separate random string, **at least 32 characters** |
| `OPENAI_API_KEY` / `GROQ_API_KEY` | Optional post-call LLM evaluation keys (OpenAI takes priority when both are set) |

## 4. Provider Entitlement (`users.provider_access`)

Outbound calls, single-lead dials, call re-analysis, and LLM-backed dry-run simulations require `users.provider_access` to be boolean `true` on approved operator accounts. Flip this only for verified accounts in MongoDB Atlas.

Note that `VITE_VAPI_PUBLIC_KEY` is a client-side browser key outside this server-side entitlement — restrict it in Vapi or leave it unset.

## 5. Rollout Verification & Open Release Blockers

- Deploy the web client (`VITE_API_URL` including `/api`) and API together. `deploy.sh` (legacy Cloud Run script) lacks the new secret bindings and should not be used unchanged.
- Confirm: WebSocket origin handshake (`ready` after sending JWT), TLS, model availability, webhook replay deduplication (`duplicate_ignored`), early/late callbacks, rollback plan, and restart recovery.
- Newly claimed calls and `PENDING_EVALUATION` logs older than 1 hour are marked `NEEDS_REVIEW` on startup and every 5 minutes without automatic redialing.
- Remaining items to address before high-volume regulated production calling: independent consent verification, automated local calling-hour enforcement, durable worker queue replacing in-process `BackgroundTasks`, verified password-recovery email/OTP channel, rate limiting, and empirical score calibration.
