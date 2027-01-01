"""Users: add people with a password, a main role and access per project."""
from app.models.client import Client
from app.models.project import Project
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password, verify_password


def _setup(db, tenant):
    c = Client(name="NITC", tenant_id=tenant.id)
    db.add(c)
    db.flush()
    p1 = Project(name="PNU Cloud", client_id=c.id, tenant_id=tenant.id)
    p2 = Project(name="CloudGate", client_id=c.id, tenant_id=tenant.id)
    db.add_all([p1, p2])
    for n in ("Engineering Team", "QA Lead", "Product Owner"):
        db.add(Role(name=n, tenant_id=tenant.id))
    db.commit()
    return c, p1, p2


def _new(client, **kw):
    body = {"name": "Omar Haddad", "email": "omar@example.com", "password": "welcome123", "role": "team_member", "access": []}
    body.update(kw)
    return client.post("/api/tenant/user-accounts", json=body)


def test_create_team_member_with_role_per_project(client, db, auth_user):
    _, p1, p2 = _setup(db, auth_user["tenant"])
    r = _new(client, access=[{"project_id": p1.id, "project_role": "Engineering Team"}, {"project_id": p2.id, "project_role": "QA Lead"}])
    assert r.status_code == 201, r.text
    data = r.json()
    assert data["role_label"] == "Team Member"
    assert {(a["project_name"], a["project_role"]) for a in data["access"]} == {("PNU Cloud", "Engineering Team"), ("CloudGate", "QA Lead")}
    u = db.query(User).filter(User.email == "omar@example.com").first()
    assert verify_password("welcome123", u.hashed_password)
    assert db.query(RoleAssignment).filter(RoleAssignment.user_id == u.id).count() == 2


