"""Platform admin console: overview, tenants with subdomain/trial/billing,
plan deactivation with tenant handling, platform roles, settings, reporting
packaging and the audit log. Plus the client portal's separate validations."""
from fastapi.testclient import TestClient

from app.main import app
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.plan import Plan
from app.models.project import Project
from app.models.tenant import Tenant
from app.models.user import User
from app.services.auth import create_access_token, hash_password


def _plan(db, name="Team", monthly=120, yearly=1200, users=25, projects=10, active=True):
    p = Plan(name=name, price_monthly=monthly, price_yearly=yearly, max_users=users, max_projects=projects, is_active=active)
    db.add(p)
    db.commit()
    db.refresh(p)
    return p


def _new_tenant(client, plan, **extra):
    body = {"tenant_name": "Gulf Health", "owner_name": "Sara Ali", "owner_email": "sara@gulf.example.com",
            "owner_password": "longenough1", "plan_id": plan.id, **extra}
    return client.post("/api/admin/tenants", json=body)


def _as_admin(db, client, role):
    r = client.post("/api/admin/platform-admins", json={"name": role, "email": f"{role.replace(' ', '').lower()}@example.com", "password": "longenough1", "role": role})
    assert r.status_code == 201, r.text
    u = db.query(User).filter(User.id == r.json()["id"]).first()
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"})
    return tc


def test_create_tenant_with_subdomain_trial_and_billing(client, db, auth_user):
    plan = _plan(db)
    r = _new_tenant(client, plan, slug="gulf-health", trial=True, billing_cycle="Yearly", billing_ref="PO 45021")
    assert r.status_code == 201, r.text
    assert r.json()["tenant_slug"] == "gulf-health"
    rows = {t["slug"]: t for t in client.get("/api/admin/console/tenants").json()}
    t = rows["gulf-health"]
    assert t["display_status"] == "Trial" and t["trial_days_left"] == 14
    assert t["billing"]["billing_cycle"] == "Yearly" and t["billing"]["billing_ref"] == "PO 45021"
    assert "sara@gulf.example.com" in t["emails"]
    # the subdomain is unique and validated
    assert _new_tenant(client, plan, slug="gulf-health", owner_email="b@gulf.example.com").status_code == 400
    assert _new_tenant(client, plan, slug="No Spaces!", owner_email="c@gulf.example.com").status_code == 422
    # ending the trial makes it an active, paying tenant
    assert client.put(f"/api/admin/tenants/{t['id']}/billing", json={"end_trial": True}).status_code == 200
    assert {x["slug"]: x for x in client.get("/api/admin/console/tenants").json()}["gulf-health"]["display_status"] == "Active"


def test_overview_counts_revenue_attention_and_activity(client, db, auth_user):
    plan = _plan(db)
    _new_tenant(client, plan, slug="trial-co", trial=True)
    paying = _new_tenant(client, plan, slug="paying-co", owner_email="p@paying.example.com", tenant_name="Paying Co").json()
    client.put(f"/api/admin/tenants/{paying['tenant_id']}/billing", json={"billing_cycle": "Yearly"})
    o = client.get("/api/admin/console/overview").json()
    assert o["counts"]["trial"] == 1
    assert o["mrr"] >= 100  # 1200 / 12 from the yearly tenant
    assert any(a["kind"] == "trial" for a in o["attention"])
    assert len(o["months"]) == 6 and o["months"][-1]["count"] >= 2
    assert o["recent"] and o["recent"][0]["action"]


def test_suspend_needs_reason_in_audit(client, db, auth_user):
    plan = _plan(db)
    tid = _new_tenant(client, plan, slug="sus-co").json()["tenant_id"]
    assert client.put(f"/api/admin/tenants/{tid}/status?status=suspended&reason=Unpaid%20invoice").status_code == 200
    audit = client.get("/api/admin/audit").json()["items"]
    assert audit[0]["action"] == "Suspended tenant" and audit[0]["reason"] == "Unpaid invoice"
    o = client.get("/api/admin/console/overview").json()
    assert any(a["kind"] == "suspended" and "Unpaid invoice" in a["text"] for a in o["attention"])


