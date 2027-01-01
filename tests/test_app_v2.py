"""The design-built frontend's API: sign-in, saved data, merging, accounts."""
import json

import pytest

from app.models.app_doc import AppDoc
from app.models.client import Client
from app.models.project import Project
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services import app_docs as D
from app.services.auth import hash_password, verify_password


@pytest.fixture(autouse=True)
def _fresh_login_limits():
    from app.routers import auth as A

    A._login_ip_attempts.clear()
    A._login_account_attempts.clear()
    yield


def _company(db):
    t = Tenant(name="OPEX", slug="opex", plan="team", status="active")
    db.add(t)
    db.commit()
    admin = User(email="rana@opex.com.sa", name="Rana", hashed_password=hash_password("Secret123"), system_role="tenant_admin", active_tenant_id=t.id)
    db.add(admin)
    db.commit()
    db.add(TenantMembership(user_id=admin.id, tenant_id=t.id, role="owner"))
    c = Client(tenant_id=t.id, name="NITC", contact_email="x@example.com")
    db.add(c)
    db.commit()
    db.add(Project(tenant_id=t.id, name="PNU Cloud", client_id=c.id, project_manager_id=admin.id))
    db.commit()
    return t, admin


def _login(client, email, pw):
    return client.post("/api/v2/login", json={"email": email, "password": pw})


def test_login_workspace_user_and_migrated_data(db, anon_client):
    t, admin = _company(db)
    r = _login(anon_client, "rana@opex.com.sa", "Secret123")
    assert r.status_code == 200
    assert r.json()["kind"] == "workspace"
    tok = r.json()["access_token"]
    w = anon_client.get("/api/v2/workspace", headers={"Authorization": f"Bearer {tok}"}).json()
    assert w["me"] == f"u-{admin.id}"
    assert [p["name"] for p in w["data"]["projects"]] == ["PNU Cloud"]
    assert w["data"]["projects"][0]["members"][f"u-{admin.id}"] == "Project Manager"
    assert all(u["password"] == "" for u in w["data"]["users"])


def test_wrong_password_and_deactivated(db, anon_client):
    _company(db)
    assert _login(anon_client, "rana@opex.com.sa", "nope-nope").status_code == 401
    assert _login(anon_client, "nobody@opex.com.sa", "Secret123").status_code == 401
    db.query(User).filter(User.email == "rana@opex.com.sa").update({"is_active": False})
    db.commit()
    r = _login(anon_client, "rana@opex.com.sa", "Secret123")
    assert r.status_code == 403 and "deactivated" in r.json()["detail"]


def test_put_merges_by_item_and_creates_real_accounts_without_storing_passwords(db, anon_client):
    t, admin = _company(db)
    tok = _login(anon_client, "rana@opex.com.sa", "Secret123").json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    anon_client.get("/api/v2/workspace", headers=h)
    new_user = {"id": "u-new", "name": "Test PM", "email": "pm.test@example.com", "password": "Welcome2026", "tone": "blue",
                "role": "Project Manager", "title": "", "department": "", "active": True, "_index": 1}
    r = anon_client.put("/api/v2/workspace", headers=h, json={"ops": {"upsert": {"users": [new_user], "tasks": [{"id": "t-1", "title": "A"}]}}})
    assert r.status_code == 200
    # a second, concurrent change to a different item keeps the first one
    r = anon_client.put("/api/v2/workspace", headers=h, json={"ops": {"upsert": {"tasks": [{"id": "t-2", "title": "B"}]}}})
    data = r.json()["data"]
    assert [x["id"] for x in data["tasks"]] == ["t-1", "t-2"]
    stored = json.loads(db.query(AppDoc).filter(AppDoc.kind == "workspace").first().data)
    assert "Welcome2026" not in json.dumps(stored)
    u = db.query(User).filter(User.email == "pm.test@example.com").first()
    assert u is not None and verify_password("Welcome2026", u.hashed_password)
    assert _login(anon_client, "pm.test@example.com", "Welcome2026").json()["kind"] == "workspace"
    # deactivating in the app blocks sign-in
    off = {**new_user, "active": False, "password": ""}
    off.pop("_index")
    anon_client.put("/api/v2/workspace", headers=h, json={"ops": {"upsert": {"users": [off]}}})
    assert _login(anon_client, "pm.test@example.com", "Welcome2026").status_code == 403


def test_apply_ops_remove_and_order():
    data = {"items": [{"id": "a"}, {"id": "b"}, {"id": "c"}], "workspace": {"name": "X"}}
    out = D.apply_ops(data, {"remove": {"items": ["b"]}, "order": {"items": ["c", "a"]}, "set": {"workspace": {"name": "Y"}, "currentUserId": "u-1"}})
    assert [x["id"] for x in out["items"]] == ["c", "a"]
    assert out["workspace"] == {"name": "Y"}
    assert "currentUserId" not in out


