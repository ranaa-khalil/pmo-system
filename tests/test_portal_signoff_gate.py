"""The redesigned portal's sign-off and request buttons go through the same rules as the rest."""
from app.config import settings
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.release import Release
from app.routers.release_gates import _create_phase_approval
from app.services.client_gate import CLIENT_STEP_ROLE
from tests.test_portal_accounts import _login, _make_account, _portal, _world


def _steps(db, r):
    gate = db.query(ApprovalRequest).filter(ApprovalRequest.release_id == r.id, ApprovalRequest.status == "Pending").first()
    return gate, db.query(ApprovalStep).filter(ApprovalStep.request_id == gate.id).order_by(ApprovalStep.step_order).all()


def test_signoff_approve_completes_client_step_and_keeps_release_in_uat(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    pc = _portal(_login().json()["access_token"])
    res = pc.post("/api/portal/signoff", json={"release_id": r.id, "action": "approve"})
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "UAT" and res.json()["client_step"] == "Approved"
    db.expire_all()
    _, steps = _steps(db, r)
    assert steps[0].role_name == CLIENT_STEP_ROLE and steps[0].status == "Approved"
    assert steps[1].status == "Pending"  # the team still signs off
    assert db.get(Release, r.id).status == "UAT"


def test_signoff_changes_keeps_uat_and_release_notes(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    pc = _portal(_login().json()["access_token"])
    assert pc.post("/api/portal/signoff", json={"release_id": r.id, "action": "changes"}).status_code == 422
    res = pc.post("/api/portal/signoff", json={"release_id": r.id, "action": "changes", "comment": "Labels cut off"})
    assert res.status_code == 200, res.text
    db.expire_all()
    rel = db.get(Release, r.id)
    assert rel.status == "UAT" and rel.release_notes == "First public version."
    _, steps = _steps(db, r)
    assert steps[0].status == "Pending" and "Labels cut off" in steps[0].comment
    # after approval, a second decision is refused
    pc.post("/api/portal/signoff", json={"release_id": r.id, "action": "approve"})
    assert pc.post("/api/portal/signoff", json={"release_id": r.id, "action": "changes", "comment": "x"}).status_code == 409


def test_request_form_request_reaches_the_team(client, db, auth_user):
    c, p, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    pc = _portal(_login().json()["access_token"])
    res = pc.post("/api/portal/request-summary", json={"project_id": p.id, "title": "Export to Excel", "details": "Monthly"})
    assert res.status_code == 200, res.text
    item_id = res.json()["id"]
    act = client.get(f"/api/projects/{p.id}/client-activity").json()
    assert any(x["id"] == item_id and x["requested_by"] == "Jane Smith" for x in act["requests"])
    thread = client.get(f"/api/items/{item_id}/client-messages").json()
    assert thread["is_client_request"] is True
    assert client.post(f"/api/items/{item_id}/client-messages", json={"body": "On it"}).status_code == 201
    assert any(m["body"] == "On it" for m in pc.get(f"/api/portal/requests/{item_id}").json()["messages"])


def test_team_sees_requests_from_code_sign_in_too(client, db, auth_user):
    c, p, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    it = BacklogItem(project_id=p.id, tenant_id=p.tenant_id, title="From the form", source="Client request", current_phase="Planning")
    db.add(it)
    db.commit()
    act = client.get(f"/api/projects/{p.id}/client-activity").json()
    assert any(x["id"] == it.id and x["requested_by"] == "The client" for x in act["requests"])


def test_sign_in_code_is_not_returned_in_production(client, db, auth_user, monkeypatch):
    c, *_ = _world(db, auth_user["tenant"], auth_user["user"])
    c.portal_enabled = True
    db.commit()
    monkeypatch.setattr(settings, "env", "production")
    res = _portal().post("/api/portal/request-code", json={"contact_email": c.contact_email})
    assert res.status_code == 200 and "code" not in res.json()
    monkeypatch.setattr(settings, "env", "development")
    assert "code" in _portal().post("/api/portal/request-code", json={"contact_email": c.contact_email}).json()
