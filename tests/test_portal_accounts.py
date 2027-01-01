"""Client portal: client accounts, release approval, requests with a conversation, demos."""
from fastapi.testclient import TestClient

from app.main import app
from app.models.approval import ApprovalChecklistItem, ApprovalRequest
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.portal import PortalReleaseDecision
from app.models.project import Project
from app.models.release import Release, ReleaseItem


def _world(db, tenant, user):
    c = Client(name="NITC", tenant_id=tenant.id, contact_email="pmo@nitc.example.com", account_manager_id=user.id)
    other = Client(name="Other", tenant_id=tenant.id)
    db.add_all([c, other])
    db.flush()
    p = Project(name="CloudGate", client_id=c.id, tenant_id=tenant.id, uat_url="https://uat.cloudgate.example.com", project_manager_id=user.id)
    q = Project(name="Secret", client_id=other.id, tenant_id=tenant.id)
    db.add_all([p, q])
    db.flush()
    it = BacklogItem(project_id=p.id, tenant_id=tenant.id, title="Vendor onboarding", current_phase="UAT")
    db.add(it)
    db.flush()
    r = Release(project_id=p.id, tenant_id=tenant.id, version="0.9.0", name="Marketplace", status="UAT", release_notes="First public version.")
    r2 = Release(project_id=q.id, tenant_id=tenant.id, version="1.0.0", name="Hidden", status="UAT")
    db.add_all([r, r2])
    db.flush()
    db.add(ReleaseItem(release_id=r.id, backlog_item_id=it.id, tenant_id=tenant.id))
    gate = ApprovalRequest(project_id=p.id, tenant_id=tenant.id, title="Testing → UAT", request_type="release_gate", release_id=r.id, target_phase="UAT", status="Approved")
    db.add(gate)
    db.flush()
    db.add(ApprovalChecklistItem(request_id=gate.id, tenant_id=tenant.id, text="SIT passed: 142/142", verified=True, evidence_url="https://docs.example.com/sit"))
    db.commit()
    return c, p, q, r, r2


def _portal(token=None):
    tc = TestClient(app)
    if token:
        tc.headers.update({"Authorization": f"Bearer {token}"})
    return tc


def _login(email="jane@nitc.example.com", password="welcome123"):
    r = _portal().post("/api/portal/login", json={"email": email, "password": password})
    return r


def _make_account(client, c, email="jane@nitc.example.com"):
    r = client.post(f"/api/clients/{c.id}/users", json={"name": "Jane Smith", "email": email, "password": "welcome123"})
    assert r.status_code == 201, r.text
    return r.json()


def test_team_adds_client_account_and_client_signs_in(client, db, auth_user):
    c, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    db.refresh(c)
    assert c.portal_enabled
    r = _login()
    assert r.status_code == 200, r.text
    assert r.json()["user"]["name"] == "Jane Smith"
    assert _login(password="wrongpass1").status_code == 401


def test_approvals_show_details_and_only_own_projects(client, db, auth_user):
    c, p, q, r, r2 = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    tok = _login().json()["access_token"]
    rows = _portal(tok).get("/api/portal/approvals").json()
    assert [x["id"] for x in rows] == [r.id]
    a = rows[0]
    assert a["uat_url"] == "https://uat.cloudgate.example.com"
    assert a["notes"] == "First public version."
    assert a["items"][0]["title"] == "Vendor onboarding"
    assert a["qa"]["checks"][0]["evidence_url"] == "https://docs.example.com/sit"


