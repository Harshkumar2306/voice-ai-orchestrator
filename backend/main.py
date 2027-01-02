from fastapi import FastAPI, BackgroundTasks, Request, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import uvicorn
from contextlib import asynccontextmanager
from bson import ObjectId

# Local imports
from database import ensure_indexes, db
from models import LeadStatus, CustomerCreate
from vapi import trigger_outbound_call, normalize_phone
from groq_voice import (
    GroqVoiceError,
    build_opening_line,
    decode_audio_base64,
    format_transcript,
    generate_voice_reply,
    resolve_voice,
    synthesize_speech,
    transcribe_audio,
    voice_config_status,
)
from agent import app_graph, requests_no_contact, _segment_transcript
from auth import get_password_hash, verify_password, create_access_token, decode_access_token
from pydantic import BaseModel, Field

import asyncio
import secrets
import time
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials
from pymongo.errors import DuplicateKeyError, BulkWriteError
from access import current_user, provider_user, owned_company, owned_customer, object_id as _parse_object_id
import os
from typing import Optional, List
from datetime import datetime, timedelta, timezone

VAPI_CALL_SEMAPHORE = asyncio.Semaphore(5)


class ConnectionManager:
    def __init__(self):
        self.connections = {}

    async def broadcast(self, message: dict):
        if not self.connections:
            return
        company_id = message.get("company_id")
        if not company_id or not ObjectId.is_valid(company_id):
            return
        company = await db.companies.find_one({"_id": ObjectId(company_id)})
        if not company:
            return
        for socket, (owner, expiry) in list(self.connections.items()):
            if owner != company.get("owner_id") or expiry <= time.time():
                continue
            try:
                await asyncio.wait_for(socket.send_json(message), timeout=2)
            except Exception:
                self.connections.pop(socket, None)


manager = ConnectionManager()

async def create_notification(company_id: str, title: str, message: str, notif_type: str = "info"):
    if not company_id or not ObjectId.is_valid(company_id):
        return
    company = await db.companies.find_one({"_id": ObjectId(company_id)})
    if company and company.get("owner_id"):
        await db.notifications.insert_one({
            "user_id": company["owner_id"], "company_id": company_id,
            "title": title, "message": message, "type": notif_type,
            "is_read": False, "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        })


@asynccontextmanager
async def lifespan(app: FastAPI):
    await ensure_indexes()
    await reconcile_stale_work()
    worker = asyncio.create_task(periodic_recovery())
    try:
        yield
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)


app = FastAPI(title="Voice AI Orchestrator API", lifespan=lifespan)

# Setup CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class CompanyCreate(BaseModel):
    name: str
    instructions: str


class BulkCustomerItem(BaseModel):
    name: str
    phone_number: str
    email: Optional[str] = None


class BulkCustomersCreate(BaseModel):
    company_id: str
    customers: List[BulkCustomerItem]


@app.get("/api/companies")
async def get_companies(user: dict = Depends(current_user)):
    companies = await db.companies.find({"owner_id": user["id"]}).to_list(None)
    for c in companies:
        c["_id"] = str(c["_id"])
    return {"companies": companies}


@app.post("/api/companies")
async def create_company(req: CompanyCreate, user: dict = Depends(current_user)):
    """Create a new tenant workspace with custom AI agent instructions."""
    name = req.name.strip()
    instructions = req.instructions.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Company name is required")
    if not instructions:
        raise HTTPException(status_code=400, detail="Agent instructions are required")

    doc = {
        "owner_id": user["id"],
        "name": name,
        "instructions": instructions,
        "created_at": datetime.now(timezone.utc),
    }
    result = await db.companies.insert_one(doc)
    doc["_id"] = str(result.inserted_id)
    return {"company": doc}

@app.get("/api/customers/{company_id}")
async def get_customers(company_id: str, company: dict = Depends(owned_company)):
    customers = await db.customers.find({"company_id": company_id}, {"attempt_id": 0}).sort("_id", -1).to_list(1000)
    for c in customers:
        c["_id"] = str(c["_id"])
    return {"customers": customers}

@app.post("/api/customers")
async def add_customer(req: CustomerCreate, user: dict = Depends(current_user)):
    await owned_company(req.company_id, user)
    if not req.name.strip():
        raise HTTPException(400, "Name is required")
    try:
        phone = normalize_phone(req.phone_number)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if await suppressed({"company_id": req.company_id, "phone_number": phone}):
        raise HTTPException(409, "Contact is on the do-not-call list")
    new_customer = {
        "company_id": req.company_id,
        "name": req.name.strip(),
        "email": req.email.strip() if req.email else None,
        "phone_number": phone,
        "status": LeadStatus.PENDING.value,
        "created_at": datetime.now(timezone.utc)
    }
    try:
        result = await db.customers.insert_one(new_customer)
    except DuplicateKeyError:
        raise HTTPException(409, "This phone number already belongs to a workspace contact")
    new_customer["_id"] = str(result.inserted_id)
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": new_customer["_id"],
        "status": LeadStatus.PENDING.value,
        "company_id": req.company_id,
    })
    return new_customer


@app.post("/api/customers/bulk")
async def add_customers_bulk(req: BulkCustomersCreate, user: dict = Depends(current_user)):
    await owned_company(req.company_id, user)
    if len(req.customers) > 500:
        raise HTTPException(400, "Import at most 500 contacts at a time")

    now = datetime.now(timezone.utc)
    docs = []
    for item in req.customers:
        name = item.name.strip()
        if not name:
            raise HTTPException(400, "Each row needs a name")
        try:
            phone = normalize_phone(item.phone_number)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        if await suppressed({"company_id": req.company_id, "phone_number": phone}):
            raise HTTPException(409, "Import includes a suppressed contact. No contacts were added.")
        docs.append({
            "company_id": req.company_id,
            "name": name,
            "email": item.email.strip() if item.email else None,
            "phone_number": phone,
            "status": LeadStatus.PENDING.value,
            "created_at": now,
        })

    if not docs:
        raise HTTPException(status_code=400, detail="No valid customer rows provided")

    phones = [item["phone_number"] for item in docs]
    if len(set(phones)) != len(phones) or await db.customers.find_one(
        {"company_id": req.company_id, "phone_number": {"$in": phones}}
    ):
        raise HTTPException(409, "Duplicate phone number in the file or workspace. No rows added.")
    try:
        result = await db.customers.insert_many(docs)
    except BulkWriteError as exc:
        count = exc.details.get("nInserted", 0)
        raise HTTPException(409, f"Import interrupted after {count} rows. Refresh before retrying.")
    for doc, inserted_id in zip(docs, result.inserted_ids):
        doc["_id"] = str(inserted_id)

    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": None,
        "status": "BULK_ADDED",
        "company_id": req.company_id,
    })
    return {"inserted_count": len(docs), "customers": docs}

