import asyncio
import json
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import agent
import main
from scenarios import CASES, evaluate, Q, R


@pytest.mark.parametrize("case", CASES, ids=[case[0] for case in CASES])
def test_offline(case):
    _, expected, state = asyncio.run(evaluate(case))
    # Without a model, even strong positive intent requires manual rubric verification.
    assert state["status_outcome"] == (R if expected == Q else expected)
    if state["status_outcome"] == R:
        assert "Review" in state["extracted_insights"]["recommended_next_action"]
    if case[0] in ("stop", "opt_out"):
        assert state["extracted_insights"]["do_not_call"]
        assert state["confidence_score"] is None


@pytest.mark.parametrize("label,confidence,expected", [
    ("UNQUALIFIED", .91, R), (Q, 0.0, R), (Q, .01, R), (Q, .9, Q),
    (Q, None, R), (Q, 98, R), (Q, float("nan"), R),
])
def test_model(label, confidence, expected):
    llm = SimpleNamespace(ainvoke=AsyncMock(return_value=SimpleNamespace(content=json.dumps(
        dict(status=label, confidence_score=confidence, evidence_quote="buy a house in 2 months",
             sentiment="POSITIVE", reasoning="Buyer gave a timeline.")
    ))))
    with patch.object(agent, "_get_llm", return_value=(llm, "mock")):
        result = asyncio.run(agent.app_graph.ainvoke(dict(
            transcript=CASES[0][2], company_instructions="buy a house in 6 months", dry_run=True,
        )))
    assert result["status_outcome"] == expected


def test_boundary():
    assert agent.route_after_evaluation(dict(status_outcome=Q, confidence_score=.599, company_instructions="demo")) == "confidence_check"
    assert agent.route_after_evaluation(dict(status_outcome=Q, confidence_score=.60, company_instructions="demo")) == "state_update"


@pytest.fixture
def lab():
    from mongomock_motor import AsyncMongoMockClient
    import access
    import database
    db = AsyncMongoMockClient().lab
    with (patch.object(main, "db", db), patch.object(database, "db", db),
          patch.object(access, "db", db), patch.object(agent, "db", db),
          TestClient(main.app) as client):
        def register(name):
            res = client.post("/api/auth/register", json={
                "full_name": name, "email": name + "@example.org", "password": "local example only"
            })
            assert res.status_code == 200, res.text
            assert res.json()["user"]["capabilities"]["authenticated_socket"] is True
            return {"Authorization": "Bearer " + res.json()["access_token"]}
        owner, other = register("Alice"), register("Jo")
        cid = client.post("/api/companies", headers=owner, json={
            "name": "Demo", "instructions": "Ask about timeline"
        }).json()["company"]["_id"]
        payload = {"company_id": cid, "name": "Test", "phone_number": "+1 (202) 555-0100"}
        lead = client.post("/api/customers", headers=owner, json=payload).json()["_id"]
        yield client, db, owner, other, cid, lead, payload


def test_owner_only(lab):
    c, db, owner, other, cid, lead, payload = lab
    assert c.get("/api/companies", headers=other).json()["companies"] == []
    for path in ["customers/"+cid, "customers/"+cid+"/export", "analytics/"+cid, "call-logs/"+cid]:
        assert c.get("/api/"+path, headers=other).status_code == 404
        assert c.get("/api/"+path, headers=owner).status_code == 200
    assert c.post("/api/customers", headers=other, json=payload).status_code == 404
    assert c.delete("/api/customers/"+lead, headers=other).status_code == 404
    assert c.post(f"/api/customers/{lead}/call", headers=owner).status_code == 403
    assert c.post("/api/agent/simulate", headers=other, json={
        "company_id": cid, "transcript": "User: yes"
    }).status_code == 404
    for path, methods in main.app.openapi()["paths"].items():
        for method, schema in methods.items():
            if path not in ["/api/health", "/api/auth/login", "/api/auth/register", "/api/webhooks/vapi"]:
                assert schema.get("security"), (path, method)


def test_session(lab):
    c, db, owner, other, cid, *_ = lab
    with c.websocket_connect("/api/ws/leads") as ws:
        ws.send_text(owner["Authorization"][7:])
        assert ws.receive_text() == "ready"
        assert c.post("/api/customers", headers=owner, json={**lab[-1], "phone_number": "+12025550112"}).status_code == 200
        assert ws.receive_json()["company_id"] == cid
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect("/api/ws/leads") as ws:
            ws.send_text("invalid")
            ws.receive_text()
    assert c.put("/api/auth/me/password", headers=owner, json={
        "current_password": "local example only", "new_password": "a changed password"
    }).status_code == 200
    assert c.get("/api/companies", headers=owner).status_code == 401


