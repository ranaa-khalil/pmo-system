"""PLAN_LIMITS convergence — the ONE resolver (usage_service.resolve_limits).

Covers:
- Merge semantics: a tenant.limits override wins per-key, missing keys fall
  back to the PLAN_LIMITS tier defaults, a null override means unlimited,
  unknown keys are dropped (stale legacy drift never leaks into consumers).
- Write validation: the tenant update endpoint rejects unknown limit keys
  with 422 listing the valid keys, and accepted overrides drive enforcement
  (/tenant/limits, /tenant/usage).
- Vocabulary exposure: the tenant settings response carries limit_keys.
- Confinement: PLAN_LIMITS is read only by its definition module and the
  resolver module — no other app module may import it (the drift guard).
- Rate limiter: the per-plan bucket size is the resolver's read, and a
  tenant.limits "requests_per_minute" override beats the plan tier.
"""
import asyncio
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.responses import JSONResponse

import app.models  # noqa: F401 — register all models with Base
from app.database import get_db
from app.main import app
from app.models.tenant import PLAN_LIMITS, Tenant, TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password

REPO = Path(__file__).resolve().parent.parent


# ─────────────────────────── fixtures ───────────────────────────

@pytest.fixture
def free_world(db):
    """Free-plan tenant + owner (JWT era) — the tightest tier."""
    tenant = Tenant(name="Limits Co", slug="limits-co", plan="free", status="active")
    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    user = User(
        email="limits@pmo.test",
        name="Limits Owner",
        hashed_password=hash_password("TestPass123!"),
        system_role="super_admin",
        active_tenant_id=tenant.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role="owner"))
    db.commit()
    return {"tenant": tenant, "user": user}


@pytest.fixture
def limits_client(db, free_world):
    """TestClient for the free tenant (the client fixture pattern)."""
    def override_get_db():
        try:
            yield db
        finally:
            pass

    from app.middleware.rate_limit import rate_limiter
    rate_limiter._requests.clear()

    app.dependency_overrides[get_db] = override_get_db
    token = create_access_token({"sub": str(free_world["user"].id)})
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {token}"})
    yield tc
    app.dependency_overrides.clear()


# ─────────────── 1. Merge semantics (the ONE resolver) ───────────────

def test_override_wins_per_key(db, free_world):
    """A canonical tenant.limits override beats the PLAN_LIMITS tier value;
    keys the override omits fall back to the tier defaults."""
    from app.services.usage_service import resolve_limits

    tenant = free_world["tenant"]
    db.refresh(tenant)
    tenant.limits = json.dumps({"ai_calls": 42})
    db.commit()

    resolved = resolve_limits(db, tenant)
    assert resolved["ai_calls"] == 42          # override wins
    assert resolved["users"] == PLAN_LIMITS["free"]["users"]      # fallback: 3
    assert resolved["projects"] == PLAN_LIMITS["free"]["projects"]  # fallback: 1
    assert resolved["storage_bytes"] == PLAN_LIMITS["free"]["storage_bytes"]
    assert resolved["portals"] == PLAN_LIMITS["free"]["portals"]
    assert resolved["requests_per_minute"] == 500  # the free tier bucket


def test_null_override_means_unlimited(db, free_world):
    """A null override un-sets the tier limit (unlimited), not a crash."""
    from app.services.usage_service import resolve_limits

    tenant = free_world["tenant"]
    db.refresh(tenant)
    tenant.limits = json.dumps({"portals": None})
    db.commit()

    resolved = resolve_limits(db, tenant)
    assert resolved["portals"] is None