def test_platform_admin_creates_a_tenant_whose_owner_can_sign_in(db, anon_client):
    _company(db)
    db.add(User(email="admin@pmosystem.app", name="System", hashed_password=hash_password("AdminPass1"), system_role="super_admin"))
    db.commit()
    r = _login(anon_client, "admin@pmosystem.app", "AdminPass1")
    assert r.json()["kind"] == "admin"
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    plat = anon_client.get("/api/v2/platform", headers=h).json()["data"]
    assert [t["id"] for t in plat["tenants"]] == ["t-opex"]
    ops = {"upsert": {
        "tenants": [{"id": "t-new1", "name": "Gulf Health", "slug": "ghn", "status": "Active", "planId": "pl-team"}],
        "users": [{"id": "tu-1", "tenantId": "t-new1", "name": "Helen", "email": "helen@ghn.sa", "role": "Company Admin", "status": "Active"}],
    }}
    r = anon_client.put("/api/v2/platform", headers=h, json={"ops": ops, "extra": {"passwords": {"helen@ghn.sa": "HelenPass1"}}})
    assert r.status_code == 200
    r = _login(anon_client, "helen@ghn.sa", "HelenPass1")
    assert r.status_code == 200 and r.json()["kind"] == "workspace"
    w = anon_client.get("/api/v2/workspace", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).json()
    assert w["data"]["workspace"]["name"] == "Gulf Health"
    assert w["data"]["projects"] == []  # her own empty workspace, not OPEX's


def test_workspace_users_cannot_read_the_platform(db, anon_client):
    _company(db)
    tok = _login(anon_client, "rana@opex.com.sa", "Secret123").json()["access_token"]
    assert anon_client.get("/api/v2/platform", headers={"Authorization": f"Bearer {tok}"}).status_code == 403


def test_pages_are_served_with_a_strict_policy(anon_client):
    r = anon_client.get("/login")
    if r.status_code == 200:  # only when web/out is built
        csp = r.headers["content-security-policy"]
        assert "unsafe-inline" not in csp.split("script-src")[1].split(";")[0]
    assert anon_client.get("/api/does-not-exist").status_code == 404


# ── Phase 2: permissions and emails ──

def _doc():
    return {
        "workspace": {"name": "OPEX"},
        "users": [
            {"id": "u-a", "name": "Admin", "email": "a@x.sa", "role": "Company Admin", "active": True},
            {"id": "u-pm", "name": "PM", "email": "pm@x.sa", "role": "Project Manager", "active": True},
            {"id": "u-tm", "name": "TM", "email": "tm@x.sa", "role": "Team Member", "active": True},
            {"id": "u-ob", "name": "Ob", "email": "ob@x.sa", "role": "Observer", "active": True},
            {"id": "u-cl", "name": "Client", "email": "cl@x.sa", "role": "Client", "clientId": "c-1", "active": True},
        ],
        "clients": [{"id": "c-1", "name": "NITC", "contactName": "Jane", "contactEmail": "jane@nitc.sa", "portal": {"enabled": False}},
                    {"id": "c-2", "name": "GO", "portal": {"enabled": False}}],
        "projects": [
            {"id": "p-1", "name": "PNU", "clientId": "c-1", "leadId": "u-pm", "members": {"u-tm": "Team Member", "u-ob": "Observer"},
             "roles": {"Product Owner": "u-a", "Tech Lead": "u-tm", "QA Lead": None, "Product Manager": "u-pm", "DevOps Lead": None}},
            {"id": "p-2", "name": "GO", "clientId": "c-2", "leadId": "u-a", "members": {}, "roles": {}},
        ],
        "releases": [{"id": "r-1", "projectId": "p-1", "version": "1.0", "phase": "In Progress", "gate": None, "signoffs": [], "evidence": {}}],
        "items": [{"id": "i-1", "projectId": "p-1", "title": "A"}, {"id": "i-2", "projectId": "p-2", "title": "B"}],
        "demos": [], "decisions": [], "sentReports": [], "tasks": [],
    }


def _person(d, uid):
    return next(u for u in d["users"] if u["id"] == uid)


def test_perms_by_role_and_project():
    from app.services import app_perms as P
    d = _doc()
    tm, ob, cl, pm = (_person(d, x) for x in ("u-tm", "u-ob", "u-cl", "u-pm"))
    assert P.check(d, {"upsert": {"items": [{"id": "i-1", "projectId": "p-1", "title": "A2"}]}}, tm) is None
    assert "access" in P.check(d, {"upsert": {"items": [{"id": "i-2", "projectId": "p-2", "title": "B2"}]}}, tm)
    assert P.check(d, {"upsert": {"items": [{"id": "i-1", "projectId": "p-1", "title": "A2"}]}}, ob) is not None
    assert P.check(d, {"upsert": {"users": [{**_person(d, "u-ob"), "role": "Company Admin"}]}}, tm) is not None
    assert P.check(d, {"upsert": {"users": [{**tm, "title": "Lead dev"}]}}, tm) is None  # own profile
    assert P.check(d, {"set": {"workspace": {"name": "X"}}}, pm) is not None  # settings: admins only
    assert P.check(d, {"upsert": {"projects": [{"id": "p-new", "name": "N", "clientId": "c-1"}]}}, tm) is not None
    # approvals are never blocked by role: a team member holding the gate role signs off
    signed = {**d["releases"][0], "phase": "Testing", "gate": None, "signoffs": [{"id": "s1", "role": "Tech Lead", "userId": "u-tm", "outcome": "Approved"}]}
    assert P.check(d, {"upsert": {"releases": [signed], "decisions": [{"id": "d1", "source": "Gate", "projectId": "p-1"}]}}, tm) is None
    # client: own project requests yes, other project / settings no
    assert P.check(d, {"upsert": {"items": [{"id": "i-9", "projectId": "p-1", "source": "Client request", "_index": 2}]}}, cl) is None
    assert P.check(d, {"upsert": {"items": [{"id": "i-9", "projectId": "p-2"}]}}, cl) is not None
    assert P.check(d, {"upsert": {"tasks": [{"id": "t-1"}]}}, cl) is not None
    seen = {**d["clients"][0], "portal": {"enabled": False, "lastSeen": "2027-01-01T10:00"}}
    assert P.check(d, {"upsert": {"clients": [seen]}}, cl) is None
    assert P.check(d, {"upsert": {"clients": [{**d["clients"][0], "portal": {"enabled": True}}]}}, cl) is not None


