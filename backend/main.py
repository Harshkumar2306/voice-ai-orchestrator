from fastapi import FastAPI, BackgroundTasks, Request, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import uvicorn
from contextlib import asynccontextmanager
from bson import ObjectId

# Local imports
from database import seed_database, db
from models import Company, Customer, LeadStatus, CallLog, User, CustomerCreate
from vapi import trigger_outbound_call
from agent import app_graph
from auth import get_password_hash, verify_password, create_access_token, decode_access_token
from pydantic import BaseModel

import asyncio
import secrets
import string
import os
from typing import Optional, List
from datetime import datetime

VAPI_CALL_SEMAPHORE = asyncio.Semaphore(5)


def _parse_object_id(id_str: str, label: str = "ID") -> ObjectId:
    """Validate and convert a hex string to a MongoDB ObjectId."""
    if not ObjectId.is_valid(id_str):
        raise HTTPException(status_code=400, detail=f"Invalid {label}")
    return ObjectId(id_str)

# ---------------------------------------------------------------------------
# WebSocket Connection Manager
# ---------------------------------------------------------------------------
class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        stale = []
        for connection in list(self.active_connections):
            try:
                await connection.send_json(message)
            except Exception as e:
                print(f"Failed to send websocket message: {e}")
                stale.append(connection)
        for conn in stale:
            self.disconnect(conn)

manager = ConnectionManager()

async def create_notification(title: str, message: str, notif_type: str = "info"):
    # Send notification to all admin users for now
    users = await db.users.find().to_list(100)
    now_str = datetime.utcnow().isoformat() + "Z"
    for u in users:
        await db.notifications.insert_one({
            "user_id": str(u["_id"]),
            "title": title,
            "message": message,
            "type": notif_type,
            "is_read": False,
            "created_at": now_str
        })

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Seed database
    await seed_database()
    
    # Optionally override John Doe's number with a test number from environment
    test_phone = os.getenv("TEST_PHONE_NUMBER")
    if test_phone:
        await db.customers.update_one(
            {"name": "John Doe"},
            {"$set": {"phone_number": test_phone}}
        )
    
    yield
    # Shutdown

app = FastAPI(title="Voice AI Orchestrator API", lifespan=lifespan)

# Setup CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allow all origins for the prototype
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
async def get_companies():
    companies = await db.companies.find().to_list(100)
    for c in companies:
        c["_id"] = str(c["_id"])
    return {"companies": companies}


@app.post("/api/companies")
async def create_company(req: CompanyCreate):
    """Create a new tenant workspace with custom AI agent instructions."""
    name = req.name.strip()
    instructions = req.instructions.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Company name is required")
    if not instructions:
        raise HTTPException(status_code=400, detail="Agent instructions are required")

    doc = {
        "name": name,
        "instructions": instructions,
        "created_at": datetime.utcnow(),
    }
    result = await db.companies.insert_one(doc)
    doc["_id"] = str(result.inserted_id)
    return {"company": doc}

@app.get("/api/customers/{company_id}")
async def get_customers(company_id: str):
    customers = await db.customers.find({"company_id": company_id}).to_list(1000)
    for c in customers:
        c["_id"] = str(c["_id"])
    return {"customers": customers}

@app.post("/api/customers")
async def add_customer(req: CustomerCreate):
    new_customer = {
        "company_id": req.company_id,
        "name": req.name.strip(),
        "email": req.email.strip() if req.email else None,
        "phone_number": req.phone_number.strip(),
        "status": LeadStatus.PENDING.value,
        "created_at": datetime.utcnow()
    }
    result = await db.customers.insert_one(new_customer)
    new_customer["_id"] = str(result.inserted_id)
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": new_customer["_id"],
        "status": LeadStatus.PENDING.value,
        "company_id": req.company_id,
    })
    return new_customer