def test_deactivate_plan_keep_or_move_tenants(client, db, auth_user):
    old, new = _plan(db, "Old"), _plan(db, "New", users=50)
    tid = _new_tenant(client, old, slug="mover-co").json()["tenant_id"]
    # move the tenants to the new plan
    assert client.post(f"/api/admin/plans/{old.id}/deactivate", json={"move_to": new.id}).status_code == 200
    db.expire_all()
    assert db.query(Tenant).filter(Tenant.id == tid).first().plan_id == new.id
    assert db.query(Plan).filter(Plan.id == old.id).first().is_active is False
    # keep them: the plan goes off and the tenants stay on it
    tid2 = _new_tenant(client, new, slug="keeper-co", owner_email="k@keeper.example.com").json()["tenant_id"]
    assert client.post(f"/api/admin/plans/{new.id}/deactivate", json={"move_to": None}).status_code == 200
    db.expire_all()
    assert db.query(Tenant).filter(Tenant.id == tid2).first().plan_id == new.id
    # can't move onto an inactive plan
    assert client.post(f"/api/admin/plans/{new.id}/deactivate", json={"move_to": old.id}).status_code == 400


def test_platform_roles_limit_what_admins_change(client, db, auth_user):
    plan = _plan(db)
    support = _as_admin(db, client, "Support")
    billing = _as_admin(db, client, "Billing")
    cs = _as_admin(db, client, "Customer Success")
    # everyone reads the console
    for tc in (support, billing, cs):
        assert tc.get("/api/admin/console/tenants").status_code == 200
    # Support: users yes, plans and tenants no
    assert support.post("/api/admin/plans", json={"name": "Nope"}).status_code == 403
    assert support.post("/api/admin/tenants", json={"tenant_name": "X", "owner_name": "Y", "owner_email": "y@x.example.com", "owner_password": "longenough1", "plan_id": plan.id}).status_code == 403
    # Billing: plans yes, admins no
    assert billing.post("/api/admin/plans", json={"name": "Billing plan"}).status_code == 200
    assert billing.post("/api/admin/platform-admins", json={"name": "z", "email": "z@example.com", "password": "longenough1"}).status_code == 403
    # Customer Success: tenants yes, plans no
    assert cs.post("/api/admin/tenants", json={"tenant_name": "CS Co", "owner_name": "Y", "owner_email": "cs-owner@example.com", "owner_password": "longenough1", "plan_id": plan.id, "slug": "cs-co"}).status_code == 201
    assert cs.put(f"/api/admin/plans/{plan.id}", json={"price_monthly": 1}).status_code == 403
    # roles show on the admins list; the last Super admin can't be demoted
    admins = {a["email"]: a for a in client.get("/api/admin/users?kind=platform").json()}
    assert admins["support@example.com"]["role"] == "Support"
    me = client.get("/api/admin/platform-roles").json()["me"]
    assert me["role"] == "Super admin" and "admins" in me["perms"]


def test_settings_announcement_and_packaging(client, db, auth_user):
    plan = _plan(db)
    assert client.put("/api/admin/settings", json={"currency": "AED", "trial_days": 30, "announcement": {"on": True, "text": "Maintenance Friday", "tone": "orange"}}).status_code == 200
    s = client.get("/api/admin/settings").json()
    assert s["currency"] == "AED" and s["trial_days"] == 30
    assert client.get("/api/platform/announcement").json()["text"] == "Maintenance Friday"
    assert client.put("/api/admin/settings", json={"currency": "XXX"}).status_code == 422
    # a plan that doesn't include a report hides it from its tenants
    rep = client.get("/api/admin/reporting").json()
    assert {r["id"] for r in rep["reports"]} >= {"status", "client"}
    assert client.put("/api/admin/reporting/packaging", json={"plan_id": plan.id, "reports": ["status"]}).status_code == 200
    tenant = auth_user["tenant"]
    tenant.plan_id = plan.id
    db.commit()
    ids = {r["id"] for r in client.get("/api/reports/catalog").json()["reports"]}
    assert ids == {"status"}