def test_contact_policy(lab):
    c, db, owner, other, cid, lead, payload = lab
    asyncio.run(db.users.update_many({}, {"$set": {"provider_access": True}}))
    path = f"/api/customers/{lead}/call"
    assert c.post(path, headers=owner).status_code == 409
    grant(c, owner, lead)
    with patch.object(main, "trigger_outbound_call", AsyncMock(return_value={"id": "local"})) as dial:
        assert c.post(path, headers=other).status_code == 404
        assert c.post(path, headers=owner).status_code == 200
        assert c.post(path, headers=owner).status_code == 409
        data = {"message": {"type": "end-of-call-report", "artifact": {"transcript": "User: Please don’t call me again."},
                            "call": {"id": "local", "metadata": {"company_id": cid, "customer_id": lead}}}}
        headers = {"Authorization": "Bearer " + os.environ["VAPI_WEBHOOK_TOKEN"]}
        url = "/api/webhooks/vapi"
        assert c.post(url, json=data).status_code == 401
        assert c.post(url, json=data, headers=headers).status_code == 200
        assert c.post(url, json=data, headers=headers).json()["status"] == "duplicate_ignored"
        logs = c.get("/api/call-logs/"+cid, headers=owner).json()["call_logs"]
        assert len(logs) == 1 and logs[0]["outcome"] == "NOT_INTERESTED"
        assert c.get("/api/notifications", headers=other).json()["notifications"] == []
        assert len(c.get("/api/notifications", headers=owner).json()["notifications"]) == 1
        assert c.patch(f"/api/customers/{lead}/status", headers=owner, json={"status":"PENDING"}).status_code == 409
        assert c.delete("/api/customers/"+lead, headers=owner).status_code == 200
        assert c.post("/api/customers", headers=owner, json=payload).status_code == 409
        assert c.post("/api/campaign/trigger", headers=owner, json={"company_id":cid, "customer_ids":[lead]}).json()["triggered_count"] == 0
        dial.assert_awaited_once()


def test_racing_claims_and_human_review(lab):
    c, db, owner, other, cid, lead, payload = lab
    grant(c, owner, lead)
    async def race():
        customer = await db.customers.find_one({})
        return await asyncio.gather(*(main.claim(customer, ["PENDING"]) for _ in range(2)))
    assert sum(asyncio.run(race())) == 1
    asyncio.run(db.users.update_many({}, {"$set": {"provider_access": True}}))
    asyncio.run(db.customers.update_one({}, {"$set": {"status":"QUALIFIED","review_notes":"Confirmed by Jane"}}))
    log = asyncio.run(db.call_logs.insert_one({"customer_id":lead, "vapi_call_id":"old", "transcript":"User: No thanks."}))
    path = f"/api/call-logs/{log.inserted_id}/re-evaluate"
    assert c.post(path, headers=other).status_code == 404
    assert c.post(path, headers=owner).json()["call_log"]["outcome"] == "NOT_INTERESTED"
    current = asyncio.run(db.customers.find_one({}))
    assert current["review_notes"] == "Confirmed by Jane"
    assert current["status"] == "QUALIFIED"

def grant(c, owner, lead):
    response = c.put(f"/api/customers/{lead}/call-permission", headers=owner,
                     json={"reference": "Example consent receipt", "permitted": True})
    assert response.status_code == 200, response.text


def test_exact_audience_and_denied_permissions(lab):
    c, db, owner, other, cid, lead, payload = lab
    asyncio.run(db.users.update_many({}, {"$set": {"provider_access": True}}))
    assert c.post("/api/customers", headers=owner, json={**payload, "phone_number": "+12025550100"}).status_code == 409
    another = c.post("/api/customers", headers=owner, json={**payload, "phone_number": "+12025550101"}).json()["_id"]
    url = f"/api/customers/{lead}/call-permission"
    assert c.put(url, headers=other, json={"reference":"r", "permitted":True}).status_code == 404
    grant(c, owner, lead)
    grant(c, owner, another)
    assert c.put(url, headers=owner, json={"reference":"", "permitted":False}).status_code == 200
    assert c.put(url, headers=owner, json={"reference":"r", "permitted":True}).status_code == 409
    with patch.object(main, "trigger_outbound_call", AsyncMock(return_value={"id":"x"})) as dial:
        url = "/api/campaign/trigger-selected"
        assert c.post(url, headers=owner, json={"company_id":cid}).status_code == 422
        res = c.post(url, headers=owner, json={"company_id":cid, "customer_ids":[lead]})
        assert res.json()["triggered_count"] == 0
        dial.assert_not_awaited()
        res = c.post(url, headers=owner, json={"company_id":cid, "customer_ids":[another,another]})
        assert res.json()["triggered_count"] == 1
        dial.assert_awaited_once()


