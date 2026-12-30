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
        dict(status=label, confidence_score=confidence, sentiment="POSITIVE", reasoning="Buyer gave a timeline.")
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
        c.post("/api/customers", headers=owner, json=lab[-1])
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
        assert c.post("/api/campaign/trigger", headers=owner, json={"company_id":cid}).json()["triggered_count"] == 0
        dial.assert_awaited_once()


def test_racing_claims_and_human_review(lab):
    c, db, owner, other, cid, lead, payload = lab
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