class CustomerStatusUpdate(BaseModel):
    status: LeadStatus
    notes: Optional[str] = None

@app.patch("/api/customers/{customer_id}/status")
async def update_customer_status(customer_id: str, req: CustomerStatusUpdate, customer: dict = Depends(owned_customer)):
    obj_id = customer["_id"]
    if req.status in (LeadStatus.CALL_INITIATED, LeadStatus.FAILED):
        raise HTTPException(400, "Call state is managed by the dispatcher")
    if req.status == LeadStatus.PENDING and await suppressed(customer):
        raise HTTPException(409, "This number is suppressed")
    update_fields = {"status": req.status.value}
    if req.status == LeadStatus.PENDING:
        update_fields["last_call_error"] = None
    if req.notes is not None:
        update_fields["review_notes"] = req.notes

    if customer["status"] == "CALL_INITIATED":
        raise HTTPException(409, "Wait until the call finishes")
    updated = await db.customers.update_one(
        {"_id": obj_id, "status": customer["status"]},
        {"$set": update_fields}
    )

    if not updated.matched_count:
        raise HTTPException(409, "Lead has changed, refresh before editing")
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": customer_id,
        "status": req.status.value,
        "company_id": str(customer.get("company_id"))
    })

    return {"message": "Status updated successfully", "status": req.status.value}

@app.delete("/api/customers/{customer_id}")
async def delete_customer(customer_id: str, customer: dict = Depends(owned_customer)):
    obj_id = customer["_id"]
    if customer["status"] == LeadStatus.CALL_INITIATED:
        raise HTTPException(409, "Wait until the call finishes")
    deleted = await db.customers.delete_one({"_id": obj_id, "status": customer["status"]})
    if not deleted.deleted_count:
        raise HTTPException(409, "Lead has changed, refresh before deleting")
    await db.call_logs.delete_many({"customer_id": str(obj_id)})
    await db.attempts.delete_many({"customer_id": str(obj_id)})

    # Broadcast removal via WebSockets
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": customer_id,
        "status": "DELETED",
        "company_id": str(customer.get("company_id"))
    })

    return {"message": "Customer deleted successfully"}


def suppression_key(customer):
    return customer["company_id"] + ":" + normalize_phone(customer["phone_number"])


async def suppressed(customer):
    try:
        return bool(await db.suppressions.find_one({"_id": suppression_key(customer)}))
    except ValueError:
        return True


async def claim(customer, statuses):
    if not customer.get("call_permission") or customer.get("do_not_call") or await suppressed(customer):
        return False
    attempt_id = secrets.token_urlsafe(24)
    result = await db.customers.update_one(
        {"_id": customer["_id"], "status": {"$in": statuses}, "do_not_call": {"$ne": True},
         "call_permission": customer["call_permission"], "phone_number": customer["phone_number"]},
        {"$set": {"status": "CALL_INITIATED", "last_call_error": None, "last_vapi_call_id": None,
                  "attempt_id": attempt_id, "claimed_at": datetime.now(timezone.utc)}},
    )
    if result.modified_count:
        customer["attempt_id"] = attempt_id
        return True
    return False


async def reconcile_stale_work():
    # A lost acknowledgement is not proof that a call was never placed.
    cutoff = datetime.now(timezone.utc) - timedelta(hours=1)
    await db.customers.update_many(
        {"status": "CALL_INITIATED", "claimed_at": {"$lt": cutoff}},
        {"$set": {"status": "NEEDS_REVIEW", "last_call_error": "Call timed out. Check provider before retry."}},
    )
    await db.call_logs.update_many(
        {"outcome": "PENDING_EVALUATION", "created_at": {"$lt": cutoff.isoformat().replace("+00:00", "Z")}},
        {"$set": {"outcome": "NEEDS_REVIEW", "reasoning": "Evaluation interrupted. Inspect the recording."}},
    )


async def periodic_recovery():
    while True:
        await asyncio.sleep(300)
        try:
            await reconcile_stale_work()
        except Exception as exc:
            print(f"Recovery failed: {type(exc).__name__}")


class CallPermission(BaseModel):
    reference: str = Field(max_length=160)
    permitted: bool


async def block_number(customer, source):
    await db.suppressions.update_one(
        {"_id": suppression_key(customer)},
        {"$setOnInsert": {"created_at": datetime.now(timezone.utc), "source": source}},
        upsert=True,
    )
    await db.customers.update_many(
        {"company_id": customer["company_id"], "phone_number": customer["phone_number"]},
        {"$set": {"do_not_call": True}, "$unset": {"call_permission": ""}},
    )


@app.put("/api/customers/{customer_id}/call-permission")
async def record_permission(customer_id: str, req: CallPermission,
                            customer: dict = Depends(owned_customer), user: dict = Depends(current_user)):
    if not req.permitted:
        await block_number(customer, "operator:" + user["id"])
    else:
        reference = req.reference.strip()
        if not reference:
            raise HTTPException(400, "A consent record reference is required")
        if await suppressed(customer):
            raise HTTPException(409, "This number is on the do-not-call list")
        result = await db.customers.update_one(
            {"_id": customer["_id"], "do_not_call": {"$ne": True}},
            {"$set": {"call_permission": {"reference": reference, "recorded_by": user["id"],
                                           "recorded_at": datetime.now(timezone.utc)}}},
        )
        if not result.matched_count:
            raise HTTPException(409, "Contact no longer eligible")
    await manager.broadcast({"type": "lead_updated", "company_id": customer["company_id"],
                             "customer_id": customer_id, "status": customer["status"]})
    return {"permitted": req.permitted}


class CampaignRequest(BaseModel):
    company_id: str
    customer_ids: list[str] = Field(min_length=1, max_length=500)


@app.post("/api/campaign/trigger-selected")
@app.post("/api/campaign/trigger")
async def trigger_campaign(payload: CampaignRequest, background_tasks: BackgroundTasks, user: dict = Depends(provider_user)):
    company = await owned_company(payload.company_id, user)
    requested = [_parse_object_id(key, "customer ID") for key in payload.customer_ids]
    pending = db.customers.find({"company_id": payload.company_id, "status": "PENDING", "_id": {"$in": requested}})
    count = 0
    async for customer in pending:
        if await claim(customer, ["PENDING"]):
            background_tasks.add_task(trigger_single_call, customer, company)
            count += 1
    return {"message": f"Queued {count} eligible contacts.", "triggered_count": count}