@app.post("/api/customers/bulk")
async def add_customers_bulk(req: BulkCustomersCreate):
    """Batch import multiple leads into a tenant workspace."""
    comp_obj_id = _parse_object_id(req.company_id, "company ID")
    company = await db.companies.find_one({"_id": comp_obj_id})
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    now = datetime.utcnow()
    docs = []
    for item in req.customers:
        name = item.name.strip()
        phone = item.phone_number.strip()
        if not name or not phone:
            continue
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

    result = await db.customers.insert_many(docs)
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
async def update_customer_status(customer_id: str, req: CustomerStatusUpdate):
    try:
        obj_id = ObjectId(customer_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid customer ID")

    customer = await db.customers.find_one({"_id": obj_id})
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    update_fields = {"status": req.status.value}
    if req.status == LeadStatus.PENDING:
        update_fields["last_call_error"] = None
    if req.notes is not None:
        update_fields["review_notes"] = req.notes

    await db.customers.update_one(
        {"_id": obj_id},
        {"$set": update_fields}
    )

    # Broadcast update via WebSockets to all connected clients
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": customer_id,
        "status": req.status.value,
        "company_id": str(customer.get("company_id"))
    })

    return {"message": "Status updated successfully", "status": req.status.value}

@app.delete("/api/customers/{customer_id}")
async def delete_customer(customer_id: str):
    try:
        obj_id = ObjectId(customer_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid customer ID")

    customer = await db.customers.find_one({"_id": obj_id})
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    await db.customers.delete_one({"_id": obj_id})
    await db.call_logs.delete_many({"customer_id": customer_id})

    # Broadcast removal via WebSockets
    await manager.broadcast({
        "type": "lead_updated",
        "customer_id": customer_id,
        "status": "DELETED",
        "company_id": str(customer.get("company_id"))
    })

    return {"message": "Customer deleted successfully"}


@app.post("/api/campaign/trigger")
async def trigger_campaign(payload: dict, background_tasks: BackgroundTasks):
    company_id = payload.get("company_id")
    if not company_id:
        raise HTTPException(status_code=400, detail="company_id is required")

    company = await db.companies.find_one({"_id": _parse_object_id(company_id, "company ID")})
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    # Find PENDING customers
    pending_customers = await db.customers.find({
        "company_id": company_id,
        "status": LeadStatus.PENDING.value
    }).to_list(500)

    if not pending_customers:
        return {"message": "No pending leads found for this company."}

    for customer in pending_customers:
        # Trigger outbound call in background to not block the response
        background_tasks.add_task(trigger_single_call, customer, company)

    await create_notification(
        title="Campaign Started",
        message=f"Started outbound campaign for {company.get('name', 'Company')} ({len(pending_customers)} leads).",
        notif_type="info"
    )

    return {
        "message": f"Successfully triggered campaign for {len(pending_customers)} leads.",
        "triggered_count": len(pending_customers)
    }

@app.post("/api/customers/{customer_id}/call")
async def trigger_customer_call(customer_id: str, background_tasks: BackgroundTasks):
    """Trigger an outbound Vapi call for a single lead cleanly."""
    obj_id = _parse_object_id(customer_id, "customer ID")
    customer = await db.customers.find_one({"_id": obj_id})
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    comp_id = str(customer.get("company_id", ""))
    company = (
        await db.companies.find_one({"_id": _parse_object_id(comp_id, "company ID")})
        if comp_id
        else None
    )
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")

    background_tasks.add_task(trigger_single_call, customer, company)
    return {"message": f"Outbound call initiated for {customer.get('name', 'Lead')}"}


async def trigger_single_call(customer: dict, company: dict):
    customer_id = str(customer["_id"])
    company_id = str(customer.get("company_id", ""))
    async with VAPI_CALL_SEMAPHORE:
        try:
            await db.customers.update_one(
                {"_id": customer["_id"]},
                {"$set": {"status": LeadStatus.CALL_INITIATED.value, "last_call_error": None}}
            )
            await manager.broadcast({
                "type": "lead_updated",
                "customer_id": customer_id,
                "status": LeadStatus.CALL_INITIATED.value,
                "company_id": company_id,
            })
            call_res = await trigger_outbound_call(customer, company)
            if isinstance(call_res, dict) and call_res.get("id"):
                await db.customers.update_one(
                    {"_id": customer["_id"]},
                    {"$set": {"last_vapi_call_id": str(call_res["id"])}}
                )
        except Exception as e:
            err_msg = str(e).strip()[:240] or "Outbound call failed"
            print(f"Failed to trigger call for {customer.get('name', customer_id)}: {err_msg}")
            await db.customers.update_one(
                {"_id": customer["_id"]},
                {"$set": {"status": LeadStatus.FAILED.value, "last_call_error": err_msg}}
            )
            await manager.broadcast({
                "type": "lead_updated",
                "customer_id": customer_id,
                "status": LeadStatus.FAILED.value,
                "company_id": company_id,
            })

@app.post("/api/webhooks/vapi")
async def vapi_webhook(request: Request, background_tasks: BackgroundTasks):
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
            cust = await db.customers.find_one({"_id": ObjectId(customer_id)})
            if cust and cust.get("status") == LeadStatus.CALL_INITIATED.value:
                await db.customers.update_one(
                    {"_id": ObjectId(customer_id)},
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
        if not customer_id:
            print("Webhook received but no customer_id found in metadata.")
            return JSONResponse({"status": "ignored", "reason": "no customer_id"})

        call_id = str(call_data.get("id") or "unknown")
        if call_id != "unknown":
            existing_log = await db.call_logs.find_one({"vapi_call_id": call_id})
            if existing_log:
                return JSONResponse({"status": "duplicate_ignored", "vapi_call_id": call_id})

        transcript = message.get("transcript", "")
        summary = message.get("summary", "")

        artifact = message.get("artifact") or {}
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
            "created_at": datetime.utcnow().isoformat() + "Z",
        }
        if duration_seconds is not None:
            log_doc["duration_seconds"] = duration_seconds
        if recording_url:
            log_doc["recording_url"] = recording_url
        if ended_reason:
            log_doc["ended_reason"] = ended_reason
        if cost is not None:
            log_doc["cost"] = cost

        insert_res = await db.call_logs.insert_one(log_doc)
        log_id_str = str(insert_res.inserted_id)
        company_id_meta = str(metadata.get("company_id", "")) if metadata.get("company_id") else ""

        # Run LangGraph evaluation in background
        background_tasks.add_task(
            run_agentic_evaluation,
            customer_id,
            transcript,
            summary,
            log_id_str,
            company_id_meta,
        )

    return JSONResponse({"status": "success"})

async def run_agentic_evaluation(
    customer_id: str,
    transcript: str,
    summary: str,
    target_log_id: Optional[str] = None,
    company_id: str = "",
):
    """Run the 5-node forensic LangGraph pipeline for lead evaluation."""
    print(f"Running LangGraph evaluation for customer {customer_id}")
    initial_state = {
        "customer_id": customer_id,
        "company_id": company_id,
        "target_log_id": target_log_id,
        "dry_run": False,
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
        final_state = await app_graph.ainvoke(initial_state)
        print(
            f"Evaluation finished: {final_state['status_outcome']} "
            f"(confidence={final_state.get('confidence_score', 'N/A')}, "
            f"sentiment={final_state.get('sentiment', 'N/A')}, "
            f"source={final_state.get('evaluation_source', 'N/A')})"
        )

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
        if ObjectId.is_valid(customer_id):
            await db.customers.update_one(
                {"_id": ObjectId(customer_id)},
                {"$set": {"status": LeadStatus.NEEDS_REVIEW.value}}
            )
        # Broadcast failure update
        await manager.broadcast({
            "type": "lead_updated",
            "customer_id": customer_id,
            "status": LeadStatus.NEEDS_REVIEW.value
        })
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

class ResetPasswordRequest(BaseModel):
    email: str

@app.post("/api/auth/reset-password")
async def reset_password(req: ResetPasswordRequest):
    raw_email = req.email.strip()
    norm_email = raw_email.lower()
    user = await db.users.find_one({"$or": [{"email": norm_email}, {"email": raw_email}]})
    if not user:
        raise HTTPException(status_code=404, detail="Email not found in our system")
        
    # Generate temporary password
    alphabet = string.ascii_letters + string.digits
    temp_password = ''.join(secrets.choice(alphabet) for i in range(8))
    
    # Update hash
    new_hash = get_password_hash(temp_password)
    await db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"password_hash": new_hash}}
    )
    
    # In a real app we'd email this. For prototype we return it.
    return {"message": "Password reset successful", "temporary_password": temp_password}