def test_unknown_and_legacy_keys_are_dropped(db, free_world):
    """Unknown keys (and the legacy max_* propagation spelling) never reach
    the resolved limits — stale drift is inert, the tier default applies."""
    from app.services.usage_service import UNLIMITED, get_limits, resolve_limits

    tenant = free_world["tenant"]
    db.refresh(tenant)
    tenant.limits = json.dumps({"bogus": 9, "max_ai_calls": 7})
    db.commit()

    resolved = resolve_limits(db, tenant)
    assert "bogus" not in resolved
    assert "max_ai_calls" not in resolved
    assert resolved["ai_calls"] == PLAN_LIMITS["free"]["ai_calls"]  # tier wins

    # The METRIC-keyed view (settings_service's seam) sees tier defaults too
    limits = get_limits(tenant)
    assert limits["ai_calls"] == PLAN_LIMITS["free"]["ai_calls"]
    assert limits["users"] == UNLIMITED or limits["users"] == PLAN_LIMITS["free"]["users"]


def test_unknown_plan_gets_no_resource_defaults(db, free_world):
    """A plan outside the tier table gets no resource defaults — unlimited,
    the no-surprise-403s convention — and the DEFAULT_LIMIT rate bucket."""
    from app.middleware.rate_limit import DEFAULT_LIMIT
    from app.services.usage_service import resolve_limits

    tenant = free_world["tenant"]
    db.refresh(tenant)
    tenant.plan = "custom-tier"
    tenant.limits = None
    db.commit()

    resolved = resolve_limits(db, tenant)
    assert resolved == {"requests_per_minute": DEFAULT_LIMIT}


# ─────────────── 2. Write validation — unknown keys 422 ───────────────

def test_update_tenant_rejects_unknown_limit_keys(limits_client, free_world, db):
    """PUT /tenant with an unknown limit key 422s listing the valid keys."""
    resp = limits_client.put("/api/tenant", json={"limits": {"bogus": 5}})
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    assert "bogus" in detail
    assert "users" in detail and "requests_per_minute" in detail
    # The invalid write never landed
    db.refresh(free_world["tenant"])
    assert free_world["tenant"].limits is None


def test_update_tenant_accepts_canonical_overrides(limits_client, free_world, db):
    """A canonical override write lands as tenant.limits JSON and drives
    the read-through endpoints (/tenant/limits, /tenant/usage)."""
    resp = limits_client.put("/api/tenant", json={"limits": {"ai_calls": 2, "users": None}})
    assert resp.status_code == 200

    db.refresh(free_world["tenant"])
    assert json.loads(free_world["tenant"].limits) == {"ai_calls": 2, "users": None}

    data = limits_client.get("/api/tenant/limits").json()
    assert data["limits"]["max_ai_calls"] == 2      # override wins
    assert data["limits"]["max_users"] == 999999    # null override = unlimited

    usage = limits_client.get("/api/tenant/usage").json()
    assert usage["ai_calls_limit"] == 2             # enforcement rides the resolver


def test_settings_response_exposes_the_limit_vocabulary(limits_client):
    """GET /tenant/settings carries limit_keys — the canonical vocabulary the
    override layer accepts (response-only; no new UI)."""
    resp = limits_client.get("/api/tenant/settings")
    assert resp.status_code == 200
    body = resp.json()
    assert body["limit_keys"] == [
        "users", "projects", "ai_calls", "storage_bytes", "portals",
        "requests_per_minute",
    ]


# ─────────────── 3. Confinement — no direct PLAN_LIMITS reads ───────────────

def _plan_limits_name_tokens(path: Path) -> list[int]:
    """Line numbers of PLAN_LIMITS NAME tokens — comments and docstrings are
    prose, not reads, and never flag."""
    import tokenize

    lines = []
    with open(path, "rb") as handle:
        try:
            for tok in tokenize.tokenize(handle.readline):
                if tok.type == tokenize.NAME and tok.string == "PLAN_LIMITS":
                    lines.append(tok.start[0])
        except (tokenize.TokenError, IndentationError):
            pass  # a syntax-broken file is not this test's problem
    return lines


