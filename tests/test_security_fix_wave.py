"""Security fix wave — regression tests for the 5-lens review findings.

P0 cross-tenant user deletion (IDOR), P0 forgeable-JWT tv enforcement +
production fail-fast, P1 dev CORS posture, P1 suspended-tenant billing gate,
P2 export token_version revocation, P2 login lockout XFF hardening.
"""
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from jose import jwt as jose_jwt
from starlette.requests import Request as StarletteRequest

from app.config import settings
from app.database import get_db
from app.main import app
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.routers import auth as auth_router
from app.services.auth import create_access_token, hash_password

# ---------------------------------------------------------------------------
# Helpers / fixtures
# ---------------------------------------------------------------------------

def _make_user(db, email, system_role="member", tenant=None, tenant_role="member"):
    user = User(
        email=email,
        name=email.split("@")[0],
        hashed_password=hash_password("Passw0rd!123"),
        system_role=system_role,
        active_tenant_id=tenant.id if tenant else None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    if tenant is not None:
        db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role=tenant_role))
        db.commit()
    return user


def _auth_header(user):
    return {
        "Authorization": f"Bearer {create_access_token({'sub': str(user.id)}, token_version=user.token_version or 0)}"
    }


@pytest.fixture
def tc(db):
    """TestClient bound to the test db (no auth pre-applied — tokens per request)."""
    from app.middleware.rate_limit import rate_limiter

    rate_limiter._requests.clear()

    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def two_tenants(db):
    tenant_a = Tenant(name="Tenant A", slug="tenant-a", plan="enterprise", status="active")
    tenant_b = Tenant(name="Tenant B", slug="tenant-b", plan="enterprise", status="active")
    db.add_all([tenant_a, tenant_b])
    db.commit()
    db.refresh(tenant_a)
    db.refresh(tenant_b)
    return tenant_a, tenant_b


# ---------------------------------------------------------------------------
# P0 — cross-tenant user deletion (IDOR)
# ---------------------------------------------------------------------------

def test_pm_cannot_delete_user_in_other_tenant(db, tc, two_tenants):
    tenant_a, tenant_b = two_tenants
    pm = _make_user(db, "pm-a@fixwave.example.com", system_role="project_manager", tenant=tenant_a)
    victim = _make_user(db, "victim-b@fixwave.example.com", system_role="member", tenant=tenant_b)
    resp = tc.delete(f"/api/users/{victim.id}", headers=_auth_header(pm))
    assert resp.status_code == 403
    assert db.query(User).filter(User.id == victim.id).first() is not None


def test_am_cannot_delete_user_in_other_tenant(db, tc, two_tenants):
    tenant_a, tenant_b = two_tenants
    am = _make_user(db, "am-a@fixwave.example.com", system_role="account_manager", tenant=tenant_a)
    victim = _make_user(db, "victim-b2@fixwave.example.com", system_role="member", tenant=tenant_b)
    resp = tc.delete(f"/api/users/{victim.id}", headers=_auth_header(am))
    assert resp.status_code == 403
    assert db.query(User).filter(User.id == victim.id).first() is not None


def test_member_cannot_delete_user_in_other_tenant(db, tc, two_tenants):
    tenant_a, tenant_b = two_tenants
    member = _make_user(db, "member-a@fixwave.example.com", system_role="member", tenant=tenant_a)
    victim = _make_user(db, "victim-b3@fixwave.example.com", system_role="member", tenant=tenant_b)
    resp = tc.delete(f"/api/users/{victim.id}", headers=_auth_header(member))
    assert resp.status_code == 403
    assert db.query(User).filter(User.id == victim.id).first() is not None