@app.post("/api/auth/register")
async def register(req: RegisterRequest):
    raw_email = req.email.strip()
    norm_email = raw_email.lower()
    if not norm_email or not req.full_name.strip():
        raise HTTPException(status_code=400, detail="Full name and email are required")

    # Check if user exists (case-insensitive safe)
    existing_user = await db.users.find_one({"$or": [{"email": norm_email}, {"email": raw_email}]})
    if existing_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    user_data = {
        "full_name": req.full_name.strip(),
        "email": norm_email,
        "password_hash": get_password_hash(req.password),
        "role": "Admin",
        "settings": {
            "email_alerts": False,
            "auto_polling": True,
            "dark_mode": False
        }
    }
    result = await db.users.insert_one(user_data)
    
    # Generate token
    access_token = create_access_token(data={"sub": norm_email, "id": str(result.inserted_id)})
    return {"access_token": access_token, "token_type": "bearer", "user": {"id": str(result.inserted_id), "full_name": user_data["full_name"], "email": norm_email, "role": "Admin", "settings": user_data["settings"]}}

@app.post("/api/auth/login")
async def login(req: LoginRequest):
    raw_email = req.email.strip()
    norm_email = raw_email.lower()
    user = await db.users.find_one({"$or": [{"email": norm_email}, {"email": raw_email}]})
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    
    if not verify_password(req.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
        
    access_token = create_access_token(data={"sub": user["email"], "id": str(user["_id"])})
    return {
        "access_token": access_token, 
        "token_type": "bearer",
        "user": {
            "id": str(user["_id"]),
            "full_name": user["full_name"],
            "email": user["email"],
            "role": user.get("role", "Admin"),
            "settings": user.get("settings", {"email_alerts": False, "auto_polling": True, "dark_mode": False})
        }
    }

from fastapi import Depends
@app.get("/api/auth/me")
async def get_me(token_payload: dict = Depends(decode_access_token)):
    user_id = token_payload.get("id", "")
    user = await db.users.find_one({"_id": _parse_object_id(user_id, "user ID")})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
        
    return {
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
async def update_settings(req: SettingsRequest, token_payload: dict = Depends(decode_access_token)):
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
async def update_password(req: PasswordUpdateRequest, token_payload: dict = Depends(decode_access_token)):
    user_id = token_payload.get("id", "")
    user_obj_id = _parse_object_id(user_id, "user ID")
    user = await db.users.find_one({"_id": user_obj_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
        
    if not verify_password(req.current_password, user["password_hash"]):
        raise HTTPException(status_code=400, detail="Incorrect current password")
        
    new_hash = get_password_hash(req.new_password)
    await db.users.update_one(
        {"_id": user_obj_id},
        {"$set": {"password_hash": new_hash}}
    )
    return {"message": "Password updated successfully"}
# ---------------------------------------------------------------------------
# Notifications Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/notifications")
async def get_notifications(token_payload: dict = Depends(decode_access_token)):
    # In a real app we'd filter by user_id. Here we'll just get all or mock filter if we have multiple users
    # For now, let's fetch all notifications since there's typically only one main admin, 
    # but we can filter by user_id if we have one.
    user_id = token_payload.get("id")
    notifs = await db.notifications.find({"user_id": user_id}).sort("created_at", -1).limit(50).to_list(50)
    for n in notifs:
        n["_id"] = str(n["_id"])
    return {"notifications": notifs}

@app.put("/api/notifications/read-all")
async def mark_all_notifications_read(token_payload: dict = Depends(decode_access_token)):
    user_id = token_payload.get("id")
    await db.notifications.update_many(
        {"user_id": user_id, "is_read": False},
        {"$set": {"is_read": True}}
    )
    return {"message": "All notifications marked as read"}

@app.put("/api/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: str, token_payload: dict = Depends(decode_access_token)):
    await db.notifications.update_one(
        {"_id": _parse_object_id(notification_id, "notification ID")},
        {"$set": {"is_read": True}}
    )
    return {"message": "Notification marked as read"}

# ---------------------------------------------------------------------------
# WebSocket Endpoint for Real-Time Updates
# ---------------------------------------------------------------------------

@app.websocket("/api/ws/leads")
async def websocket_leads_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(websocket)
        print("WebSocket disconnected")

# ---------------------------------------------------------------------------
# Company Management Endpoints
# ---------------------------------------------------------------------------

class InstructionsRequest(BaseModel):
    instructions: str

@app.put("/api/companies/{company_id}/instructions")
async def update_company_instructions(company_id: str, req: InstructionsRequest):
    """Update the AI agent instructions for a specific company/tenant."""
    result = await db.companies.update_one(
        {"_id": _parse_object_id(company_id, "company ID")},
        {"$set": {"instructions": req.instructions}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Company not found")
    return {"message": "Instructions updated successfully"}

@app.get("/api/customers/{company_id}/export")
async def export_customers_csv(company_id: str):
    """Export all customers for a company as a CSV file."""
    from fastapi.responses import StreamingResponse
    import io
    import csv

    customers = await db.customers.find({"company_id": company_id}).to_list(500)
    company = await db.companies.find_one({"_id": _parse_object_id(company_id, "company ID")})
    company_name = company.get("name", "Company") if company else "Company"

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Name",
        "Phone",
        "Email",
        "Status",
        "Created At",
        "Sentiment",
        "Confidence",
        "Review Notes",
        "Sentiment Score",
        "Tone",
        "Confidence Tier",
    ])
    for c in customers:
        writer.writerow([
            c.get("name", ""),
            c.get("phone_number", ""),
            c.get("email", ""),
            c.get("status", ""),
            c.get("created_at", ""),
            c.get("sentiment", ""),
            c.get("confidence_score", ""),
            c.get("review_notes", ""),
            c.get("sentiment_score", ""),
            c.get("tone_label", ""),
            c.get("confidence_tier", ""),
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={company_name.replace(' ', '_')}_leads.csv"}
    )

# ---------------------------------------------------------------------------
# Call Logs & Analytics Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/call-logs/{company_id}")
async def get_call_logs(company_id: str):
    """Return all call logs for customers belonging to this company.

    Joins each call log with the customer record to include the customer's
    name, phone number, and email alongside the log data.
    """
    # First, find all customer IDs belonging to this company
    customers = await db.customers.find(
        {"company_id": company_id}
    ).to_list(500)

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
async def re_evaluate_call_log(log_id: str):
    """Re-run the 5-node LangGraph sentiment & calibrated scoring pipeline on an existing call log."""
    obj_id = _parse_object_id(log_id, "call log ID")
    log = await db.call_logs.find_one({"_id": obj_id})
    if not log:
        raise HTTPException(status_code=404, detail="Call log not found")

    customer_id = str(log.get("customer_id", ""))
    customer = (
        await db.customers.find_one({"_id": ObjectId(customer_id)})
        if ObjectId.is_valid(customer_id)
        else None
    )
    company_id = str(customer.get("company_id", "")) if customer else ""

    await run_agentic_evaluation(
        customer_id=customer_id,
        transcript=log.get("transcript", ""),
        summary=log.get("summary", ""),
        target_log_id=log_id,
        company_id=company_id,
    )

    updated = await db.call_logs.find_one({"_id": obj_id})
    if not updated:
        raise HTTPException(status_code=404, detail="Call log not found after re-evaluation")

    updated["_id"] = str(updated["_id"])
    if customer:
        updated["customer_name"] = customer.get("name", "Unknown")
        updated["phone_number"] = customer.get("phone_number", "")
        updated["email"] = customer.get("email", "")
    return {"call_log": updated}


@app.post("/api/agent/simulate")
async def simulate_langgraph_evaluation(req: AgentSimulationRequest):
    """Dry-run the 5-node LangGraph pipeline against any prompt/transcript without mutating CRM state."""
    if not req.transcript or not req.transcript.strip():
        raise HTTPException(status_code=400, detail="transcript is required")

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


@app.get("/api/analytics/{company_id}")
async def get_analytics(company_id: str):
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
        {"company_id": company_id}
    ).to_list(500)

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
