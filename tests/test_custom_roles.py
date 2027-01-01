"""Custom roles: defined by the Super admin, given by a Company Admin, enforced on every change."""
from fastapi.testclient import TestClient

from app.main import app
from app.models.client import Client
from app.models.project import Project
from app.services.auth import create_access_token

ALL_OFF = dict.fromkeys(["clients", "projects", "work", "approvals", "reports", "client_portal", "users", "settings"], False)


def _as(db, user_id):
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(user_id)})}"})
    return tc


def _project(db, tenant):
    c = Client(name="NITC", tenant_id=tenant.id)
    db.add(c)
    db.flush()
    p = Project(name="PNU Cloud", client_id=c.id, tenant_id=tenant.id)
    db.add(p)
    db.commit()
    return c, p


def _role(client, **kw):
    body = {"name": "Read-only PM", "base_role": "project_manager", "areas": {}} | kw
    r = client.post("/api/admin/custom-roles", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _user(client, custom_role_id=None, role="project_manager", email="cr@example.com", access=None):
    body = {"name": "Casey", "email": email, "password": "longenough1", "role": role, "access": access or []}
    if custom_role_id:
        body["custom_role_id"] = custom_role_id
    r = client.post("/api/tenant/user-accounts", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_super_admin_defines_roles_with_checks(client, db, auth_user):
    r = _role(client, areas={"work": False})
    assert r["areas"]["work"] is False and r["areas"]["projects"] is True and r["base_role_label"] == "Project Manager"
    assert client.post("/api/admin/custom-roles", json={"name": "read-only pm", "base_role": "team_member"}).status_code == 400
    assert client.post("/api/admin/custom-roles", json={"name": "Project Manager", "base_role": "team_member"}).status_code == 422
    assert client.post("/api/admin/custom-roles", json={"name": "X", "base_role": "wizard"}).status_code == 422
    assert client.post("/api/admin/custom-roles", json={"name": "Y", "base_role": "team_member", "areas": {"nukes": False}}).status_code == 422


def test_company_admin_gives_role_and_label_shows(client, db, auth_user):
    r = _role(client)
    u = _user(client, custom_role_id=r["id"], role="team_member")
    assert u["role"] == "project_manager"  # the base role wins over what was sent
    assert u["role_label"] == "Read-only PM" and u["custom_role_id"] == r["id"]
    opts = client.get("/api/tenant/user-accounts/options").json()
    assert any(x["id"] == r["id"] for x in opts["custom_roles"])
    me = _as(db, u["user_id"]).get("/api/auth/me").json()
    assert me["role_label"] == "Read-only PM" and me["custom_role"]["areas"]["work"] is True
    # clearing it goes back to the main role
    u2 = client.put(f"/api/tenant/user-accounts/{u['user_id']}", json={"role": "team_member", "custom_role_id": None}).json()
    assert u2["custom_role_id"] is None and u2["role_label"] == "Team Member"


def test_switched_off_areas_are_refused_on_the_server(client, db, auth_user):
    c, p = _project(db, auth_user["tenant"])
    r = _role(client, name="Viewer", base_role="company_admin", areas=ALL_OFF)
    u = _user(client, custom_role_id=r["id"], role="company_admin", email="viewer@example.com")
    tc = _as(db, u["user_id"])
    # reading still works
    assert tc.get("/api/projects").status_code == 200
    # every kind of change is refused
    res = tc.post(f"/api/projects/{p.id}/backlog", json={"project_id": p.id, "title": "x"})
    assert res.status_code == 403 and "Viewer" in res.json()["detail"]
    assert tc.post("/api/clients", json={"name": "New"}).status_code == 403
    assert tc.put(f"/api/projects/{p.id}", json={"name": "Renamed"}).status_code == 403
    assert tc.post("/api/tenant/user-accounts", json={"name": "a", "email": "a@example.com", "password": "longenough1"}).status_code == 403
    assert tc.put("/api/tenant/settings", json={"key": "k", "value": "v"}).status_code == 403
    assert tc.post(f"/api/projects/{p.id}/reports/draft", json={"audience": "pm_weekly"}).status_code == 403
    # an area switched off (old on/off form) is View: reading reports still works
    assert tc.get("/api/reports/catalog").status_code == 200
    # own session stuff still works
    assert tc.put("/api/notifications/read-all").status_code in (200, 204)


def test_levels_none_view_edit(client, db, auth_user):
    """None hides an area, View allows reading only, Edit allows changes."""
    c, p = _project(db, auth_user["tenant"])
    r = _role(client, name="Levels", base_role="company_admin",
              areas={"reports": "none", "clients": "view", "work": "edit", "projects": "view"})
    assert r["levels"]["reports"] == "none" and r["levels"]["clients"] == "view" and r["levels"]["work"] == "edit"
    u = _user(client, custom_role_id=r["id"], role="company_admin", email="levels@example.com")
    tc = _as(db, u["user_id"])
    assert tc.get("/api/reports/catalog").json()["reports"] == []           # none: no reports at all
    assert tc.get("/api/clients").status_code == 200                         # view: can read
    assert tc.post("/api/clients", json={"name": "New"}).status_code == 403  # view: can't change
    assert tc.post(f"/api/projects/{p.id}/backlog", json={"project_id": p.id, "title": "ok"}).status_code == 201  # edit


def test_approval_gates_are_never_limited_by_a_custom_role(client, db, auth_user):
    """Who approves follows the gate roles on each project, never a custom role."""
    r = _role(client, name="No approvals", base_role="company_admin", areas={"approvals": "none"})
    assert r["levels"]["approvals"] == "edit"


def test_turning_one_area_back_on_and_turning_role_off(client, db, auth_user):
    c, p = _project(db, auth_user["tenant"])
    r = _role(client, name="No clients", base_role="company_admin", areas={"clients": False})
    u = _user(client, custom_role_id=r["id"], role="company_admin", email="nc@example.com")
    tc = _as(db, u["user_id"])
    assert tc.post("/api/clients", json={"name": "New"}).status_code == 403
    assert tc.post(f"/api/projects/{p.id}/backlog", json={"project_id": p.id, "title": "ok"}).status_code == 201
    client.put(f"/api/admin/custom-roles/{r['id']}", json={"name": "No clients", "base_role": "company_admin", "areas": {"clients": True}})
    assert tc.post("/api/clients", json={"name": "New"}).status_code in (200, 201)
    # a role switched off stops narrowing; it also can't be deleted while used
    assert client.delete(f"/api/admin/custom-roles/{r['id']}").status_code == 400
    assert client.put(f"/api/admin/custom-roles/{r['id']}", json={"name": "No clients", "base_role": "team_member"}).status_code == 400


def test_owner_cannot_get_a_custom_role_and_only_super_admin_defines(client, db, auth_user):
    r = _role(client)
    assert client.put(f"/api/tenant/user-accounts/{auth_user['user'].id}", json={"custom_role_id": r["id"]}).status_code == 400
    u = _user(client, role="company_admin", email="ca@example.com")
    assert _as(db, u["user_id"]).post("/api/admin/custom-roles", json={"name": "Z", "base_role": "team_member"}).status_code == 403