def test_emails_for_gate_client_demo_portal_and_reports():
    from app.services import app_events as E
    old = _doc()
    new = json.loads(json.dumps(old))
    new["releases"][0]["gate"] = {"requestedAt": "2027-01-01", "requestedBy": "u-pm"}
    new["items"].append({"id": "i-3", "projectId": "p-1", "title": "Export to Excel", "source": "Client request"})
    new["demos"].append({"id": "dm-1", "projectId": "p-1", "requestedBy": "u-cl", "scope": "Dashboard", "slots": [], "status": "Requested"})
    new["clients"][0]["portal"]["enabled"] = True
    new["sentReports"].append({"id": "sr-1", "templateName": "Client update", "scopeLabel": "PNU", "period": {"label": "This week"},
                               "recipients": [{"kind": "user", "id": "u-cl"}, {"kind": "email", "id": "boss@nitc.sa"}], "message": "Hi"})
    msgs = E.events(old, new, "PM")
    to = {(m[0], m[1].split(":")[0]) for m in msgs}
    assert ("tm@x.sa", "Approval needed") in to  # In Progress gate-keeper = Tech Lead
    assert any(m[0] == "pm@x.sa" and "client request" in m[1] for m in msgs)
    assert any(m[0] == "pm@x.sa" and "Demo requested" in m[1] for m in msgs)
    assert any(m[0] == "jane@nitc.sa" and "portal is ready" in m[1] for m in msgs)
    assert {m[0] for m in msgs if m[1].startswith("Client update")} == {"cl@x.sa", "boss@nitc.sa"}
    assert all("password" not in m[2].lower() or "password your project team" in m[2] for m in msgs)
    # decided gate → requester told
    later = json.loads(json.dumps(new))
    later["releases"][0].update({"gate": None, "phase": "Testing", "signoffs": [{"id": "s1", "from": "In Progress", "to": "Testing", "role": "Tech Lead", "userId": "u-tm", "outcome": "Approved", "note": ""}]})
    msgs2 = E.events(new, later, "TM")
    assert any(m[0] == "pm@x.sa" and "gate approved" in m[1] for m in msgs2)


def test_put_refuses_what_the_role_cannot_do(db, anon_client):
    t, admin = _company(db)
    tok = _login(anon_client, "rana@opex.com.sa", "Secret123").json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    anon_client.get("/api/v2/workspace", headers=h)
    obs = {"id": "u-obs", "name": "Obs", "email": "obs@example.com", "password": "Welcome2026", "role": "Observer", "active": True}
    anon_client.put("/api/v2/workspace", headers=h, json={"ops": {"upsert": {"users": [obs]}}})
    tok2 = _login(anon_client, "obs@example.com", "Welcome2026").json()["access_token"]
    r = anon_client.put("/api/v2/workspace", headers={"Authorization": f"Bearer {tok2}"}, json={"ops": {"set": {"workspace": {"name": "Hacked"}}}})
    assert r.status_code == 403


def test_changing_one_default_item_keeps_the_rest(db, anon_client):
    """A change to one plan (or rule, role...) starts from the design's full list, never a one-item list."""
    if not D.defaults("platform").get("plans"):
        pytest.skip("web/out/defaults.json not built")
    _company(db)
    db.add(User(email="admin@pmosystem.app", name="System", hashed_password=hash_password("AdminPass1"), system_role="super_admin"))
    db.commit()
    h = {"Authorization": f"Bearer {_login(anon_client, 'admin@pmosystem.app', 'AdminPass1').json()['access_token']}"}
    plans = anon_client.get("/api/v2/platform", headers=h).json()["data"]["plans"]
    assert len(plans) == 5
    off = {**plans[1], "archived": True}
    data = anon_client.put("/api/v2/platform", headers=h, json={"ops": {"upsert": {"plans": [off]}}}).json()["data"]
    assert len(data["plans"]) == 5 and data["plans"][1]["archived"] is True
