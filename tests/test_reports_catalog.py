"""Reports: a catalog given to roles by the Company Admin; client updates reach the portal."""
from fastapi.testclient import TestClient

from app.main import app
from app.models.client import Client
from app.models.project import Project
from app.models.tenant import TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password


def _member(db, tenant, system_role="member", email="tm@example.com"):
    u = User(email=email, name="Team Person", hashed_password=hash_password("whatever1"), system_role=system_role, active_tenant_id=tenant.id)
    db.add(u)
    db.flush()
    db.add(TenantMembership(user_id=u.id, tenant_id=tenant.id, role="member"))
    db.commit()
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    return u, tc


def _project(db, tenant):
    c = Client(name="NITC", tenant_id=tenant.id)
    db.add(c)
    db.flush()
    p = Project(name="PNU Cloud", client_id=c.id, tenant_id=tenant.id)
    db.add(p)
    db.commit()
    return c, p


def test_company_admin_sees_every_report_and_can_configure(client, db, auth_user):
    data = client.get("/api/reports/catalog").json()
    assert data["can_configure"] is True
    assert {r["id"] for r in data["reports"]} == {"status", "exec_weekly", "pm_weekly", "approver_gate", "client", "team_daily"}


def test_team_member_gets_only_granted_reports(client, db, auth_user):
    _, tc = _member(db, auth_user["tenant"])
    ids = {r["id"] for r in tc.get("/api/reports/catalog").json()["reports"]}
    assert "exec_weekly" not in ids and "client" not in ids and "team_daily" in ids
    assert tc.get("/api/reports/settings").status_code == 403


def test_settings_change_access_and_turn_off(client, db, auth_user):
    _, tc = _member(db, auth_user["tenant"])
    r = client.put("/api/reports/settings", json={"reports": {
        "exec_weekly": {"enabled": True, "roles": ["team_member"]},
        "team_daily": {"enabled": False, "roles": ["team_member"]},
    }})
    assert r.status_code == 200, r.text
    ids = {x["id"] for x in tc.get("/api/reports/catalog").json()["reports"]}
    assert "exec_weekly" in ids and "team_daily" not in ids
    assert client.put("/api/reports/settings", json={"reports": {"nope": {"roles": []}}}).status_code == 422
    assert client.put("/api/reports/settings", json={"reports": {"status": {"roles": ["wizard"]}}}).status_code == 422


def test_draft_and_send_respect_access(client, db, auth_user):
    _, p = _project(db, auth_user["tenant"])
    _, tc = _member(db, auth_user["tenant"])
    assert tc.post(f"/api/projects/{p.id}/reports/draft", json={"audience": "exec_weekly"}).status_code == 403
    client.put("/api/reports/settings", json={"reports": {"status": {"enabled": False, "roles": []}}})
    assert tc.post(f"/api/projects/{p.id}/reports/send", json={}).status_code == 403


def test_status_catalog_card_generates_real_project_snapshot(client, db, auth_user):
    _, p = _project(db, auth_user["tenant"])
    draft = client.post(f"/api/projects/{p.id}/reports/draft", json={"audience": "status"})
    assert draft.status_code == 200, draft.text
    assert draft.json()["audience"] == "status"
    assert p.name in draft.json()["markdown"]
    assert draft.json()["degraded"] is False


def test_sent_reports_and_client_portal_feed(client, db, auth_user):
    c, p = _project(db, auth_user["tenant"])
    client.post(f"/api/projects/{p.id}/reports/send", json={"audience": "client", "markdown": "## Verdict\nOn track."})
    client.post(f"/api/projects/{p.id}/reports/send", json={"audience": "pm_weekly", "markdown": "## Internal\nGate ageing."})
    sent = client.get("/api/reports/sent").json()
    assert {s["report_id"] for s in sent} == {"client", "pm_weekly"}
    # client portal shows only the client update
    client.post(f"/api/clients/{c.id}/users", json={"name": "Jane", "email": "jane@nitc.example.com", "password": "welcome123"})
    tok = TestClient(app).post("/api/portal/login", json={"email": "jane@nitc.example.com", "password": "welcome123"}).json()["access_token"]
    pc = TestClient(app)
    pc.headers.update({"Authorization": f"Bearer {tok}"})
    rows = pc.get("/api/portal/reports").json()
    assert len(rows) == 1 and "On track" in rows[0]["markdown"]
