# Voice AI Orchestrator

Multi-tenant outbound voice qualification and evaluation platform built with **FastAPI, LangGraph, MongoDB, Vapi AI, WebSockets, React 19, Vite, and Tailwind CSS v4**.

Manage owner-isolated workspaces, author dynamic voice agent system prompts, review consent and do-not-call suppressions before dialing, ingest authenticated Vapi callbacks, and inspect every conversation through a grounded **5-node LangGraph forensic pipeline**.

> **Deploying to an existing database?** Read [MIGRATION.md](MIGRATION.md) and run `python backend/preflight_check.py` before switching production traffic.

---

## Live Links
- **Frontend:** [voice-ai-orchestrator.vercel.app](https://voice-ai-orchestrator.vercel.app/)
- **Backend API:** [voice-ai-orchestrator.onrender.com](https://voice-ai-orchestrator.onrender.com) (`GET /api/health`)
- **API Explorer (local/dev):** `http://localhost:8000/docs`

---

## Architecture

```mermaid
flowchart LR
    UI["React SPA (Vercel)"] -->|"Bearer JWT + REST"| API["FastAPI (Render)"]
    UI <-->|"JWT-authenticated WS (/api/ws/leads)"| API
    API -->|"Claim + Attempt Snapshot"| DB[("MongoDB Atlas")]
    API -->|"Transient Assistant + Credential"| VAPI["Vapi AI Telephony"]
    VAPI -->|"Signed Bearer Callback (/api/webhooks/vapi)"| API
    API -->|"Background Task"| LG["5-Node LangGraph Pipeline"]
    LG --> DB
```

### 5-Node Grounded LangGraph Pipeline (`backend/agent.py`)
1. **`ingest_and_segment`**: Loads pinned attempt/workspace criteria and isolates customer-only turns from AI script speech (never falling back to unlabeled transcripts or summaries). Detects voicemails and unanswered calls.
2. **`sentiment_analysis`**: Computes customer-only polarity (`-1.0` to `+1.0`), tone descriptor, and opening-vs-closing trajectory (`WARMING` / `STEADY` / `COOLING`).
3. **`evaluate`**: Checks explicit no-contact requests first (`confidence_score: null`, `confidence_tier: "POLICY"`). Otherwise validates strict LLM JSON (`Prediction`) against the workspace rubric, extracts CRM insights, and checks a **verified verbatim customer quote** (`verified_quote`) from a single customer turn. Offline keyword rules never auto-qualify.
4. **`confidence_check` (Conditional HITL Gate)**: Routes low scores (`< 0.60`), missing verified quotes, sentiment contradictions, voicemails, hesitation, and offline positive candidates to `NEEDS_REVIEW`.
5. **`state_update`**: Writes evaluation results to `call_logs` and updates `customers` only for the matching active `CALL_INITIATED` call, keeping `ai_reasoning` separate from operator `review_notes`.

### Key Reliability & Security Features
- **Owner-only multi-tenant isolation** (`backend/access.py`) with `session_version` revocation on password changes and 12-character minimum passwords.
- **Consent & workspace-wide suppression**: Imported leads require a consent reference before dialing; `Do not call` blocks the normalized E.164 number across future imports and calls via `db.suppressions`.
- **Idempotent webhooks & attempt tracking**: Outbound calls pin prompt snapshots in `db.attempts`; callbacks verify `VAPI_WEBHOOK_TOKEN`, correlate `attempt_id` + `provider_id`, deduplicate `vapi_call_id`, and handle late opt-outs without overwriting newer active calls.
- **Selected-audience campaign dispatch**: `POST /api/campaign/trigger-selected` requires an explicit `customer_ids` list (up to 500 IDs), with UI capability checks for older API deployments.
- **Stale claim recovery**: Startup and a 5-minute loop mark hour-old `CALL_INITIATED` leads and `PENDING_EVALUATION` logs as `NEEDS_REVIEW` without auto-redialing.
- **Lean, responsive UI**: Light & Obsidian Dark themes, lazy-loaded `@vapi-ai/web` rehearsal widget (isolated from production lead metadata), interactive **Test Pipeline Live** dry-run sandbox, and CSV export with formula-injection protection.

---

## Local Development (Offline / No Provider Keys Required)

Use **Python 3.12** and **Node 24**.

### 1. Backend
```sh
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt pytest

cd backend
python -m pytest tests -q

export JWT_SECRET="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export USE_MOCK_DB=1
export OPENAI_API_KEY="" GROQ_API_KEY="" VAPI_API_KEY=""
uvicorn main:app --host 127.0.0.1 --port 8000
```

### 2. Frontend
```sh
cd frontend
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm run lint
npm run build
npm run dev
```

Open `http://localhost:5173`, register an account (12–72 UTF-8 byte password), create a workspace with **New**, and test transcripts in **Agent Studio → Test Pipeline Live**. Note that `USE_MOCK_DB=1` starts empty on every restart.

---

## API Overview

| Method | Endpoint | Purpose | Auth |
|---|---|---|---|
| `GET` | `/api/health` | Health probe | Public |
| `POST` | `/api/auth/register` / `login` | Account registration & JWT sign-in (with `capabilities`) | Public |
| `GET` | `/api/auth/me` | Active session & capabilities | Bearer |
| `PUT` | `/api/auth/me/settings` / `password` | Update preferences or change password (revokes old sessions) | Bearer |
| `GET` / `POST` | `/api/companies` | List or create owner-scoped workspaces | Bearer |
| `PUT` | `/api/companies/{id}/instructions` | Update tenant AI agent system prompt | Bearer |
| `GET` / `POST` | `/api/customers/{company_id}` / `/api/customers` | List or add E.164 contacts | Bearer |
| `POST` | `/api/customers/bulk` | Atomic batch import (max 500, rejects duplicates/suppressed) | Bearer |
| `PATCH` / `DELETE` | `/api/customers/{id}/status` / `/api/customers/{id}` | Human-in-the-loop review or delete | Bearer |
| `PUT` | `/api/customers/{id}/call-permission` | Record consent reference or block (`Do not call`) | Bearer |
| `GET` | `/api/customers/{company_id}/export` | Stream formula-safe CSV export | Bearer |
| `POST` | `/api/campaign/trigger-selected` | Dial explicit permitted `customer_ids` (alias: `/trigger`) | Bearer + `provider_access` |
| `POST` | `/api/customers/{id}/call` | Claim and dial one eligible lead | Bearer + `provider_access` |
| `GET` | `/api/call-logs/{company_id}` | List workspace call logs & forensic evidence | Bearer |
| `POST` | `/api/call-logs/{log_id}/re-evaluate` | Re-run LangGraph on one call log (never overrides lead) | Bearer + `provider_access` |
| `POST` | `/api/agent/simulate` | Dry-run LangGraph evaluation (`dry_run=True`) | Bearer (`provider_access` if LLM key set) |
| `GET` | `/api/analytics/{company_id}` | Aggregate lead, sentiment & evidence metrics | Bearer |
| `GET` / `PUT` | `/api/notifications`, `/read-all`, `/{id}/read` | Workspace-scoped notifications | Bearer |
| `POST` | `/api/webhooks/vapi` | Authenticated Vapi callback ingestion | `VAPI_WEBHOOK_TOKEN` |
| `WS` | `/api/ws/leads` | JWT-authenticated invalidation socket (first msg = JWT, ack = `ready`) | Bearer (WS msg) |

---

## Checks & CI
GitHub Actions ([.github/workflows/checks.yml](.github/workflows/checks.yml)) runs on every push and PR:
- **API**: `pytest tests -q` (Python 3.12)
- **Frontend**: `npm ci`, `npm run lint`, and `npm run build` (Node 24)

## License
[MIT](LICENSE)