def _portal_client(db, auth_user):
    tenant = auth_user["tenant"]
    c = Client(name="Acme Client", tenant_id=tenant.id, contact_email="c@acme.example.com", portal_enabled=True)
    db.add(c)
    db.commit()
    p = Project(name="Acme Portal", tenant_id=tenant.id, client_id=c.id)
    db.add(p)
    db.commit()
    it = BacklogItem(tenant_id=tenant.id, project_id=p.id, title="Search", description="Users can search", acceptance_criteria="Works in AR and EN", current_phase="Requirements")
    db.add(it)
    db.commit()
    from app.models.portal import ClientUser
    cu = ClientUser(client_id=c.id, tenant_id=tenant.id, name="Cara Client", email="cara@acme.example.com", hashed_password=hash_password("longenough1"), is_active=True)
    db.add(cu)
    db.commit()
    tc = TestClient(app)
    res = tc.post("/api/portal/login", json={"email": "cara@acme.example.com", "password": "longenough1"})
    assert res.status_code == 200, res.text
    tc.headers.update({"Authorization": f"Bearer {res.json()['access_token']}"})
    return tc, it


def test_portal_validates_requirement_and_criteria_separately(client, db, auth_user):
    tc, it = _portal_client(db, auth_user)
    items = tc.get("/api/portal/validate").json()["items"]
    assert items[0]["pending"] and not items[0]["requirement_validated"] and not items[0]["criteria_validated"]
    assert tc.get("/api/portal/overview").json()["counts"]["to_validate"] == 1
    r = tc.post("/api/portal/validate", json={"item_id": it.id, "part": "criteria", "validated": True})
    assert r.status_code == 200 and r.json()["criteria_validated"] and not r.json()["requirement_validated"]
    db.expire_all()
    item = db.query(BacklogItem).filter(BacklogItem.id == it.id).first()
    # the client's sign-off is its own field: the Product Owner's stays untouched
    assert item.criteria_client_at and not item.criteria_validated_at and not item.req_validated_at
    tc.post("/api/portal/validate", json={"item_id": it.id, "part": "requirement", "validated": True})
    assert tc.get("/api/portal/overview").json()["counts"]["to_validate"] == 0
    assert tc.post("/api/portal/validate", json={"item_id": it.id, "part": "other", "validated": True}).status_code == 422


def test_portal_invite_really_sends_an_email(client, db, auth_user, monkeypatch):
    sent = []
    monkeypatch.setattr("app.services.email.send_email", lambda **kw: sent.append(kw) or True)
    c = Client(name="Invite Co", tenant_id=auth_user["tenant"].id, contact_email="boss@invite.example.com", contact_name="Boss")
    db.add(c)
    db.commit()
    r = client.post(f"/api/clients/{c.id}/portal", json={"passcode": "longpasscode1"})
    assert r.status_code == 200 and r.json()["invite_sent"]
    assert sent[-1]["to_email"] == "boss@invite.example.com" and "longpasscode1" in sent[-1]["body"] and "/portal" in sent[-1]["body"]
    r = client.post(f"/api/clients/{c.id}/portal/resend-invite")
    assert r.status_code == 200 and len(sent) == 2 and "longpasscode1" not in sent[-1]["body"]
    # when the email service fails, the button says so instead of claiming it was sent
    monkeypatch.setattr("app.services.email.send_email", lambda **kw: False)
    assert client.post(f"/api/clients/{c.id}/portal/resend-invite").status_code == 502
