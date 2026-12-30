# Voice AI Orchestrator

This review branch changes access control, test calls, scoring and database setup. **Use a fresh development database. Read the migration notes before using existing records.** No production migration is included.

## Run locally without provider accounts

Use Python 3.12 and Node 24. From the repository root, start the API in a virtual environment.

```sh
python -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt pytest
cd backend
python -m pytest tests -q
export JWT_SECRET="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export USE_MOCK_DB=1
export OPENAI_API_KEY="" GROQ_API_KEY="" VAPI_API_KEY=""
uvicorn main:app --host 127.0.0.1 --port 8000
```

In another terminal, from the repository root, run the frontend.

```sh
cd frontend
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm run lint
npm run build
npm run dev
```

Use http://localhost:5173. Create an account with at least 12 characters and at most 72 UTF-8 bytes in its password. Choose **New** to create an owner-only workspace. In Agent Studio choose **Test Pipeline Live** and try a labeled transcript. The in-memory DB is empty on every restart. Use a separate private test database for persistence. The API exposes an OpenAPI explorer at /docs.

## Data flow

* The React dashboard uses authenticated FastAPI requests. The WebSocket at /api/ws/leads expects the access token as its first message and acknowledges it with ready. Messages invalidate lead data. They are not streaming transcripts.
* POST /api/campaign/trigger-selected (also available as /api/campaign/trigger) accepts a company_id and an explicit customer_ids list of up to 500 IDs. Sign-in and session refresh advertise selected_campaigns and authenticated_socket. When supported, Review calls uses the current filtered directory. On older API deployments the UI requires separate confirmation for workspace-wide dialing and prevents a filtered selection from reaching the workspace route. Newly added or imported contacts are ineligible until an operator records an existing consent reference in Inspect. Use Do not call to suppress the number across the workspace. Single calls and campaigns claim eligible leads before queueing work. In-process background tasks still need durable replacement.
* The backend uses a transient Vapi assistant with an OpenAI conversation model and ElevenLabs voice. POST /api/webhooks/vapi verifies a server credential and correlates the event to a saved attempt. Each attempt captures the instructions at dispatch. A late opt-out can block a number without overwriting a newer call. If the callback lacks attempt metadata only an exact match to the latest saved provider ID is accepted. Browser WebRTC is a separate rehearsal without production lead metadata. Provider charges may apply.
* LangGraph segments labeled turns, estimates text sentiment, evaluates intent and optionally routes through a review gate before recording a decision. OpenAI has priority when configured. Groq can provide a secondary model. A decisive model result requires a quote matched to a single customer turn. Text matching verifies provenance only, not whether the quote supports the conclusion. The deterministic offline path sends positive candidates to review. Explicit no-contact decisions have no numeric score.
* Evidence scores are heuristic. The 0.60 routing threshold has no empirical calibration guarantee. Human notes and automatic reasoning are separate. Re-analysis updates the individual call log only. Historical revisions still need versioning.

## Configuration and migration

1. Pause traffic and back up data. Test restoration and the complete migration on a private staging copy first. Never grant the first registrant ownership of legacy data. Resolve each company's owner from independently verified records and set companies.owner_id to that user's string ID. Ownerless workspaces remain hidden. Review historical notifications and purge or quarantine misdirected copies under the retention policy.
2. Find and reconcile duplicate normalized emails, duplicate or missing provider call IDs including 'unknown', invalid phone numbers and old opt-outs. Normalize numbers to international format and reconcile duplicate numbers within each workspace before creating the unique company_id plus phone_number index. Populate suppressions with workspace ID, a colon and the normalized international number as _id. This list contains sensitive data. Exclude all demo contacts. The prior indexes on users.email and call_logs.vapi_call_id were nonunique. Plan a controlled unique index conversion before startup. The API fails startup on index conflicts.
3. Set a private, stable random JWT_SECRET of at least 32 bytes and arrange reauthentication. Set FRONTEND_URL to the exact browser origin. Use MONGODB_URI and DB_NAME with USE_MOCK_DB=0. Password changes revoke previous sessions. Email-only reset has been removed pending a verified recovery channel.
4. The API requires users.provider_access set to boolean true by a trusted operator for telephone calls, re-analysis, or simulations with LLM credentials present. Verify the account independently. Keep outbound and browser calling disabled until consent, suppression, spend controls and staging checks are complete. VITE_VAPI_PUBLIC_KEY is a browser credential, outside this server-side entitlement. Restrict it through the provider or leave it unset.
5. Configure an HTTPS PUBLIC_URL without /api, VAPI_API_KEY, VAPI_PHONE_NUMBER_ID, VAPI_CREDENTIAL_ID and a separate random VAPI_WEBHOOK_TOKEN. The Vapi server credential must send an Authorization header with Bearer followed by that token. Confirm the account supports this configuration with a controlled sandbox call. Set OPENAI_API_KEY or GROQ_API_KEY for optional post-call evaluation. Keep server secrets out of VITE variables. VITE_API_URL should include /api.
6. Deploy the web client and API together. The original Cloud Run script lacks the new secret bindings. Do not use it unchanged. Verify WebSocket origin, TLS, model availability, replay, early/late reports, rollback and restart recovery. Keep a maintenance page and outbound pause available. Use a known-safe recovery build if rollout fails.

Newly claimed calls and pending evaluations older than one hour are marked for review on startup and every five minutes. No automatic retries are attempted. This cannot recover lost dispatch requests or missed events. Unresolved release blockers include independent consent verification, automated local calling hours, durable worker delivery, provider testing, privacy controls, rate limits and production calibration. This branch is intended for review and local testing.
