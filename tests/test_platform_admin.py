"""Platform admin console: users across tenants, platform admins, plans on/off."""
from fastapi.testclient import TestClient

from app.main import app
from app.models.plan import Plan
from app.models.tenant import TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password


def _tenant_user(db, tenant, email="pa-member@example.com", role="member", system_role="member"):
    u = User(email=email, name="Pat Member", hashed_password=hash_password("whatever1"), system_role=system_role, active_tenant_id=tenant.id)
    db.add(u)
    db.flush()
    db.add(TenantMembership(user_id=u.id, tenant_id=tenant.id, role=role))
    db.commit()
    return u


def test_lists_tenant_users_with_role_labels(client, db, auth_user):
    _tenant_user(db, auth_user["tenant"])
    _tenant_user(db, auth_user["tenant"], email="pa-admin@example.com", role="admin")
    rows = {r["email"]: r for r in client.get("/api/admin/users?kind=tenant").json()}
    assert rows["pa-member@example.com"]["role_label"] == "Team Member"
    assert rows["pa-admin@example.com"]["role_label"] == "Company Admin"
    assert rows["pa-admin@example.com"]["tenant_name"] == auth_user["tenant"].name
    # platform admins never show as tenant users
    assert auth_user["user"].email not in rows


def test_add_platform_admin_and_guards(client, db, auth_user):
    r = client.post("/api/admin/platform-admins", json={"name": "Ops Admin", "email": "ops@example.com", "password": "longenough1"})
    assert r.status_code == 201, r.text
    assert client.post("/api/admin/platform-admins", json={"name": "x", "email": "ops@example.com", "password": "longenough1"}).status_code == 400
    assert client.post("/api/admin/platform-admins", json={"name": "x", "email": "o2@example.com", "password": "short"}).status_code == 422
    admins = client.get("/api/admin/users?kind=platform").json()
    assert {"ops@example.com", auth_user["user"].email} <= {a["email"] for a in admins}
    # can't turn yourself off
    assert client.put(f"/api/admin/users/{auth_user['user'].id}/active", json={"is_active": False}).status_code == 400


def test_turn_off_user_signs_them_out(client, db, auth_user):
    u = _tenant_user(db, auth_user["tenant"])
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    assert tc.get("/api/auth/me").status_code == 200
    assert client.put(f"/api/admin/users/{u.id}/active", json={"is_active": False}).status_code == 200
    assert tc.get("/api/auth/me").status_code == 401
    assert client.put(f"/api/admin/users/{u.id}/password", json={"password": "newpassword1"}).status_code == 200


def test_only_super_admin(client, db, auth_user):
    u = _tenant_user(db, auth_user["tenant"], role="owner")
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    assert tc.get("/api/admin/users").status_code == 403
    assert tc.post("/api/admin/platform-admins", json={"name": "x", "email": "x@example.com", "password": "longenough1"}).status_code == 403


def test_turned_off_plan_cannot_be_given_to_a_tenant(client, db, auth_user):
    p = Plan(name="Pilot", max_users=5, max_projects=2, max_clients=2, is_active=False)
    db.add(p)
    db.commit()
    r = client.put(f"/api/admin/tenants/{auth_user['tenant'].id}/plan", json={"plan_id": p.id})
    assert r.status_code == 400 and "turned off" in r.json()["detail"]
    client.put(f"/api/admin/plans/{p.id}", json={"is_active": True})
    assert client.put(f"/api/admin/tenants/{auth_user['tenant'].id}/plan", json={"plan_id": p.id}).status_code == 200


def test_add_company_admin_with_json_body(client, db, auth_user):
    tid = auth_user["tenant"].id
    r = client.post(f"/api/admin/tenants/{tid}/members", json={"name": "New Admin", "email": "NewAdmin@example.com", "password": "longenough1", "role": "admin"})
    assert r.status_code == 200, r.text
    detail = client.get(f"/api/admin/tenants/{tid}").json()
    row = next(m for m in detail["members"] if m["email"] == "newadmin@example.com")
    assert row["role_label"] == "Company Admin"
    assert detail["stats"]["member_count"] == len(detail["members"])
    bad = client.post(f"/api/admin/tenants/{tid}/members", json={"name": "x", "email": "x2@example.com", "password": "longenough1", "role": "god"})
    assert bad.status_code == 400