@app.post("/api/customers/{customer_id}/call")
async def trigger_customer_call(customer_id: str, background_tasks: BackgroundTasks, user: dict = Depends(provider_user)):
    customer = await owned_customer(customer_id, user)
    company = await owned_company(customer["company_id"], user)
    if not await claim(customer, ["PENDING", "FAILED", "NEEDS_REVIEW"]):
        raise HTTPException(409, "Lead is busy, blocked or ineligible")
    background_tasks.add_task(trigger_single_call, customer, company)
    return {"message": "Call queued"}


async def trigger_single_call(customer: dict, company: dict):
    pending = {"_id": customer["_id"], "status": "CALL_INITIATED", "last_vapi_call_id": None,
               "attempt_id": customer["attempt_id"]}
    async with VAPI_CALL_SEMAPHORE:
        try:
            # Pin the exact instructions and create a durable correlation ID before network I/O.
            await db.attempts.insert_one({
                "_id": customer["attempt_id"], "company_id": customer["company_id"],
                "customer_id": str(customer["_id"]), "company_name": company["name"],
                "instructions": company["instructions"], "created_at": datetime.now(timezone.utc),
            })
        except DuplicateKeyError:
            return
        try:
            owner_id = company.get("owner_id", "")
            operator = (
                await db.users.find_one({"_id": ObjectId(owner_id), "provider_access": True})
                if isinstance(owner_id, str) and ObjectId.is_valid(owner_id)
                else None
            )
            current = await db.customers.find_one(pending)
            if not current:
                return
            if (not operator or not current.get("call_permission") or current.get("do_not_call")
                    or current["phone_number"] != customer["phone_number"] or await suppressed(current)):
                raise ValueError("Ineligible contact")
            response = await trigger_outbound_call(customer, company)
            if not response.get("id"):
                raise RuntimeError("Missing call ID")
            provider_id = str(response["id"])
            bound = await db.attempts.update_one(
                {"_id": customer["attempt_id"], "provider_id": {"$in": [None, provider_id]}},
                {"$set": {"provider_id": provider_id}},
            )
            if not bound.matched_count:
                raise RuntimeError("Conflicting provider ID")
            fields = {"last_vapi_call_id": provider_id}
        except ValueError:
            fields = {"status": "FAILED", "last_call_error": "Check number, permissions and provider configuration"}
        except Exception:
            # A timeout does not prove the call was rejected. Do not redial automatically.
            fields = {"status": "NEEDS_REVIEW", "last_call_error": "Verify call with provider before retry"}
        result = await db.customers.update_one(pending, {"$set": fields})
        if result.matched_count:
            await manager.broadcast({
                "type": "lead_updated", "company_id": customer["company_id"],
                "customer_id": str(customer["_id"]), "status": fields.get("status", "CALL_INITIATED"),
            })