def test_plan_limits_reads_are_confined_to_the_resolver():
    """PLAN_LIMITS may only be READ in its definition module
    (app/models/tenant.py) and the resolver module
    (app/services/usage_service.py) — every other consumer routes through
    the resolver (the drift guard; prose mentions don't count)."""
    allowed = {"app/models/tenant.py", "app/services/usage_service.py"}
    offenders = {}
    for path in sorted((REPO / "app").rglob("*.py")):
        rel = path.relative_to(REPO).as_posix()
        if rel in allowed:
            continue
        lines = _plan_limits_name_tokens(path)
        if lines:
            offenders[rel] = lines
    assert offenders == {}


def test_resolver_defaults_mirror_the_tier_table():
    """plan_limit_defaults serves exactly the PLAN_LIMITS tier values plus
    the per-plan rate bucket — one merge, one read."""
    from app.middleware.rate_limit import DEFAULT_LIMIT, RATE_LIMITS
    from app.services.usage_service import plan_limit_defaults

    for plan, tier in PLAN_LIMITS.items():
        defaults = plan_limit_defaults(plan)
        for key, value in tier.items():
            assert defaults[key] == value
        assert defaults["requests_per_minute"] == RATE_LIMITS[plan]
    assert plan_limit_defaults("not-a-tier")["requests_per_minute"] == DEFAULT_LIMIT


# ─────────────── 4. Rate limiter — bucket rides the resolver ───────────────

def _dispatch(scope):
    """Run RateLimitMiddleware.dispatch against a preset scope."""
    from app.middleware.rate_limit import RateLimitMiddleware

    async def call_next(request):
        return JSONResponse({})

    request = Request(scope)
    middleware = RateLimitMiddleware(app=None)
    return asyncio.run(middleware.dispatch(request, call_next))


def _api_scope(tenant_obj=None, plan="free"):
    state = {"tenant_id": 424242, "tenant_plan": plan}
    if tenant_obj is not None:
        state["tenant"] = tenant_obj
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "method": "GET",
        "path": "/api/anything",
        "headers": [],
        "query_string": b"",
        "state": state,
    }


def test_rate_limit_plan_bucket_comes_from_the_resolver():
    """The plan-tier bucket is the resolver's read (RATE_LIMITS is merged by
    plan_limit_defaults, never read by dispatch directly)."""
    from app.middleware.rate_limit import rate_limiter

    rate_limiter._requests.clear()
    response = _dispatch(_api_scope(plan="free"))
    assert response.headers["X-RateLimit-Limit"] == "500"  # the free tier bucket


def test_rate_limit_bucket_responds_to_a_tenant_override(db, free_world):
    """A tenant.limits requests_per_minute override beats the plan tier —
    the middleware resolves the bucket through the ONE resolver."""
    from app.middleware.rate_limit import rate_limiter

    tenant = free_world["tenant"]
    db.refresh(tenant)
    tenant.limits = json.dumps({"requests_per_minute": 7})
    db.commit()
    db.refresh(tenant)

    rate_limiter._requests.clear()
    response = _dispatch(_api_scope(tenant_obj=tenant, plan="free"))
    assert response.headers["X-RateLimit-Limit"] == "7"

    # And the 429 carries the overridden bucket once it is exhausted
    for _ in range(7):
        _dispatch(_api_scope(tenant_obj=tenant, plan="free"))
    limited = _dispatch(_api_scope(tenant_obj=tenant, plan="free"))
    assert limited.status_code == 429
    assert limited.headers["X-RateLimit-Limit"] == "7"


def test_rate_limit_bucket_falls_back_to_the_tier_without_a_tenant():
    """Without a tenant object in request.state, the plan-tier default
    applies (unauthenticated/IP-keyed requests are unchanged)."""
    from app.middleware.rate_limit import rate_limiter

    rate_limiter._requests.clear()
    response = _dispatch(_api_scope(plan="enterprise"))
    assert response.headers["X-RateLimit-Limit"] == "10000"  # enterprise tier
