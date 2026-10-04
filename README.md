# 🚀 Multi-Tenant Agentic Voice AI Orchestrator (Vocalize AI / Krid AI)

An enterprise-grade, cloud-native SaaS platform designed for multi-tenant organizations (real estate agencies, mortgage lenders, B2B SaaS) to automate outbound voice qualification, in-browser WebRTC call testing, real-time transcript streaming, and agentic lead evaluation.

Built using **FastAPI, LangGraph, MongoDB, Vapi AI, WebRTC, WebSockets, and React 18 + Tailwind CSS**.

---

## 🌟 Live Production Links
- 🌐 **Frontend App:** [voice-ai-orchestrator.vercel.app](https://voice-ai-orchestrator.vercel.app/)
- ⚙️ **Backend REST API:** [voice-ai-orchestrator.onrender.com](https://voice-ai-orchestrator.onrender.com)
- 📡 **WebSocket Stream:** `wss://voice-ai-orchestrator.onrender.com/api/ws/leads`
- 📹 **Demo Walkthrough Video:** [Google Drive Demo Link](https://drive.google.com/file/d/1PUZsjYbXhfiW3QRTQrSBHKbsuvD9ynGs/view?usp=sharing)

---

## 🏗️ System Architecture & Reactive Data Flow

```mermaid
flowchart TD
    subgraph CLIENT [Frontend (Vercel CDN - React 18 / Vite)]
        DASH[Dashboard & Lead Directory]
        CALL_UI[WebRTC In-Browser Calling]
        WS_SUB[WebSocket Live Subscriber]
    end

    subgraph BACKEND [Backend (Render - FastAPI / Python 3.12)]
        ROUTER[FastAPI REST Router]
        AUTH[JWT & Bcrypt Auth Middleware]
        WS_HUB[ConnectionManager WebSocket Hub]
        VAPI_CLI[Vapi Outbound Dispatcher]
        WH_REC[Webhook Ingestion Receiver]
    end

    subgraph AGENTIC [Agentic Brain (LangGraph 4-Node DAG)]
        N1[1. Sentiment Analysis Node]
        N2[2. Lead Intent Evaluation Node]
        N3[3. Confidence Gate / HITL Check]
        N4[4. State Reducer & DB Persister]
        N1 --> N2
        N2 -->|Score < 0.60| N3
        N2 -->|Score >= 0.60| N4
        N3 --> N4
    end

    subgraph TELEPHONY [Telephony & Audio Layer (Vapi)]
        VAPI_CORE[Vapi Telephony Engine]
        TTS_STT[Deepgram Nova-2 + Cartesia Sonic]
        PHONE[📱 Prospect Cell Phone / PSTN]
    end

    subgraph DATABASE [Persistence (MongoDB Atlas)]
        M_TENANTS[(Companies / Tenant Spaces)]
        M_LEADS[(Customers / Lead Directory)]
        M_LOGS[(Call Transcripts & Metrics)]
        M_USERS[(User Credentials)]
    end

    %% Flows
    DASH -->|POST /api/campaign/trigger| ROUTER
    CALL_UI <-->|WebRTC Audio Stream| VAPI_CORE
    ROUTER -->|Async HTTP Dispatch| VAPI_CLI
    VAPI_CLI -->|Outbound SIP Call| VAPI_CORE
    VAPI_CORE -->|Ring Phone| PHONE
    VAPI_CORE -->|POST end-of-call-report| WH_REC
    WH_REC -->|Background Task| N1
    N4 -->|Persist Lead & Call Log| DATABASE
    N4 -->|Emit lead_updated event| WS_HUB
    WS_HUB -->|Live Push| WS_SUB
    WS_SUB -->|State Mutation| DASH
```

---

## 💎 Core Differentiators & Advanced Features

### 1. Multi-Tenant Dynamic Prompt Ingestion
- Supports complete multi-tenant isolation (*Dream Homes Realty*, *Apex Lending*, *SaaS Outbound*).
- System prompts are stored per tenant and dynamically injected into Vapi's assistant payload at the exact second of dial.
- Built-in prompt template selector in the dashboard (*Real Estate*, *Mortgage*, *B2B SaaS*) with real-time character & line counting.

### 2. Autonomous LangGraph Decision Engine (`backend/agent.py`)
Rather than relying on a single unpredictable prompt, the backend executes a stateful 4-node LangGraph Directed Acyclic Graph (DAG):
1. **🎭 Sentiment Node:** Evaluates emotional tone independently from lead qualification (`POSITIVE`, `NEUTRAL`, `NEGATIVE`).
2. **🧠 Intent Evaluation Node:** Binds to a strict Pydantic model (`EvaluationResult`) using Groq `llama-3.3-70b-versatile` with sub-second token streaming.
3. **⚖️ Confidence Routing Edge:** If `confidence_score < 0.60`, conditionally routes the lead to Human-in-the-Loop review (`NEEDS_REVIEW`). If `confidence_score >= 0.60`, auto-approves as `QUALIFIED` or `NOT_INTERESTED`.
4. **📝 State Update Node:** Persists outcomes to MongoDB, updates call logs, and triggers WebSocket events.

### 3. Triple-Layer Resilience & Fallback Engine
Guarantees 100% operational uptime even during external LLM outages:
- **Layer 1 (Primary):** Groq `llama-3.3-70b-versatile` running LangChain structured output binding.
- **Layer 2 (Secondary):** Direct JSON extraction prompt parsed via regular expression heuristics (`re.search(r'\{.*\}', text, re.DOTALL)`).
- **Layer 3 (Deterministic Safety Net):** Zero-dependency domain heuristic intent classifier that inspects buying signals (e.g. *buy, acres, budget, price, appointment* $\rightarrow$ `QUALIFIED`; *stop calling, not interested* $\rightarrow$ `NOT_INTERESTED`).

### 4. Zero-Latency WebSockets
- Persistent `ws://` / `wss://` WebSocket stream (`/api/ws/leads`).
- When a call ends and LangGraph evaluates the lead, the backend immediately broadcasts a lightweight event.
- Connected browsers update status badges, metrics, and call logs instantly without polling or manual refreshes.

### 5. In-Browser WebRTC Audio Testing
- Integrated `@vapi-ai/web` SDK lets recruiters and sales managers test AI voice prompts directly from their laptop microphone with zero telecom minutes consumed.

### 6. Modern SaaS Design System (Linear / Stripe Standard)
- Cyan/blue glassmorphism theme with clean `font-semibold` and `font-medium` typography.
- Clamped desktop viewport (`h-screen overflow-hidden`) with native desktop feel.
- Responsive mobile sliding drawer and floating bottom dock for thumb-friendly mobile navigation.
- Automatic mobile card view replacing horizontal data tables on small screens.
- Interactive animated `PipelineVisualizer` displaying the 4-node LangGraph execution graph.
- 1-click CSV lead export and 1-click call transcript copy.

---

## 🛠️ Tech Stack Overview

| Domain | Technology | Key Capabilities |
|---|---|---|
| **Backend** | Python 3.12, FastAPI, Uvicorn, Starlette | Async I/O event loop, WebSockets, background tasks |
| **Agentic AI** | LangGraph, LangChain, Groq (`llama-3.3-70b-versatile`) | Stateful graph execution, structured Pydantic outputs |
| **Telephony** | Vapi REST API, Deepgram Nova-2, Cartesia Sonic | Outbound PSTN calling, streaming STT/TTS |
| **Frontend** | React 18, Vite, Tailwind CSS v4, Lucide Icons | Responsive glassmorphism UI, WebSockets, WebRTC |
| **Database** | MongoDB Atlas, Motor (AsyncIO), Mongomock | Flexible BSON schemas, automatic in-memory fallback |
| **Security** | Passlib (Bcrypt), PyJWT | Salted password hashing, stateless JWT authorization |
| **Deployment** | Vercel (Frontend CDN), Render (Backend Container) | Continuous deployment, automated branch sync |

---

## 🚀 Local Development Quickstart

### Prerequisites
- Python 3.11+
- Node.js 18+
- Free MongoDB Atlas URI or local MongoDB

### 1. Configure Environment Variables
Create `.env` in the root or `backend/` directory:
```env
MONGODB_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/krid_ai_db?retryWrites=true&w=majority
GROQ_API_KEY=gsk_your_groq_api_key_here
VAPI_API_KEY=your_vapi_private_api_key
VAPI_PHONE_NUMBER_ID=your_vapi_phone_number_id
JWT_SECRET=super_secret_jwt_key_replace_in_prod
```

For the frontend, create `frontend/.env`:
```env
VITE_API_URL=http://localhost:8000/api
VITE_VAPI_PUBLIC_KEY=your_vapi_public_key
```

### 2. Start Backend Server
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
python3 main.py
```
*Backend runs on `http://localhost:8000` (API Docs: `http://localhost:8000/docs`).*

### 3. Start Frontend App
```bash
cd frontend
npm install
npm run dev
```
*Frontend runs on `http://localhost:5173`.*

---

## 🧪 Comprehensive API Directory

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `POST` | `/api/auth/register` | Register new tenant admin | Public |
| `POST` | `/api/auth/login` | Log in and receive JWT token | Public |
| `GET` | `/api/auth/me` | Fetch active user credentials | Bearer |
| `POST` | `/api/auth/forgot-password` | Generate temporary login password | Public |
| `GET` | `/api/companies` | List all available tenant workspaces | Bearer |
| `PUT` | `/api/companies/{id}/instructions` | Update tenant AI system prompt | Bearer |
| `GET` | `/api/customers/{company_id}` | Fetch all prospects for tenant | Bearer |
| `POST` | `/api/customers` | Add custom prospect with phone number | Bearer |
| `PUT` | `/api/customers/{id}/status` | Human-in-the-loop status override | Bearer |
| `GET` | `/api/customers/{company_id}/export` | Export tenant leads as CSV file | Bearer |
| `POST` | `/api/campaign/trigger/{company_id}` | Dispatch outbound automated dials | Bearer |
| `GET` | `/api/call-logs/{company_id}` | Stream call transcripts & AI reasoning | Bearer |
| `GET` | `/api/analytics/{company_id}` | Conversion rates & pipeline analytics | Bearer |
| `POST` | `/api/webhook/vapi` | Ingest Vapi end-of-call webhooks | Public |
| `GET` | `/api/health` | Container health & uptime probe | Public |
| `GET` | `/api/db-health` | MongoDB connection keepalive | Public |
| `WS` | `/api/ws/leads` | Bi-directional streaming WebSockets | Public |

---

## 📈 Evaluation & Benchmark Criteria

| Evaluation Pillar (Weight) | Implementation Highlight |
|---|---|
| **Agentic Logic (25%)** | 4-node LangGraph DAG, confidence routing edge, multi-layer heuristic fallback, structured Pydantic extraction. |
| **Telephony & Real-Time (25%)** | Dynamic Vapi prompt injection, WebRTC browser calling, real-time WebSocket pub/sub broadcasting. |
| **Frontend UI/UX (20%)** | Linear/Stripe style typography, full responsive design (drawer + bottom dock), glassmorphism, visualizer component. |
| **Cloud Deployment & Scalability (20%)** | Vercel + Render deployment, cold-start handling, MongoDB Atlas async indexing, CSV streaming. |
| **Code Quality & Architecture (10%)** | Fully typed Pydantic models, async/await event loop, modular separation of concerns. |

---

## 📄 License
This project is open-source under the [MIT License](LICENSE).