@app.post("/api/webhooks/vapi")
async def vapi_webhook(request: Request, background_tasks: BackgroundTasks):
    token = os.getenv("VAPI_WEBHOOK_TOKEN", "")
    if len(token) < 32 or not secrets.compare_digest(
        request.headers.get("authorization", "").encode(), f"Bearer {token}".encode()
    ):
        raise HTTPException(401, "Invalid callback credentials")
    payload = await request.json()
    message = payload.get("message") or {}
    msg_type = message.get("type")
    call_data = message.get("call") or {}
    metadata = (
        (call_data.get("assistant") or {}).get("metadata")
        or (message.get("assistant") or {}).get("metadata")
        or call_data.get("metadata")
        or {}
    )
    customer_id = metadata.get("customer_id")
    call_id = call_data.get("id")
    if not isinstance(call_id, str) or not call_id or not isinstance(customer_id, str) or not ObjectId.is_valid(customer_id):
        raise HTTPException(400, "Missing call reference")
    company_id = metadata.get("company_id")
    if not isinstance(company_id, str):
        raise HTTPException(400, "Missing company reference")
    customer = await db.customers.find_one({"_id": ObjectId(customer_id), "company_id": company_id})
    if not customer:
        raise HTTPException(409, "Unmatched call")
    attempt_id = metadata.get("attempt_id")
    attempt = None
    target = {"_id": customer["_id"], "last_vapi_call_id": call_id}
    if attempt_id is not None:
        if not isinstance(attempt_id, str):
            raise HTTPException(400, "Invalid attempt ID")
        attempt = await db.attempts.find_one_and_update(
            {"_id": attempt_id, "customer_id": customer_id, "company_id": company_id,
             "provider_id": {"$in": [None, call_id]}},
            {"$set": {"provider_id": call_id}},
        )
        if not attempt:
            raise HTTPException(409, "Unmatched attempt")
        # A callback may arrive before the dispatch response. Bind only the active attempt.
        target["attempt_id"] = attempt_id
        await db.customers.update_one(
            {**target, "last_vapi_call_id": None, "status": "CALL_INITIATED"},
            {"$set": {"last_vapi_call_id": call_id}},
        )
    elif customer.get("last_vapi_call_id") != call_id:
        raise HTTPException(409, "Unmatched call")

    if msg_type == "status-update" and message.get("status") == "ended" and customer_id:
        ended_reason = str(message.get("endedReason") or call_data.get("endedReason") or "").lower()
        failure_reasons = (
            "did-not-answer",
            "busy",
            "failed-to-connect",
            "sip-error",
            "pipeline-error",
            "assistant-error",
            "twilio-failed",
            "no-answer",
        )
        if any(token in ended_reason for token in failure_reasons) and ObjectId.is_valid(customer_id):
            cust = await db.customers.find_one(target)
            if cust and cust.get("status") == LeadStatus.CALL_INITIATED.value:
                await db.customers.update_one(
                    {**target, "status": "CALL_INITIATED"},
                    {
                        "$set": {
                            "status": LeadStatus.FAILED.value,
                            "last_call_error": ended_reason,
                        }
                    },
                )
                await manager.broadcast({
                    "type": "lead_updated",
                    "customer_id": customer_id,
                    "status": LeadStatus.FAILED.value,
                    "company_id": str(cust.get("company_id", "")),
                })
        return JSONResponse({"status": "status_processed"})

    if msg_type == "end-of-call-report":
        artifact = message.get("artifact") or {}
        transcript = message.get("transcript") or artifact.get("transcript") or ""
        summary = message.get("summary") or (message.get("analysis") or {}).get("summary") or ""
        if not isinstance(transcript, str) or not isinstance(summary, str):
            raise HTTPException(400, "Invalid call text")
        prospect = _segment_transcript(transcript, summary)["prospect_text"]
        if requests_no_contact(prospect):
            await block_number(customer, "call:" + call_id)
        duration_seconds = message.get("durationSeconds") or call_data.get("durationSeconds")
        if duration_seconds is None and message.get("durationMinutes") is not None:
            try:
                duration_seconds = int(round(float(message["durationMinutes"]) * 60))
            except (TypeError, ValueError):
                duration_seconds = None

        recording_url = (
            message.get("recordingUrl")
            or call_data.get("recordingUrl")
            or artifact.get("recordingUrl")
        )
        ended_reason = message.get("endedReason") or call_data.get("endedReason")
        cost = message.get("cost") if message.get("cost") is not None else call_data.get("cost")

        # Log the call with optional enriched telemetry
        log_doc = {
            "customer_id": customer_id,
            "vapi_call_id": call_id,
            "transcript": transcript,
            "summary": summary,
            "outcome": "PENDING_EVALUATION",
            "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        if duration_seconds is not None:
            log_doc["duration_seconds"] = duration_seconds
        if recording_url:
            log_doc["recording_url"] = recording_url
        if ended_reason:
            log_doc["ended_reason"] = ended_reason
        if cost is not None:
            log_doc["cost"] = cost

        log_doc["company_id"] = company_id
        if attempt:
            log_doc["attempt_id"] = attempt_id
        try:
            insert_res = await db.call_logs.insert_one(log_doc)
        except DuplicateKeyError:
            return JSONResponse({"status": "duplicate_ignored"})
        log_id_str = str(insert_res.inserted_id)

        # Run LangGraph evaluation in background
        background_tasks.add_task(
            run_agentic_evaluation,
            customer_id,
            transcript,
            summary,
            log_id_str,
            company_id,
            call_id,
        )

    return JSONResponse({"status": "success"})

async def run_agentic_evaluation(
    customer_id: str,
    transcript: str,
    summary: str,
    target_log_id: Optional[str] = None,
    company_id: str = "",
    current_call_id: str = "",
):
    """Run the 5-node forensic LangGraph pipeline for lead evaluation."""
    print(f"Running LangGraph evaluation for customer {customer_id}")
    initial_state = {
        "customer_id": customer_id,
        "company_id": company_id,
        "target_log_id": target_log_id,
        "dry_run": False,
        "current_call_id": current_call_id,
        "transcript": transcript,
        "summary": summary,
        "status_outcome": LeadStatus.NEEDS_REVIEW,
        "reasoning": "",
        "confidence_score": 0.0,
        "sentiment": "NEUTRAL",
        "sentiment_score": 0.0,
        "node_trace": [],
    }

    try:
        log = (
            await db.call_logs.find_one({"_id": ObjectId(target_log_id), "customer_id": customer_id})
            if isinstance(target_log_id, str) and ObjectId.is_valid(target_log_id)
            else None
        )
        if log and log.get("attempt_id"):
            snapshot = await db.attempts.find_one({"_id": log["attempt_id"], "customer_id": customer_id})
            if snapshot:
                initial_state.update(company_instructions=snapshot["instructions"], company_name=snapshot["company_name"])
        final_state = await app_graph.ainvoke(initial_state)
        print(
            f"Evaluation finished: {final_state['status_outcome']} "
            f"(confidence={final_state.get('confidence_score', 'N/A')}, "
            f"sentiment={final_state.get('sentiment', 'N/A')}, "
            f"source={final_state.get('evaluation_source', 'N/A')})"
        )

        if not final_state.get("lead_updated"):
            return final_state
        customer = (
            await db.customers.find_one({"_id": ObjectId(customer_id)})
            if ObjectId.is_valid(customer_id)
            else None
        )
        customer_name = customer.get("name", "Unknown") if customer else "Unknown"
        status = final_state.get('status_outcome', LeadStatus.NEEDS_REVIEW)
        status_val = status.value if hasattr(status, 'value') else str(status)

        if status_val == LeadStatus.NEEDS_REVIEW.value or status == LeadStatus.NEEDS_REVIEW:
            notif_type = "warning"
        elif status_val == LeadStatus.QUALIFIED.value or status == LeadStatus.QUALIFIED:
            notif_type = "success"
        elif status_val == LeadStatus.FAILED.value or status == LeadStatus.FAILED:
            notif_type = "error"
        else:
            notif_type = "info"

        await create_notification(
            company_id,
            title="Lead Evaluated",
            message=f"Lead {customer_name} was evaluated as {status_val}.",
            notif_type=notif_type
        )

        # Broadcast the real-time update to all connected React clients
        await manager.broadcast({
            "type": "lead_updated",
            "customer_id": customer_id,
            "status": status_val,
            "company_id": str(customer.get("company_id")) if customer else (company_id or None),
            "notification": True,
        })
        return final_state

    except Exception as e:
        print(f"Agent evaluation failed: {e}")
        if current_call_id and isinstance(customer_id, str) and ObjectId.is_valid(customer_id):
            await db.customers.update_one(
                {"_id": ObjectId(customer_id), "last_vapi_call_id": current_call_id, "status": "CALL_INITIATED"},
                {"$set": {"status": "NEEDS_REVIEW"}},
            )
        if isinstance(target_log_id, str) and ObjectId.is_valid(target_log_id):
            await db.call_logs.update_one(
                {"_id": ObjectId(target_log_id), "outcome": "PENDING_EVALUATION"},
                {"$set": {"outcome": "NEEDS_REVIEW", "reasoning": "Evaluation failed"}},
            )
        return None


# ---------------------------------------------------------------------------
# Authentication Endpoints
# ---------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    full_name: str
    email: str
    password: str

class LoginRequest(BaseModel):
    email: str
    password: str

# Clients without these flags keep the original workspace-wide UI.
CLIENT_CAPABILITIES = {"authenticated_socket": True, "selected_campaigns": True}


@app.post("/api/auth/register")
async def register(req: RegisterRequest):
    raw_email = req.email.strip()
    norm_email = raw_email.lower()
    if "@" not in norm_email or not req.full_name.strip():
        raise HTTPException(status_code=400, detail="Full name and email are required")

    # Check if user exists (case-insensitive safe)
    existing_user = await db.users.find_one({"$or": [{"email": norm_email}, {"email": raw_email}]})
    if existing_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    user_data = {
        "full_name": req.full_name.strip(),
        "email": norm_email,
        "password_hash": await asyncio.to_thread(get_password_hash, req.password),
        "role": "Admin",
        "settings": {
            "email_alerts": False,
            "auto_polling": True,
            "dark_mode": False
        }
    }
    try:
        result = await db.users.insert_one(user_data)
    except DuplicateKeyError:
        raise HTTPException(409, "Account already exists")
    
    # Generate token
    access_token = create_access_token(data={"sub": norm_email, "id": str(result.inserted_id)})
    return {"access_token": access_token, "token_type": "bearer", "user": {"capabilities": CLIENT_CAPABILITIES, "id": str(result.inserted_id), "full_name": user_data["full_name"], "email": norm_email, "role": "Admin", "settings": user_data["settings"]}}

@app.post("/api/auth/login")
async def login(req: LoginRequest):
    raw_email = req.email.strip()
    norm_email = raw_email.lower()
    user = await db.users.find_one({"$or": [{"email": norm_email}, {"email": raw_email}]})
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    
    if not await asyncio.to_thread(verify_password, req.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
        
    access_token = create_access_token(data={"sub": user["email"], "id": str(user["_id"]), "version": user.get("session_version", 0)})
    return {
        "access_token": access_token, 
        "token_type": "bearer",
        "user": {
            "capabilities": CLIENT_CAPABILITIES,
            "id": str(user["_id"]),
            "full_name": user["full_name"],
            "email": user["email"],
            "role": user.get("role", "Admin"),
            "settings": user.get("settings", {"email_alerts": False, "auto_polling": True, "dark_mode": False})
        }
    }

@app.get("/api/auth/me")
async def get_me(token_payload: dict = Depends(current_user)):
    user = token_payload

    return {
        "capabilities": CLIENT_CAPABILITIES,
        "id": str(user["_id"]),
        "full_name": user["full_name"],
        "email": user["email"],
        "role": user.get("role", "Admin"),
        "settings": user.get("settings", {"email_alerts": False, "auto_polling": True, "dark_mode": False})
    }

class SettingsRequest(BaseModel):
    email_alerts: bool
    auto_polling: bool
    dark_mode: bool

@app.put("/api/auth/me/settings")
async def update_settings(req: SettingsRequest, token_payload: dict = Depends(current_user)):
    user_id = token_payload.get("id", "")
    await db.users.update_one(
        {"_id": _parse_object_id(user_id, "user ID")},
        {"$set": {
            "settings.email_alerts": req.email_alerts,
            "settings.auto_polling": req.auto_polling,
            "settings.dark_mode": req.dark_mode
        }}
    )
    return {"message": "Settings updated"}

class PasswordUpdateRequest(BaseModel):
    current_password: str
    new_password: str

@app.put("/api/auth/me/password")
async def update_password(req: PasswordUpdateRequest, token_payload: dict = Depends(current_user)):
    user_id = token_payload.get("id", "")
    user_obj_id = _parse_object_id(user_id, "user ID")
    user = await db.users.find_one({"_id": user_obj_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
        
    if not await asyncio.to_thread(verify_password, req.current_password, user["password_hash"]):
        raise HTTPException(status_code=400, detail="Incorrect current password")
        
    new_hash = await asyncio.to_thread(get_password_hash, req.new_password)
    await db.users.update_one(
        {"_id": user_obj_id},
        {"$set": {"password_hash": new_hash}, "$inc": {"session_version": 1}}
    )
    return {"message": "Password updated successfully"}
# ---------------------------------------------------------------------------
# Notifications Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/notifications")
async def get_notifications(token_payload: dict = Depends(current_user)):
    user_id = token_payload.get("id")
    notifs = await db.notifications.find({"user_id": user_id, "company_id": {"$exists": True}}).sort("created_at", -1).limit(50).to_list(50)
    for n in notifs:
        n["_id"] = str(n["_id"])
    return {"notifications": notifs}

@app.put("/api/notifications/read-all")
async def mark_all_notifications_read(token_payload: dict = Depends(current_user)):
    user_id = token_payload.get("id")
    await db.notifications.update_many(
        {"user_id": user_id, "is_read": False},
        {"$set": {"is_read": True}}
    )
    return {"message": "All notifications marked as read"}

@app.put("/api/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: str, token_payload: dict = Depends(current_user)):
    await db.notifications.update_one(
        {"_id": _parse_object_id(notification_id, "notification ID"), "user_id": token_payload["id"]},
        {"$set": {"is_read": True}}
    )
    return {"message": "Notification marked as read"}

# ---------------------------------------------------------------------------
# WebSocket Endpoint for Real-Time Updates
# ---------------------------------------------------------------------------

@app.websocket("/api/ws/leads")
async def websocket_leads_endpoint(websocket: WebSocket):
    await websocket.accept()
    try:
        token = await asyncio.wait_for(websocket.receive_text(), 5)
        claims = decode_access_token(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
        user = await current_user(claims)
        manager.connections[websocket] = (user["id"], claims["exp"])
        await websocket.send_text("ready")
        while True:
            data = await asyncio.wait_for(websocket.receive_text(), min(70, claims["exp"] - time.time()))
            await current_user(claims)
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except (HTTPException, asyncio.TimeoutError):
        await websocket.close(code=1008)
    finally:
        manager.connections.pop(websocket, None)


# ---------------------------------------------------------------------------
# Company Management Endpoints
# ---------------------------------------------------------------------------

class InstructionsRequest(BaseModel):
    instructions: str

@app.put("/api/companies/{company_id}/instructions")
async def update_company_instructions(company_id: str, req: InstructionsRequest, company: dict = Depends(owned_company)):
    """Update the AI agent instructions for a specific company/tenant."""
    if not req.instructions.strip():
        raise HTTPException(400, "Agent instructions are required")
    result = await db.companies.update_one(
        {"_id": _parse_object_id(company_id, "company ID")},
        {"$set": {"instructions": req.instructions}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Company not found")
    return {"message": "Instructions updated successfully"}

@app.get("/api/customers/{company_id}/export")
async def export_customers_csv(company_id: str, company: dict = Depends(owned_company)):
    """Export all customers for a company as a CSV file."""
    from fastapi.responses import StreamingResponse
    import io
    import csv

    def spreadsheet_text(value):
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
            return "'" + value
        return value

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Name",
        "Phone",
        "Email",
        "Status",
        "Created At",
        "Sentiment",
        "Evidence Score",
        "Review Notes",
        "Sentiment Score",
        "Tone",
        "Evidence Tier",
    ])
    async def rows():
        yield output.getvalue()
        async for c in db.customers.find({"company_id": company_id}):
            output.seek(0)
            output.truncate()
            writer.writerow([spreadsheet_text(c.get(key, "")) for key in (
                "name", "phone_number", "email", "status", "created_at", "sentiment",
                "confidence_score", "review_notes", "sentiment_score", "tone_label", "confidence_tier",
            )])
            yield output.getvalue()

    return StreamingResponse(
        rows(), media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={company_id}_leads.csv"},
    )

# ---------------------------------------------------------------------------
# Call Logs & Analytics Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/call-logs/{company_id}")
async def get_call_logs(company_id: str, company: dict = Depends(owned_company)):
    """Return all call logs for customers belonging to this company.

    Joins each call log with the customer record to include the customer's
    name, phone number, and email alongside the log data.
    """
    # First, find all customer IDs belonging to this company
    customers = await db.customers.find(
        {"company_id": company_id}
    ).to_list(None)

    if not customers:
        return {"call_logs": [], "total": 0}

    # Build a lookup map: customer_id (str) → customer info
    customer_map = {}
    for c in customers:
        cid = str(c["_id"])
        customer_map[cid] = {
            "customer_name": c.get("name", "Unknown"),
            "phone_number": c.get("phone_number", ""),
            "email": c.get("email", ""),
        }

    customer_ids = list(customer_map.keys())

    # Fetch call logs for those customers, sorting by _id descending (latest first)
    call_logs = await db.call_logs.find(
        {"customer_id": {"$in": customer_ids}}
    ).sort("_id", -1).to_list(1000)

    enriched_logs = []
    for log in call_logs:
        log["_id"] = str(log["_id"])
        log.pop("attempt_id", None)
        cid = log.get("customer_id", "")
        cust_info = customer_map.get(cid, {})
        log["customer_name"] = cust_info.get("customer_name", "Unknown")
        log["phone_number"] = cust_info.get("phone_number", "")
        log["email"] = cust_info.get("email", "")
        enriched_logs.append(log)

    return {"call_logs": enriched_logs, "total": len(enriched_logs)}


class AgentSimulationRequest(BaseModel):
    company_id: Optional[str] = ""
    company_name: Optional[str] = ""
    system_instructions: Optional[str] = ""
    transcript: str
    summary: Optional[str] = ""


@app.post("/api/call-logs/{log_id}/re-evaluate")
async def re_evaluate_call_log(log_id: str, user: dict = Depends(provider_user)):
    """Re-run the 5-node LangGraph sentiment & calibrated scoring pipeline on an existing call log."""
    obj_id = _parse_object_id(log_id, "call log ID")
    log = await db.call_logs.find_one({"_id": obj_id})
    if not log:
        raise HTTPException(status_code=404, detail="Call log not found")

    customer_id = str(log.get("customer_id", ""))
    customer = await owned_customer(customer_id, user)
    company_id = customer["company_id"]
    evaluation = await run_agentic_evaluation(
        customer_id=customer_id,
        transcript=log.get("transcript", ""),
        summary=log.get("summary", ""),
        target_log_id=log_id,
        company_id=company_id,
    )

    if evaluation is None:
        raise HTTPException(503, "Re-evaluation failed")
    updated = await db.call_logs.find_one({"_id": obj_id})
    if not updated:
        raise HTTPException(status_code=404, detail="Call log not found after re-evaluation")

    updated["_id"] = str(updated["_id"])
    updated.pop("attempt_id", None)
    if customer:
        updated["customer_name"] = customer.get("name", "Unknown")
        updated["phone_number"] = customer.get("phone_number", "")
        updated["email"] = customer.get("email", "")
    return {"call_log": updated}


@app.post("/api/agent/simulate")
async def simulate_langgraph_evaluation(req: AgentSimulationRequest, user: dict = Depends(current_user)):
    """Dry-run the 5-node LangGraph pipeline against any prompt/transcript without mutating CRM state."""
    if not req.transcript or not req.transcript.strip():
        raise HTTPException(status_code=400, detail="transcript is required")

    if os.getenv("OPENAI_API_KEY") or os.getenv("GROQ_API_KEY"):
        await provider_user(user)
    if req.company_id:
        await owned_company(req.company_id, user)
    company_name = (req.company_name or "").strip()
    instructions = (req.system_instructions or "").strip()
    if req.company_id and ObjectId.is_valid(req.company_id) and not instructions:
        comp = await db.companies.find_one({"_id": ObjectId(req.company_id)})
        if comp:
            company_name = company_name or comp.get("name", "")
            instructions = comp.get("instructions", "")

    initial_state = {
        "customer_id": "",
        "company_id": req.company_id or "",
        "company_name": company_name or "Simulation Workspace",
        "company_instructions": instructions,
        "dry_run": True,
        "transcript": req.transcript,
        "summary": req.summary or "",
        "status_outcome": LeadStatus.NEEDS_REVIEW,
        "reasoning": "",
        "confidence_score": 0.0,
        "sentiment": "NEUTRAL",
        "sentiment_score": 0.0,
        "node_trace": [],
    }

    final_state = await app_graph.ainvoke(initial_state)
    status = final_state.get("status_outcome", LeadStatus.NEEDS_REVIEW)
    status_val = status.value if hasattr(status, "value") else str(status)

    return {
        "status_outcome": status_val,
        "confidence_score": final_state.get("confidence_score", 0.0),
        "confidence_tier": final_state.get("confidence_tier", "LOW"),
        "score_breakdown": final_state.get("score_breakdown", {}),
        "sentiment": final_state.get("sentiment", "NEUTRAL"),
        "sentiment_score": final_state.get("sentiment_score", 0.0),
        "tone_label": final_state.get("tone_label", "Neutral"),
        "sentiment_trajectory": final_state.get("sentiment_trajectory", "STEADY"),
        "sentiment_explanation": final_state.get("sentiment_explanation", ""),
        "reasoning": final_state.get("reasoning", ""),
        "extracted_insights": final_state.get("extracted_insights", {}),
        "dialogue_metrics": final_state.get("dialogue_metrics", {}),
        "evaluation_source": final_state.get("evaluation_source", "calibrated_heuristic"),
        "node_trace": final_state.get("node_trace", []),
    }


# ---------------------------------------------------------------------------
# Groq-Powered Web Voice Call Endpoints (STT -> LLM -> TTS)
# ---------------------------------------------------------------------------

class WebCallTurnMessage(BaseModel):
    role: str = Field(max_length=24)
    content: str = Field(max_length=2000)


class WebCallStartRequest(BaseModel):
    company_id: str
    customer_id: Optional[str] = None
    voice: Optional[str] = None


class WebCallTurnRequest(BaseModel):
    company_id: str
    customer_id: Optional[str] = None
    session_id: Optional[str] = Field(default=None, max_length=120)
    voice: Optional[str] = None
    language: Optional[str] = Field(default=None, max_length=8)
    history: List[WebCallTurnMessage] = Field(default_factory=list, max_length=60)
    user_text: Optional[str] = Field(default=None, max_length=2000)
    audio_base64: Optional[str] = None
    mime_type: Optional[str] = Field(default="audio/webm", max_length=80)
    filename: Optional[str] = Field(default=None, max_length=120)


class WebCallCompleteRequest(BaseModel):
    company_id: str
    customer_id: Optional[str] = None
    session_id: Optional[str] = Field(default=None, max_length=120)
    duration_seconds: Optional[int] = Field(default=None, ge=0, le=7200)
    save_to_crm: bool = True
    history: List[WebCallTurnMessage] = Field(default_factory=list, max_length=100)


def _web_call_id(session_id: Optional[str]) -> str:
    raw = (session_id or "").strip()
    safe = "".join(ch for ch in raw if ch.isalnum() or ch in ("-", "_"))[:64]
    if not safe:
        safe = secrets.token_urlsafe(12)
    return f"web-{safe}"


@app.get("/api/web-calls/status")
async def get_web_call_status(user: dict = Depends(current_user)):
    """Return non-secret Groq voice pipeline readiness metadata."""
    return voice_config_status()


@app.post("/api/web-calls/start")
async def start_web_call(req: WebCallStartRequest, user: dict = Depends(current_user)):
    """Initialize a browser voice call session and return the synthesized opening greeting."""
    company = await owned_company(req.company_id, user)
    customer_name = "Guest"
    if req.customer_id:
        customer = await owned_customer(req.customer_id, user)
        if customer.get("company_id") != req.company_id:
            raise HTTPException(404, "Customer not found in this workspace")
        customer_name = customer.get("name", "Guest")

    status = voice_config_status()
    if not status["configured"]:
        raise HTTPException(
            503,
            "GROQ_API_KEY is not configured on the server. Add GROQ_API_KEY to your backend environment.",
        )

    session_id = secrets.token_urlsafe(12)
    voice = resolve_voice(req.voice)
    first_message = build_opening_line(company.get("name", "our team"), customer_name)
    tts = await synthesize_speech(first_message, voice=voice)

    return {
        "session_id": session_id,
        "call_id": _web_call_id(session_id),
        "company_name": company.get("name", "Workspace"),
        "customer_name": customer_name,
        "first_message": first_message,
        "audio_base64": tts["audio_base64"],
        "mime_type": tts["mime_type"],
        "tts_source": tts["tts_source"],
        "tts_error": tts["tts_error"],
        "voice": tts["voice"],
        "tts_model": tts["model"],
        "stt_model": status["stt_model"],
        "llm_model": status["llm_model"],
        "latency_ms": {"stt": 0, "llm": 0, "tts": tts["latency_ms"], "total": tts["latency_ms"]},
    }


@app.post("/api/web-calls/turn")
async def process_web_call_turn(req: WebCallTurnRequest, user: dict = Depends(current_user)):
    """Run one full conversational turn: Whisper STT -> Groq LLM -> Orpheus TTS."""
    company = await owned_company(req.company_id, user)
    customer_name = "Guest"
    if req.customer_id:
        customer = await owned_customer(req.customer_id, user)
        if customer.get("company_id") != req.company_id:
            raise HTTPException(404, "Customer not found in this workspace")
        customer_name = customer.get("name", "Guest")

    started = time.perf_counter()
    stt_ms = 0
    stt_model = voice_config_status()["stt_model"]
    user_text = (req.user_text or "").strip()

    try:
        if req.audio_base64:
            audio_bytes = decode_audio_base64(req.audio_base64)
            stt = await transcribe_audio(
                audio_bytes=audio_bytes,
                mime_type=req.mime_type,
                filename=req.filename,
                language=req.language,
            )
            user_text = stt["text"]
            stt_model = stt["model"]
            stt_ms = stt["latency_ms"]

        if not user_text:
            return {
                "heard_nothing": True,
                "user_text": "",
                "reply": "",
                "audio_base64": None,
                "mime_type": None,
                "tts_source": "none",
                "tts_error": None,
                "stt_model": stt_model,
                "llm_model": voice_config_status()["llm_model"],
                "tts_model": voice_config_status()["tts_model"],
                "voice": resolve_voice(req.voice),
                "opt_out_detected": False,
                "end_call_suggested": False,
                "latency_ms": {
                    "stt": stt_ms,
                    "llm": 0,
                    "tts": 0,
                    "total": int(round((time.perf_counter() - started) * 1000)),
                },
            }

        history = [{"role": m.role, "content": m.content} for m in req.history]
        history.append({"role": "user", "content": user_text})

        opt_out = requests_no_contact(user_text)
        llm = await generate_voice_reply(
            company_name=company.get("name", "Workspace"),
            customer_name=customer_name,
            instructions=company.get("instructions", ""),
            history=history,
        )

        tts = await synthesize_speech(llm["reply"], voice=req.voice)
        total_ms = int(round((time.perf_counter() - started) * 1000))

        return {
            "heard_nothing": False,
            "user_text": user_text,
            "reply": llm["reply"],
            "audio_base64": tts["audio_base64"],
            "mime_type": tts["mime_type"],
            "tts_source": tts["tts_source"],
            "tts_error": tts["tts_error"],
            "stt_model": stt_model,
            "llm_model": llm["model"],
            "tts_model": tts["model"],
            "voice": tts["voice"],
            "opt_out_detected": opt_out,
            "end_call_suggested": llm["end_call_suggested"] or opt_out,
            "latency_ms": {
                "stt": stt_ms,
                "llm": llm["latency_ms"],
                "tts": tts["latency_ms"],
                "total": total_ms,
            },
        }
    except GroqVoiceError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc


@app.post("/api/web-calls/complete")
async def complete_web_call(req: WebCallCompleteRequest, user: dict = Depends(current_user)):
    """Finish a browser voice call, optionally save it to CRM, and run LangGraph evaluation."""
    company = await owned_company(req.company_id, user)
    customer = None
    if req.customer_id:
        customer = await owned_customer(req.customer_id, user)
        if customer.get("company_id") != req.company_id:
            raise HTTPException(404, "Customer not found in this workspace")

    history = [{"role": m.role, "content": m.content} for m in req.history]
    transcript = format_transcript(history)
    if not transcript.strip():
        return {"saved": False, "transcript": "", "evaluation": None}

    user_turns = [m["content"].strip() for m in history if m["role"].lower() in ("user", "customer") and m["content"].strip()]
    summary = (
        f"Web voice call with {customer.get('name', 'Guest') if customer else 'Guest'} "
        f"({len(user_turns)} customer {'turn' if len(user_turns) == 1 else 'turns'})."
    )

    if not req.save_to_crm or customer is None:
        final_state = await app_graph.ainvoke({
            "customer_id": "",
            "company_id": req.company_id,
            "company_name": company.get("name", "Workspace"),
            "company_instructions": company.get("instructions", ""),
            "dry_run": True,
            "transcript": transcript,
            "summary": summary,
            "status_outcome": LeadStatus.NEEDS_REVIEW,
            "reasoning": "",
            "confidence_score": 0.0,
            "sentiment": "NEUTRAL",
            "sentiment_score": 0.0,
            "node_trace": [],
        })
        status = final_state.get("status_outcome", LeadStatus.NEEDS_REVIEW)
        status_val = status.value if hasattr(status, "value") else str(status)
        return {
            "saved": False,
            "transcript": transcript,
            "summary": summary,
            "evaluation": {
                "status_outcome": status_val,
                "confidence_score": final_state.get("confidence_score"),
                "confidence_tier": final_state.get("confidence_tier", "LOW"),
                "sentiment": final_state.get("sentiment", "NEUTRAL"),
                "sentiment_score": final_state.get("sentiment_score", 0.0),
                "tone_label": final_state.get("tone_label", "Neutral"),
                "reasoning": final_state.get("reasoning", ""),
                "evaluation_source": final_state.get("evaluation_source", "calibrated_heuristic"),
            },
        }

    call_id = _web_call_id(req.session_id)
    customer_id_str = str(customer["_id"])
    prospect = _segment_transcript(transcript, summary)["prospect_text"]
    if requests_no_contact(prospect):
        await block_number(customer, call_id)

    log_doc = {
        "customer_id": customer_id_str,
        "company_id": req.company_id,
        "vapi_call_id": call_id,
        "source": "web_call",
        "transcript": transcript,
        "summary": summary,
        "outcome": "PENDING_EVALUATION",
        "ended_reason": "web-call-ended",
        "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    if req.duration_seconds is not None:
        log_doc["duration_seconds"] = req.duration_seconds

    try:
        insert_res = await db.call_logs.insert_one(log_doc)
    except DuplicateKeyError:
        existing = await db.call_logs.find_one({"vapi_call_id": call_id, "company_id": req.company_id})
        if not existing:
            raise HTTPException(409, "Duplicate web call session ID")
        return {
            "saved": True,
            "duplicate": True,
            "log_id": str(existing["_id"]),
            "call_id": call_id,
            "transcript": existing.get("transcript", transcript),
            "summary": existing.get("summary", summary),
            "evaluation": None,
        }

    log_id_str = str(insert_res.inserted_id)

    # Bind the active lead only if no live phone call is already in progress.
    bound = await db.customers.update_one(
        {"_id": customer["_id"], "status": {"$ne": LeadStatus.CALL_INITIATED.value}},
        {"$set": {"status": LeadStatus.CALL_INITIATED.value, "last_vapi_call_id": call_id, "last_call_error": None}},
    )
    active_call_id = call_id if bound.matched_count else ""

    final_state = await run_agentic_evaluation(
        customer_id=customer_id_str,
        transcript=transcript,
        summary=summary,
        target_log_id=log_id_str,
        company_id=req.company_id,
        current_call_id=active_call_id,
    )

    evaluation = None
    if final_state:
        status = final_state.get("status_outcome", LeadStatus.NEEDS_REVIEW)
        status_val = status.value if hasattr(status, "value") else str(status)
        evaluation = {
            "status_outcome": status_val,
            "confidence_score": final_state.get("confidence_score"),
            "confidence_tier": final_state.get("confidence_tier", "LOW"),
            "sentiment": final_state.get("sentiment", "NEUTRAL"),
            "sentiment_score": final_state.get("sentiment_score", 0.0),
            "tone_label": final_state.get("tone_label", "Neutral"),
            "reasoning": final_state.get("reasoning", ""),
            "evaluation_source": final_state.get("evaluation_source", "calibrated_heuristic"),
            "lead_updated": bool(final_state.get("lead_updated")),
        }

    return {
        "saved": True,
        "log_id": log_id_str,
        "call_id": call_id,
        "transcript": transcript,
        "summary": summary,
        "evaluation": evaluation,
    }


@app.get("/api/analytics/{company_id}")
async def get_analytics(company_id: str, company: dict = Depends(owned_company)):
    """Return aggregate analytics for a given company.

    Metrics:
        - total_leads: total number of customers for this company
        - qualified_count: leads marked QUALIFIED
        - not_interested_count: leads marked NOT_INTERESTED
        - pending_count: leads still PENDING
        - failed_count: leads marked FAILED
        - needs_review_count: leads flagged NEEDS_REVIEW
        - conversion_rate: qualified / total_leads (percentage)
    """
    customers = await db.customers.find(
        {"company_id": company_id}, {"status": 1, "confidence_score": 1, "sentiment": 1, "sentiment_score": 1}
    ).to_list(None)

    total_leads = len(customers)

    # Count by status
    qualified_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.QUALIFIED.value
    )
    not_interested_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.NOT_INTERESTED.value
    )
    pending_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.PENDING.value
    )
    failed_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.FAILED.value
    )
    needs_review_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.NEEDS_REVIEW.value
    )
    call_initiated_count = sum(
        1 for c in customers if c.get("status") == LeadStatus.CALL_INITIATED.value
    )

    confidence_scores = [
        float(c["confidence_score"])
        for c in customers
        if c.get("confidence_score") is not None
    ]
    avg_confidence = (
        round((sum(confidence_scores) / len(confidence_scores)) * 100, 1)
        if confidence_scores
        else 0.0
    )

    sentiment_scores = [
        float(c["sentiment_score"])
        for c in customers
        if c.get("sentiment_score") is not None
    ]
    avg_sentiment_score = (
        round(sum(sentiment_scores) / len(sentiment_scores), 3)
        if sentiment_scores
        else 0.0
    )

    sentiment_breakdown = {
        "POSITIVE": sum(1 for c in customers if c.get("sentiment") == "POSITIVE"),
        "NEUTRAL": sum(1 for c in customers if c.get("sentiment") == "NEUTRAL"),
        "NEGATIVE": sum(1 for c in customers if c.get("sentiment") == "NEGATIVE"),
    }

    customer_ids = [str(c["_id"]) for c in customers]
    total_calls = (
        await db.call_logs.count_documents({"customer_id": {"$in": customer_ids}})
        if customer_ids
        else 0
    )

    conversion_rate = (
        round((qualified_count / total_leads) * 100, 2)
        if total_leads > 0
        else 0.0
    )

    return {
        "company_id": company_id,
        "total_leads": total_leads,
        "qualified_count": qualified_count,
        "not_interested_count": not_interested_count,
        "pending_count": pending_count,
        "failed_count": failed_count,
        "needs_review_count": needs_review_count,
        "call_initiated_count": call_initiated_count,
        "conversion_rate": conversion_rate,
        "avg_confidence": avg_confidence,
        "avg_sentiment_score": avg_sentiment_score,
        "sentiment_breakdown": sentiment_breakdown,
        "total_calls": total_calls,
    }


@app.get("/api/health")
async def health_check():
    """Simple health-check endpoint for uptime monitors and load balancers."""
    return {
        "status": "healthy",
        "service": "Voice AI Orchestrator",
        "version": "1.0.0",
    }


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
