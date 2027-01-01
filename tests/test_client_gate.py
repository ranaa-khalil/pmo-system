"""Client acceptance is a real step in the release's UAT gate."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.approval import ApprovalChecklistItem, ApprovalRequest, ApprovalStep
from app.models.guest_link import ApprovalGuestLink
from app.models.release import Release
from app.models.tenant import TenantMembership
from app.models.user import User
from app.routers.release_gates import _create_phase_approval
from app.services.auth import create_access_token, hash_password
from app.services.client_gate import CLIENT_STEP_ROLE
from tests.test_portal_accounts import _login, _make_account, _portal, _world


def _gate(db, r):
    return db.query(ApprovalRequest).filter(ApprovalRequest.release_id == r.id, ApprovalRequest.status == "Pending").order_by(ApprovalRequest.id.desc()).first()


def _steps(db, gate):
    return db.query(ApprovalStep).filter(ApprovalStep.request_id == gate.id).order_by(ApprovalStep.step_order).all()


def test_client_step_leads_the_uat_gate_and_only_the_client_decides_it(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    gate = _gate(db, r)
    steps = _steps(db, gate)
    assert [s.role_name for s in steps][0] == CLIENT_STEP_ROLE and len(steps) == 2
    # the team can't decide the client's step
    assert client.post(f"/api/approvals/{gate.id}/steps/{steps[0].id}/approve", json={}).status_code == 403
    assert client.post(f"/api/approvals/{gate.id}/steps/{steps[0].id}/reject", json={}).status_code == 403
    # nor can it jump past it
    assert client.post(f"/api/approvals/{gate.id}/steps/{steps[1].id}/approve", json={}).status_code == 400

    pc = _portal(_login().json()["access_token"])
    rel = next(x for x in pc.get("/api/portal/approvals").json() if x["id"] == r.id)
    assert rel["gate"]["client_step"] == "Pending"
    assert pc.get("/api/portal/me").json()["counts"]["approvals"] >= 1

    # changes requested: the step stays open, the release stays in UAT
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Changes requested", "comment": "Arabic labels are cut off"}).status_code == 201
    db.expire_all()
    s0 = _steps(db, gate)[0]
    assert s0.status == "Pending" and "Arabic labels" in s0.comment

    # approve: the step closes and the team's gate-keeper is next
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Approved"}).status_code == 201
    db.expire_all()
    s = _steps(db, gate)
    assert s[0].status == "Approved" and s[1].status == "Pending"
    assert db.query(ApprovalRequest).get(gate.id).current_step == s[1].step_order
    assert db.query(Release).get(r.id).status == "UAT"  # the team still signs off
    # a second decision after approval is refused
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Changes requested", "comment": "x"}).status_code == 409


def test_adding_the_first_client_user_adds_the_step_to_an_open_gate(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    gate = _gate(db, r)
    assert [s.role_name for s in _steps(db, gate)] != [CLIENT_STEP_ROLE]
    assert all(s.role_name != CLIENT_STEP_ROLE for s in _steps(db, gate))
    _make_account(client, c)
    db.expire_all()
    assert _steps(db, gate)[0].role_name == CLIENT_STEP_ROLE


def test_no_portal_users_means_no_client_step(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    assert all(s.role_name != CLIENT_STEP_ROLE for s in _steps(db, _gate(db, r)))


def _gate_with_client(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    gate = _gate(db, r)
    return p, gate, _steps(db, gate)[0]


def _team_member(db, tenant, role="member"):
    u = User(email=f"{role}@example.com", name=role, hashed_password=hash_password("whatever1"),
             system_role="member", active_tenant_id=tenant.id)
    db.add(u)
    db.flush()
    db.add(TenantMembership(user_id=u.id, tenant_id=tenant.id, role=role))
    db.commit()
    api = TestClient(app)
    api.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    return u, api


def test_a_team_member_cannot_skip_the_client_step(client, db, auth_user):
    _, gate, step = _gate_with_client(client, db, auth_user)
    _, api = _team_member(db, auth_user["tenant"])
    assert api.post(f"/api/approvals/{gate.id}/steps/{step.id}/skip", json={}).status_code == 403
    db.refresh(step)
    assert step.status == "Pending"


def test_the_project_manager_can_skip_the_client_step(client, db, auth_user):
    p, gate, step = _gate_with_client(client, db, auth_user)
    u, api = _team_member(db, auth_user["tenant"])
    p.project_manager_id = u.id
    db.commit()
    assert api.post(f"/api/approvals/{gate.id}/steps/{step.id}/skip", json={}).status_code == 200


def test_a_company_admin_can_skip_the_client_step(client, db, auth_user):
    _, gate, step = _gate_with_client(client, db, auth_user)
    _, api = _team_member(db, auth_user["tenant"], role="admin")
    assert api.post(f"/api/approvals/{gate.id}/steps/{step.id}/skip", json={}).status_code == 200


def test_the_client_step_cannot_be_decided_through_a_guest_link(client, db, auth_user):
    _, gate, step = _gate_with_client(client, db, auth_user)
    url = f"/api/approvals/{gate.id}/guest-links"
    assert client.post(url, json={"step_id": step.id}).status_code == 403
    # a link bound to the step before this rule existed is refused too
    db.add(ApprovalGuestLink(tenant_id=gate.tenant_id, request_id=gate.id, step_id=step.id, token="old-link",
                             expires_at="2099-01-01T00:00:00"))
    db.commit()
    assert client.get("/api/guest/approvals/old-link").json()["can_decide"] is False
    r = client.post("/api/guest/approvals/old-link/decide", json={"decision": "Approved"})
    assert r.status_code == 403, r.text
    db.refresh(step)
    assert step.status == "Pending"


# ── No other approval, guest link or edit gets a release past UAT without the client ──

def _own_approval(api, user_id, project_id, release, target):
    """An approval anyone can raise through the API, with themselves as approver."""
    r = api.post(f"/api/projects/{project_id}/approvals", json={
        "project_id": project_id, "title": "Own approval", "request_type": "release",
        "release_id": release.id, "target_phase": target,
        "steps": [{"step_order": 1, "role_name": "QA Lead", "approver_id": user_id}]})
    assert r.status_code == 201, r.text
    return r.json()["id"], r.json()["steps"][0]["id"]


def _status(db, release):
    db.expire_all()
    return db.get(Release, release.id).status


def _setup_uat(client, db, auth_user, account=True):
    c, p, q, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    if account:
        _make_account(client, c)
    _create_phase_approval(db, r, auth_user["user"], auth_user["tenant"].id)
    return c, p, q, r


def _team_signs_off(client, db, gate):
    for item in db.query(ApprovalChecklistItem).filter(ApprovalChecklistItem.request_id == gate.id):
        item.verified = True
    db.commit()
    step = next(s for s in _steps(db, gate) if s.status == "Pending")
    return client.post(f"/api/approvals/{gate.id}/steps/{step.id}/approve", json={})


@pytest.mark.parametrize("target", ["Pre-Release", "Released", "Testing", "Anything"])
def test_a_self_made_approval_cannot_take_a_release_out_of_uat(client, db, auth_user, target):
    _, p, _, r = _setup_uat(client, db, auth_user)
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, target)
    res = api.post(f"/api/approvals/{aid}/steps/{sid}/approve", json={})
    assert res.status_code == 409, res.text
    assert _status(db, r) == "UAT"
    assert db.get(ApprovalStep, sid).status == "Pending"


def test_a_release_cannot_jump_over_uat(client, db, auth_user):
    _, p, _, r = _setup_uat(client, db, auth_user)
    r.status = "Testing"
    db.commit()
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, "Released")
    assert api.post(f"/api/approvals/{aid}/steps/{sid}/approve", json={}).status_code == 409
    assert _status(db, r) == "Testing"


def test_a_guest_link_on_a_self_made_approval_cannot_either(client, db, auth_user):
    _, p, _, r = _setup_uat(client, db, auth_user)
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, "Released")
    token = api.post(f"/api/approvals/{aid}/guest-links", json={"step_id": sid}).json()["token"]
    res = api.post(f"/api/guest/approvals/{token}/decide", json={"decision": "Approved"})
    assert res.status_code == 409, res.text
    assert _status(db, r) == "UAT"


def test_advance_cannot_use_a_skipped_through_approval(client, db, auth_user):
    c, p, _, r, _ = _world(db, auth_user["tenant"], auth_user["user"])
    _make_account(client, c)  # no gate was ever created for this release
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, "Pre-Release")
    # skipping your own step closes your own approval, which advance would then act on
    assert api.post(f"/api/approvals/{aid}/steps/{sid}/skip", json={}).status_code == 200
    assert api.post(f"/api/releases/{r.id}/advance").status_code == 409
    assert _status(db, r) == "UAT"


def test_editing_the_status_cannot_step_past_uat(client, db, auth_user):
    _, _, _, r = _setup_uat(client, db, auth_user)
    _, api = _team_member(db, auth_user["tenant"])
    assert api.put(f"/api/releases/{r.id}", json={"status": "Cancelled"}).status_code == 200
    assert api.put(f"/api/releases/{r.id}", json={"status": "Released"}).status_code == 409
    assert _status(db, r) == "Cancelled"


def test_another_projects_skipped_step_does_not_count(client, db, auth_user):
    _, p, q, r = _setup_uat(client, db, auth_user)
    u, api = _team_member(db, auth_user["tenant"])
    q.project_manager_id = u.id
    db.commit()
    res = api.post(f"/api/projects/{q.id}/approvals", json={
        "project_id": q.id, "title": "Elsewhere", "request_type": "release", "release_id": r.id,
        "target_phase": "Pre-Release", "steps": [{"step_order": 1, "role_name": CLIENT_STEP_ROLE}]})
    aid, sid = res.json()["id"], res.json()["steps"][0]["id"]
    api.post(f"/api/approvals/{aid}/steps/{sid}/skip", json={})
    aid, sid = _own_approval(api, u.id, p.id, r, "Released")
    assert api.post(f"/api/approvals/{aid}/steps/{sid}/approve", json={}).status_code == 409
    assert _status(db, r) == "UAT"


def test_a_newer_approval_does_not_take_over_the_clients_decision(client, db, auth_user):
    _, p, _, r = _setup_uat(client, db, auth_user)
    gate = _gate(db, r)
    u, api = _team_member(db, auth_user["tenant"])
    _own_approval(api, u.id, p.id, r, "Released")
    pc = _portal(_login().json()["access_token"])
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Approved"}).status_code == 201
    db.expire_all()
    assert _steps(db, gate)[0].status == "Approved"


def test_after_the_client_approves_the_team_moves_the_release(client, db, auth_user):
    _, _, _, r = _setup_uat(client, db, auth_user)
    gate = _gate(db, r)
    pc = _portal(_login().json()["access_token"])
    assert pc.post(f"/api/portal/releases/{r.id}/decision", json={"decision": "Approved"}).status_code == 201
    res = _team_signs_off(client, db, gate)
    assert res.status_code == 200, res.text
    assert _status(db, r) == "Pre-Release"


def test_after_the_pm_skips_the_client_the_team_moves_the_release(client, db, auth_user):
    _, _, _, r = _setup_uat(client, db, auth_user)
    gate = _gate(db, r)
    assert client.post(f"/api/approvals/{gate.id}/steps/{_steps(db, gate)[0].id}/skip", json={}).status_code == 200
    assert _team_signs_off(client, db, gate).status_code == 200
    assert _status(db, r) == "Pre-Release"


def test_a_chain_already_started_still_gets_a_step_to_skip(client, db, auth_user):
    c, _, _, r = _setup_uat(client, db, auth_user, account=False)
    gate = _gate(db, r)
    first = _steps(db, gate)[0]
    first.status = "Approved"
    db.add(ApprovalStep(tenant_id=gate.tenant_id, request_id=gate.id, step_order=2, role_name="Tech Lead"))
    db.commit()
    _make_account(client, c)
    db.expire_all()
    pending = [s for s in _steps(db, gate) if s.status == "Pending"]
    assert [s.role_name for s in pending] == [CLIENT_STEP_ROLE, "Tech Lead"]
    assert client.post(f"/api/approvals/{gate.id}/steps/{pending[0].id}/skip", json={}).status_code == 200


def test_removing_the_portal_account_does_not_lift_the_block(client, db, auth_user):
    c, p, _, r = _setup_uat(client, db, auth_user)
    cu = client.get(f"/api/clients/{c.id}/users").json()[0]
    assert client.delete(f"/api/clients/{c.id}/users/{cu['id']}").status_code == 204
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, "Released")
    assert api.post(f"/api/approvals/{aid}/steps/{sid}/approve", json={}).status_code == 409


def test_clients_without_a_portal_account_are_unaffected(client, db, auth_user):
    _, p, _, r = _setup_uat(client, db, auth_user, account=False)
    u, api = _team_member(db, auth_user["tenant"])
    aid, sid = _own_approval(api, u.id, p.id, r, "Pre-Release")
    assert api.post(f"/api/approvals/{aid}/steps/{sid}/approve", json={}).status_code == 200
    assert _status(db, r) == "Pre-Release"