def test_project_manager_role_sets_project_manager(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    r = _new(client, role="project_manager", access=[{"project_id": p1.id, "project_role": "Project Manager"}])
    assert r.status_code == 201, r.text
    db.refresh(p1)
    assert p1.project_manager_id == r.json()["user_id"]
    assert r.json()["role_label"] == "Project Manager"


def test_company_admin_is_tenant_admin(client, db, auth_user):
    _setup(db, auth_user["tenant"])
    r = _new(client, role="company_admin")
    assert r.status_code == 201
    m = db.query(TenantMembership).filter(TenantMembership.user_id == r.json()["user_id"]).first()
    assert m.role == "admin"
    assert r.json()["role_label"] == "Company Admin"


def test_owner_shows_as_company_admin(client, db, auth_user):
    _setup(db, auth_user["tenant"])
    rows = client.get("/api/tenant/user-accounts").json()
    me = next(r for r in rows if r["email"] == "test@pmo.test")
    assert me["role_label"] == "Company Admin" and me["is_owner"]


def test_account_manager_gets_clients(client, db, auth_user):
    c, _, _ = _setup(db, auth_user["tenant"])
    r = _new(client, role="account_manager", client_ids=[c.id])
    assert r.status_code == 201
    db.refresh(c)
    assert c.account_manager_id == r.json()["user_id"]


def test_update_replaces_access_and_role(client, db, auth_user):
    _, p1, p2 = _setup(db, auth_user["tenant"])
    uid = _new(client, access=[{"project_id": p1.id, "project_role": "Engineering Team"}]).json()["user_id"]
    r = client.put(f"/api/tenant/user-accounts/{uid}", json={"role": "project_manager", "access": [{"project_id": p2.id, "project_role": "Project Manager"}]})
    assert r.status_code == 200, r.text
    assert [(a["project_name"], a["project_role"]) for a in r.json()["access"]] == [("CloudGate", "Project Manager")]
    assert db.query(RoleAssignment).filter(RoleAssignment.user_id == uid).count() == 0


def test_validation(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    assert _new(client, password="short").status_code == 422
    assert _new(client, role="wizard").status_code == 422
    assert _new(client, access=[{"project_id": p1.id, "project_role": "Astronaut"}]).status_code == 422
    assert _new(client, access=[{"project_id": 9999, "project_role": "QA Lead"}]).status_code == 404
    assert _new(client).status_code == 201
    assert _new(client).status_code == 400  # same email again


def test_password_reset_in_body(client, db, auth_user):
    _setup(db, auth_user["tenant"])
    uid = _new(client).json()["user_id"]
    assert client.put(f"/api/tenant/user-accounts/{uid}/password", json={"password": "brandnew99"}).status_code == 200
    u = db.query(User).filter(User.id == uid).first()
    db.refresh(u)
    assert verify_password("brandnew99", u.hashed_password)


def test_only_company_admin(client, db, auth_user):
    from fastapi.testclient import TestClient

    from app.main import app
    t = auth_user["tenant"]
    _setup(db, t)
    u = User(email="tm@example.com", name="TM", hashed_password=hash_password("whatever1"), system_role="member", active_tenant_id=t.id)
    db.add(u)
    db.flush()
    db.add(TenantMembership(user_id=u.id, tenant_id=t.id, role="member"))
    db.commit()
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    assert tc.get("/api/tenant/user-accounts").status_code == 403
    assert tc.post("/api/tenant/user-accounts", json={"name": "x", "email": "y@example.com", "password": "whatever1"}).status_code == 403


def _saved_unchanged(client, user_id, **change):
    """What the Edit user dialog sends when Save is pressed."""
    u = next(x for x in client.get("/api/tenant/user-accounts").json() if x["user_id"] == user_id)
    body = {k: u[k] for k in ("name", "email", "role", "custom_role_id", "client_ids")}
    body["access"] = [{"project_id": a["project_id"], "project_role": a["project_role"]} for a in u["access"]]
    body.update(change)
    return client.put(f"/api/tenant/user-accounts/{user_id}", json=body)


def test_saving_a_company_admin_keeps_their_clients(client, db, auth_user):
    c, _, _ = _setup(db, auth_user["tenant"])
    c.account_manager_id = auth_user["user"].id
    auth_user["user"].email = "owner@example.com"  # the form rejects reserved .test addresses
    db.commit()
    r = _saved_unchanged(client, auth_user["user"].id)
    assert r.status_code == 200, r.text
    db.refresh(c)
    assert c.account_manager_id == auth_user["user"].id


def test_clients_are_removed_only_when_someone_stops_being_account_manager(client, db, auth_user):
    c, _, _ = _setup(db, auth_user["tenant"])
    uid = _new(client, role="account_manager", client_ids=[c.id]).json()["user_id"]
    assert _saved_unchanged(client, uid, role="company_admin").status_code == 200
    db.refresh(c)
    assert c.account_manager_id == uid
    assert _saved_unchanged(client, uid, role="account_manager").status_code == 200
    assert _saved_unchanged(client, uid, role="project_manager", client_ids=[]).status_code == 200
    db.refresh(c)
    assert c.account_manager_id is None


def _roles_on(db, user_id):
    rows = db.query(RoleAssignment.project_id, Role.name).join(Role, Role.id == RoleAssignment.role_id)
    return sorted(tuple(r) for r in rows.filter(RoleAssignment.user_id == user_id).all())


def _two_roles(client, db, project):
    uid = _new(client, access=[{"project_id": project.id, "project_role": "Engineering Team"}]).json()["user_id"]
    qa = db.query(Role).filter(Role.name == "QA Lead").first()
    db.add(RoleAssignment(user_id=uid, role_id=qa.id, project_id=project.id, tenant_id=project.tenant_id))
    db.commit()
    return uid


def test_saving_keeps_every_role_on_a_project(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    uid = _two_roles(client, db, p1)
    assert _saved_unchanged(client, uid, name="Omar H.").status_code == 200
    assert _roles_on(db, uid) == [(p1.id, "Engineering Team"), (p1.id, "QA Lead")]


def test_changing_the_shown_role_keeps_the_other_one(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    uid = _two_roles(client, db, p1)
    r = _saved_unchanged(client, uid, access=[{"project_id": p1.id, "project_role": "Product Owner"}])
    assert r.status_code == 200, r.text
    assert _roles_on(db, uid) == [(p1.id, "Product Owner"), (p1.id, "QA Lead")]


def test_project_manager_keeps_their_other_role_on_save(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    uid = _new(client, access=[{"project_id": p1.id, "project_role": "QA Lead"}]).json()["user_id"]
    p1.project_manager_id = uid
    db.commit()
    assert _saved_unchanged(client, uid).status_code == 200
    db.refresh(p1)
    assert p1.project_manager_id == uid
    assert _roles_on(db, uid) == [(p1.id, "QA Lead")]


def test_removing_a_project_removes_every_role_on_it(client, db, auth_user):
    _, p1, _ = _setup(db, auth_user["tenant"])
    uid = _two_roles(client, db, p1)
    p1.project_manager_id = uid
    db.commit()
    assert _saved_unchanged(client, uid, access=[]).status_code == 200
    db.refresh(p1)
    assert p1.project_manager_id is None
    assert _roles_on(db, uid) == []


def _person(db, tenant, email, membership="member", system_role="member"):
    u = User(email=email, name=email.split("@")[0], hashed_password=hash_password("whatever1"),
             system_role=system_role, active_tenant_id=tenant.id)
    db.add(u)
    db.flush()
    db.add(TenantMembership(user_id=u.id, tenant_id=tenant.id, role=membership))
    db.commit()
    return u


def _as(user):
    from fastapi.testclient import TestClient

    from app.main import app
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"})
    return tc


def test_company_admin_cannot_take_over_protected_accounts_by_email(client, db, auth_user):
    t = auth_user["tenant"]
    other = Tenant(name="Other", slug="other", plan="enterprise", status="active")
    db.add(other)
    db.commit()
    admin = _person(db, t, "admin2@example.com", membership="admin")
    owner = _person(db, t, "owner@example.com", membership="owner")
    platform = _person(db, t, "platform@example.com", system_role="super_admin")
    shared = _person(db, t, "shared@example.com")
    db.add(TenantMembership(user_id=shared.id, tenant_id=other.id, role="member"))
    db.commit()
    api = _as(admin)
    for target in (owner, platform, shared):
        before = target.email
        r = api.put(f"/api/tenant/user-accounts/{target.id}", json={"name": "Changed", "email": "mine@example.com"})
        assert r.status_code == 403, r.text
        db.refresh(target)
        assert target.email == before and target.name != "Changed"
        # saving them without touching the email still works
        assert api.put(f"/api/tenant/user-accounts/{target.id}", json={"name": "Renamed", "email": before}).status_code == 200


def test_email_can_still_be_changed_by_those_entitled_to(client, db, auth_user):
    t = auth_user["tenant"]
    admin = _person(db, t, "admin2@example.com", membership="admin")
    owner = _person(db, t, "owner@example.com", membership="owner")
    member = _person(db, t, "member@example.com")
    assert _as(admin).put(f"/api/tenant/user-accounts/{member.id}", json={"email": "member.new@example.com"}).status_code == 200
    assert _as(owner).put(f"/api/tenant/user-accounts/{owner.id}", json={"email": "owner.new@example.com"}).status_code == 200
    # the platform admin (auth_user) may change an owner's email
    assert client.put(f"/api/tenant/user-accounts/{owner.id}", json={"email": "owner.again@example.com"}).status_code == 200