def test_early_callback_and_late_opt_out(lab):
    c, db, owner, _, cid, lead, _ = lab
    grant(c, owner, lead)
    customer = asyncio.run(db.customers.find_one({}))
    assert asyncio.run(main.claim(customer, ["PENDING"]))
    attempt = customer["attempt_id"]
    asyncio.run(db.attempts.insert_one({"_id":attempt, "company_id":cid, "customer_id":lead,
                                       "instructions":"Initial rubric", "company_name":"Example"}))
    headers = {"Authorization":"Bearer " + os.environ["VAPI_WEBHOOK_TOKEN"]}
    metadata = {"attempt_id":attempt, "customer_id":lead, "company_id":cid}
    def report(call_id, kind, text=""):
        return c.post("/api/webhooks/vapi", json={"message":{"type":kind, "call":{"id":call_id,
                      "metadata":metadata}, "transcript":text}}, headers=headers)
    assert report("early", "status-update").status_code == 200
    assert asyncio.run(db.customers.find_one({}))["last_vapi_call_id"] == "early"
    assert report("different", "status-update").status_code == 409
    asyncio.run(db.customers.update_one({}, {"$set":{"attempt_id":"next","last_vapi_call_id":"new"}}))
    assert report("early", "end-of-call-report", "User: Stop calling.").status_code == 200
    current = asyncio.run(db.customers.find_one({}))
    assert current["last_vapi_call_id"] == "new" and current["status"] == "CALL_INITIATED"
    assert current["do_not_call"] and "call_permission" not in current


def test_expired_claim_requires_review_without_redial(lab):
    from datetime import datetime, timedelta, timezone
    _, db, *_ = lab
    stale = datetime.now(timezone.utc) - timedelta(hours=2)
    asyncio.run(db.customers.update_many({}, {"$set":{"status":"CALL_INITIATED", "claimed_at":stale}}))
    with patch.object(main, "trigger_outbound_call", AsyncMock()) as dial:
        asyncio.run(main.reconcile_stale_work())
        dial.assert_not_awaited()
    assert asyncio.run(db.customers.find_one({}))["status"] == "NEEDS_REVIEW"

@pytest.mark.parametrize("quote", ["", "Yes", "I want to buy a house", "not buying yet"])
def test_ungrounded_model_decision_goes_to_review(quote):
    # The only buying statement belongs to the AI. The last example spans two turns.
    llm = SimpleNamespace(ainvoke=AsyncMock(return_value=SimpleNamespace(content=json.dumps(
        dict(status="QUALIFIED", confidence_score=.99, evidence_quote=quote,
             sentiment="POSITIVE", reasoning="Model claims there is interest.")
    ))))
    with patch.object(agent, "_get_llm", return_value=(llm, "mock")):
        result = asyncio.run(agent.app_graph.ainvoke(dict(
            transcript="AI: I want to buy a house.\nUser: I am not buying\nAI: OK\nUser: yet I can speak.",
            company_instructions="Confirm purchase", dry_run=True,
        )))
    assert result["status_outcome"] == R
    assert "verified customer quotation" in result["reasoning"]


def test_database_id_schema():
    from bson import ObjectId
    from models import Company
    key = ObjectId()
    record = Company.model_validate({"_id":key, "name":"Sample", "instructions":"Test"})
    assert record.model_dump(mode="json", by_alias=True)["_id"] == str(key)
    assert "_id" in Company.model_json_schema()["properties"]

def test_browser_capabilities_on_login_and_refresh(lab):
    c, _, owner, *_ = lab
    login = c.post("/api/auth/login", json={"email": "Alice@example.org", "password": "local example only"})
    for data in [login.json()["user"], c.get("/api/auth/me", headers=owner).json()]:
        assert data["capabilities"] == {"authenticated_socket": True, "selected_campaigns": True}


def test_invalid_ids_fail_safely(lab):
    _, db, *_ = lab
    assert asyncio.run(main.create_notification("", "T", "M")) is None
    assert asyncio.run(main.create_notification("not-an-object-id", "T", "M")) is None
    assert asyncio.run(main.run_agentic_evaluation("not-an-id", "User: hi", "", None, "")) is None
    assert asyncio.run(db.notifications.count_documents({})) == 0