def test_release_decision(client, db, auth_user):
    c, p, q, r, r2 = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    pc = _portal(_login().json()["access_token"])
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Changes requested"}).status_code == 422
    res = pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Approved", "comment": "Looks good"})
    assert res.status_code == 201, res.text
    assert res.json()["my_decision"] == "Approved"
    assert db.query(PortalReleaseDecision).count() == 1
    assert pc.post(f"/api/portal/releases/{r2.id}/decision", json={"decision": "Approved"}).status_code == 404
    team = client.get(f"/api/releases/{r.id}/client-decisions").json()
    assert team[0]["decision"] == "Approved" and team[0]["author_name"] == "Jane Smith"
    history = pc.get("/api/portal/history")
    assert history.status_code == 200, history.text
    assert history.json()["items"][0]["project_name"] == p.name
    assert history.json()["items"][0]["title"] == "Approved: v0.9.0 Marketplace"
    assert history.json()["items"][0]["comment"] == "Looks good"
    assert "Hidden" not in str(history.json())


def test_requests_and_conversation(client, db, auth_user):
    c, p, q, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    pc = _portal(_login().json()["access_token"])
    assert pc.post("/api/portal/requests", json={"project_id": q.id, "title": "x"}).status_code == 404
    req = pc.post("/api/portal/requests", json={"project_id": p.id, "title": "Export to Excel", "description": "Finance needs it"})
    assert req.status_code == 201, req.text
    rid = req.json()["id"]
    it = db.query(BacklogItem).filter(BacklogItem.id == rid).first()
    assert it.requested_by_client_user_id and it.project_id == p.id
    pc.post(f"/api/portal/requests/{rid}/messages", json={"body": "Can it be weekly?"})
    team = client.post(f"/api/items/{rid}/client-messages", json={"body": "Yes, weekly works."})
    assert team.status_code == 201, team.text
    detail = pc.get(f"/api/portal/requests/{rid}").json()
    assert [m["from_client"] for m in detail["messages"]] == [True, False]
    assert detail["progress"]["steps"][0] == "Received"
    # Team can't open a client conversation on an internal item.
    internal = db.query(BacklogItem).filter(BacklogItem.title == "Vendor onboarding").first()
    assert client.post(f"/api/items/{internal.id}/client-messages", json={"body": "hi"}).status_code == 409


def test_demo_request_flow(client, db, auth_user):
    c, p, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    pc = _portal(_login().json()["access_token"])
    assert pc.post("/api/portal/demos", json={"project_id": p.id, "scope": "Vendor flow", "preferred_times": []}).status_code == 422
    d = pc.post("/api/portal/demos", json={"project_id": p.id, "scope": "Vendor flow", "preferred_times": ["2027-01-10T10:00"]}).json()
    upd = client.put(f"/api/demos/{d['id']}", json={"action": "propose", "at": "2027-01-11T14:00", "note": "Team is offsite on the 10th"})
    assert upd.json()["status"] == "Proposed"
    acc = pc.post(f"/api/portal/demos/{d['id']}/accept").json()
    assert acc["status"] == "Scheduled" and acc["scheduled_at"] == "2027-01-11T14:00"
    assert client.put(f"/api/demos/{d['id']}", json={"action": "complete"}).json()["status"] == "Completed"
    assert client.get(f"/api/projects/{p.id}/demos").json()[0]["status"] == "Completed"


def test_deactivated_account_is_signed_out(client, db, auth_user):
    c, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    cu = _make_account(client, c)
    tok = _login().json()["access_token"]
    assert _portal(tok).get("/api/portal/me").status_code == 200
    client.put(f"/api/clients/{c.id}/users/{cu['id']}", json={"is_active": False})
    assert _portal(tok).get("/api/portal/me").status_code == 401
    assert _login().status_code == 401


def test_legacy_passcode_session_is_read_only(client, db, auth_user):
    c, p, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    code = client.post(f"/api/clients/{c.id}/portal", json={"passcode": "legacy-code-1"}).json()["passcode"]
    r = _portal().post("/api/portal/login", json={"email": "pmo@nitc.example.com", "passcode": code})
    assert r.status_code == 200
    pc = _portal(r.json()["access_token"])
    assert pc.get("/api/portal/overview").status_code == 200
    assert pc.post("/api/portal/requests", json={"project_id": p.id, "title": "x"}).status_code == 403