def test_tenant_admin_can_delete_within_own_tenant(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    admin = _make_user(
        db, "admin-a@fixwave.example.com", system_role="member", tenant=tenant_a, tenant_role="admin"
    )
    member = _make_user(db, "member-a2@fixwave.example.com", system_role="member", tenant=tenant_a)
    resp = tc.delete(f"/api/users/{member.id}", headers=_auth_header(admin))
    assert resp.status_code == 204
    assert db.query(User).filter(User.id == member.id).first() is None


def test_pm_can_delete_member_in_own_tenant(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    pm = _make_user(db, "pm-a2@fixwave.example.com", system_role="project_manager", tenant=tenant_a)
    member = _make_user(db, "member-a3@fixwave.example.com", system_role="member", tenant=tenant_a)
    resp = tc.delete(f"/api/users/{member.id}", headers=_auth_header(pm))
    assert resp.status_code == 204


def test_shared_membership_row_counts_as_same_tenant(db, tc, two_tenants):
    """A user whose active tenant differs but who holds a membership row in
    the admin's tenant is still deletable within that tenant."""
    tenant_a, tenant_b = two_tenants
    admin = _make_user(
        db, "admin-a2@fixwave.example.com", system_role="member", tenant=tenant_a, tenant_role="admin"
    )
    multihomed = _make_user(db, "multi@fixwave.example.com", system_role="member", tenant=tenant_b)
    db.add(TenantMembership(user_id=multihomed.id, tenant_id=tenant_a.id, role="member"))
    db.commit()
    resp = tc.delete(f"/api/users/{multihomed.id}", headers=_auth_header(admin))
    assert resp.status_code == 204


def test_super_admin_still_deletes_across_tenants(db, tc, two_tenants):
    tenant_a, tenant_b = two_tenants
    sa = _make_user(
        db, "sa@fixwave.example.com", system_role="super_admin", tenant=tenant_a, tenant_role="owner"
    )
    victim = _make_user(db, "victim-b4@fixwave.example.com", system_role="member", tenant=tenant_b)
    resp = tc.delete(f"/api/users/{victim.id}", headers=_auth_header(sa))
    assert resp.status_code == 204


# ---------------------------------------------------------------------------
# P0 — forgeable JWTs: tv enforcement + production fail-fast
# ---------------------------------------------------------------------------

def test_mint_always_stamps_tv(db):
    payload = jose_jwt.decode(
        create_access_token({"sub": "42"}), settings.secret_key, algorithms=[settings.algorithm]
    )
    assert payload["tv"] == 0


def test_token_without_tv_claim_is_rejected(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "notv@fixwave.example.com", system_role="member", tenant=tenant_a)
    forged = jose_jwt.encode(
        {"sub": str(u.id), "exp": datetime.now(UTC) + timedelta(hours=1)},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    resp = tc.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert resp.status_code == 401


def test_token_with_stale_tv_is_rejected(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "stale@fixwave.example.com", system_role="member", tenant=tenant_a)
    token = create_access_token({"sub": str(u.id)}, token_version=u.token_version or 0)
    u.token_version = (u.token_version or 0) + 1
    db.commit()
    resp = tc.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 401


def test_token_with_matching_tv_is_accepted(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "current@fixwave.example.com", system_role="member", tenant=tenant_a)
    token = create_access_token({"sub": str(u.id)}, token_version=u.token_version or 0)
    resp = tc.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200


def test_production_default_secret_refuses_to_start(monkeypatch):
    from app import main as main_module

    monkeypatch.setattr(
        main_module,
        "settings",
        SimpleNamespace(is_production=True, has_default_secret=True, debug=False),
    )
    with pytest.raises(RuntimeError, match="PMO_SECRET_KEY"):
        main_module.ensure_safe_production_secret()


def test_development_default_secret_does_not_raise(monkeypatch):
    from app import main as main_module

    monkeypatch.setattr(
        main_module,
        "settings",
        SimpleNamespace(is_production=False, has_default_secret=True, debug=True),
    )
    main_module.ensure_safe_production_secret()  # warning only — no raise


def test_production_real_secret_does_not_raise(monkeypatch):
    from app import main as main_module

    monkeypatch.setattr(
        main_module,
        "settings",
        SimpleNamespace(is_production=True, has_default_secret=False, debug=False),
    )
    main_module.ensure_safe_production_secret()  # no raise


# ---------------------------------------------------------------------------
# P1 — dev CORS posture (no origin reflection with credentials)
# ---------------------------------------------------------------------------

def test_cors_unknown_origin_not_reflected(db):
    tc = TestClient(app)
    resp = tc.options(
        "/health",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "GET",
        },
    )
    # Disallowed preflight: Starlette 400s and NEVER grants the origin —
    # no access-control-allow-origin reflection (allow-credentials on a
    # 400 with no granted origin grants nothing).
    assert "access-control-allow-origin" not in resp.headers


def test_cors_configured_origin_allowed_with_credentials(db):
    tc = TestClient(app)
    resp = tc.options(
        "/health",
        headers={
            "Origin": "http://localhost:8000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:8000"
    assert resp.headers.get("access-control-allow-credentials") == "true"


# ---------------------------------------------------------------------------
# P1 — suspended tenants: member traffic blocked, admin read-only
# ---------------------------------------------------------------------------

@pytest.fixture
def suspended_setup(db):
    tenant = Tenant(name="Susp Co", slug="susp-co", plan="team", status="suspended")
    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    member = _make_user(db, "smember@fixwave.example.com", system_role="member", tenant=tenant)
    admin = _make_user(
        db, "sadmin@fixwave.example.com", system_role="member", tenant=tenant, tenant_role="admin"
    )
    return tenant, member, admin


def test_suspended_tenant_member_gets_403_billing_message(db, tc, suspended_setup):
    _, member, _ = suspended_setup
    resp = tc.get("/api/notifications", headers=_auth_header(member))
    assert resp.status_code == 403
    assert "billing" in resp.json()["detail"].lower()


def test_suspended_tenant_admin_read_ok(db, tc, suspended_setup):
    _, _, admin = suspended_setup
    resp = tc.get("/api/notifications", headers=_auth_header(admin))
    assert resp.status_code == 200


def test_suspended_tenant_admin_write_blocked(db, tc, suspended_setup):
    _, _, admin = suspended_setup
    resp = tc.put("/api/notifications/read-all", headers=_auth_header(admin))
    assert resp.status_code == 403
    assert "read-only" in resp.json()["detail"].lower()


def test_suspended_tenant_super_admin_keeps_access(db, tc, suspended_setup):
    tenant, _, _ = suspended_setup
    sa = _make_user(
        db, "super@fixwave.example.com", system_role="super_admin", tenant=tenant, tenant_role="owner"
    )
    resp = tc.put("/api/notifications/read-all", headers=_auth_header(sa))
    assert resp.status_code == 200


def test_cancelled_tenant_member_403(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    tenant_a.status = "cancelled"
    db.commit()
    member = _make_user(db, "cmember@fixwave.example.com", system_role="member", tenant=tenant_a)
    resp = tc.get("/api/notifications", headers=_auth_header(member))
    assert resp.status_code == 403


def test_active_tenant_member_unchanged(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    member = _make_user(db, "amember@fixwave.example.com", system_role="member", tenant=tenant_a)
    resp = tc.get("/api/notifications", headers=_auth_header(member))
    assert resp.status_code == 200


# ---------------------------------------------------------------------------
# P2 — export endpoints honor token_version revocation
# ---------------------------------------------------------------------------

def test_export_token_revoked_after_version_bump(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "exporter@fixwave.example.com", system_role="member", tenant=tenant_a)
    token = create_access_token({"sub": str(u.id)}, token_version=u.token_version or 0)
    u.token_version = (u.token_version or 0) + 1
    db.commit()
    resp = tc.get(f"/api/export/tasks?token={token}")
    assert resp.status_code == 401


def test_export_token_without_tv_rejected(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "exporter2@fixwave.example.com", system_role="member", tenant=tenant_a)
    forged = jose_jwt.encode(
        {"sub": str(u.id), "exp": datetime.now(UTC) + timedelta(hours=1)},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    resp = tc.get(f"/api/export/tasks?token={forged}")
    assert resp.status_code == 401


def test_export_token_with_valid_tv_200(db, tc, two_tenants):
    tenant_a, _ = two_tenants
    u = _make_user(db, "exporter3@fixwave.example.com", system_role="member", tenant=tenant_a)
    token = create_access_token({"sub": str(u.id)}, token_version=u.token_version or 0)
    resp = tc.get(f"/api/export/tasks?token={token}")
    assert resp.status_code == 200


# ---------------------------------------------------------------------------
# P2 — login lockout XFF hardening + lockout dict cleanup
# ---------------------------------------------------------------------------

def _fake_request(client_host, headers=None):
    hdrs = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/auth/login",
        "headers": hdrs,
        "query_string": b"",
        "client": (client_host, 54321) if client_host else None,
    }
    return StarletteRequest(scope)


def test_xff_ignored_by_default(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxies", "")
    req = _fake_request("203.0.113.9", {"X-Forwarded-For": "1.2.3.4, 5.6.7.8"})
    assert auth_router._client_ip(req) == "203.0.113.9"


def test_xff_honored_through_trusted_proxy_right_to_left(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxies", "10.0.0.1")
    req = _fake_request("10.0.0.1", {"X-Forwarded-For": "198.51.100.7, 10.0.0.1"})
    assert auth_router._client_ip(req) == "198.51.100.7"


def test_xff_untrusted_peer_ignored(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxies", "10.0.0.1")
    req = _fake_request("203.0.113.9", {"X-Forwarded-For": "1.2.3.4"})
    assert auth_router._client_ip(req) == "203.0.113.9"


def test_xff_cidr_allowlist(monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxies", "10.0.0.0/8")
    req = _fake_request("10.1.2.3", {"X-Forwarded-For": "198.51.100.7"})
    assert auth_router._client_ip(req) == "198.51.100.7"


def test_lockout_works_on_client_host_despite_rotating_xff(db, tc):
    """Rotating XFF per attempt cannot bypass the lockout (XFF ignored by default)."""
    # Module-level singleton buckets are shared across the suite — an earlier
    # test's attempts for the same account/IP would pre-poison this bucket.
    auth_router._login_ip_attempts.clear()
    auth_router._login_account_attempts.clear()
    try:
        email = "lockout@fixwave.example.com"
        for _ in range(auth_router.LOGIN_ACCOUNT_MAX):  # 5 attempts
            rotating = f"10.1.{time.time_ns() % 250}.1"
            resp = tc.post(
                "/api/auth/login",
                json={"email": email, "password": "WrongPass999!"},
                headers={"X-Forwarded-For": rotating},
            )
            assert resp.status_code == 401
        resp = tc.post(
            "/api/auth/login",
            json={"email": email, "password": "WrongPass999!"},
            headers={"X-Forwarded-For": "10.1.9.9"},
        )
        assert resp.status_code == 429
        assert "Retry-After" in resp.headers
    finally:
        auth_router._login_ip_attempts.clear()
        auth_router._login_account_attempts.clear()


def test_cleanup_login_lockouts_prunes_expired_keeps_recent():
    now = time.time()
    try:
        auth_router._login_ip_attempts.clear()
        auth_router._login_account_attempts.clear()
        # Both entries beyond window+lockout horizon (1200s) → key removed.
        auth_router._login_ip_attempts["1.2.3.4"] = [now - 2000, now - 1500]
        # Recent entry → kept.
        auth_router._login_ip_attempts["5.6.7.8"] = [now - 10]
        auth_router._login_account_attempts["old@fixwave.example.com"] = [now - 5000]
        auth_router.cleanup_login_lockouts()
        assert "1.2.3.4" not in auth_router._login_ip_attempts
        assert auth_router._login_ip_attempts["5.6.7.8"] == [now - 10]
        assert "old@fixwave.example.com" not in auth_router._login_account_attempts
    finally:
        auth_router._login_ip_attempts.clear()
        auth_router._login_account_attempts.clear()
