"""Quota wave tests (FR-T6 wave 2): Free-tier copilot-lookup budget, honest
LLM metering, and the drawer quota statics.

Covers:
- Free tenant CAN call the deterministic fast path (lookup mode) — zero LLM
  tokens, bounded by the daily lookup budget (require_lookup_budget)
- Free tenant CANNOT call the reasoned path (403 — the ai_assistant gate)
- The lookup budget is enforced (429 at the daily cap; a rejected call
  consumes nothing)
- A no-key LLM call writes NO llm_usage row (nothing was attempted)
- A failed call doesn't consume the monthly quota but appears in the
  per-capability breakdown (fallback rows kept for visibility)
- Drawer quota statics: header used/limit pill + the deterministic 403
  handling (house static-pin style — assert the exact code shape).
"""
import re
from datetime import date
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import app.models  # noqa: F401 — register all models with Base
from app.database import Base, get_db
from app.main import app
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password

REPO = Path(__file__).resolve().parent.parent
COPILOT_DRAWER = REPO / "app/templates/pmo/shell/copilot_drawer.html"
COPILOT_JS = REPO / "app/static/js/app/domains/copilot.js"


# ─────────────────────────── fixtures ───────────────────────────

@pytest.fixture
def free_auth(db):
    """Free-plan tenant + owner (JWT era) — the lookup-budget tier."""
    tenant = Tenant(name="Free Tenant", slug="free-tenant", plan="free", status="active")
    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    user = User(
        email="free@pmo.test",
        name="Free User",
        hashed_password=hash_password("TestPass123!"),
        system_role="super_admin",
        active_tenant_id=tenant.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role="owner"))
    db.commit()
    return {"user": user, "tenant": tenant}


@pytest.fixture
def free_client(db, free_auth):
    """Test client for the Free tenant (the client fixture pattern)."""
    def override_get_db():
        try:
            yield db
        finally:
            pass

    # The rate limiter is a module-level singleton — its sliding window would
    # otherwise accumulate across tests and 429 later tests.
    from app.middleware.rate_limit import rate_limiter
    rate_limiter._requests.clear()

    app.dependency_overrides[get_db] = override_get_db
    token = create_access_token({"sub": str(free_auth["user"].id)})
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {token}"})
    yield tc
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _fresh_lookup_budget(monkeypatch):
    """The lookup budget is a module-level singleton — a fresh one per test
    keeps the daily cap hermetic (no cross-test carry-over)."""
    from app.services import plan_enforcement

    monkeypatch.setattr(
        plan_enforcement,
        "lookup_budget",
        plan_enforcement._DailyCounter(plan_enforcement.LOOKUP_DAILY_LIMIT),
    )


@pytest.fixture(autouse=True)
def _llm_db(monkeypatch):
    """The LLM wrapper writes its usage row via app.database.SessionLocal —
    tests route it to the in-memory SQLite (test_llm_wrapper pattern)."""
    from tests.conftest import TestSessionLocal

    monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
    yield


class _FakeClient:
    """httpx.Client stand-in — behavior 'count' (record attempts) or 'fail'."""

    def __init__(self, behavior="count"):
        self.behavior = behavior
        self.attempts = []

    def __call__(self, **kwargs):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, *a, **k):
        self.attempts.append(1)
        if self.behavior == "fail":
            raise httpx.ConnectError("connection refused")
        raise AssertionError("unreachable in these tests")


# ─────────────── Free-tier copilot-lookup budget (P3) ───────────────

def test_free_tenant_can_call_the_fast_path(free_client):
    """mode=lookup forces the deterministic fast path — 200 for a Free
    tenant (no ai_assistant gate; the daily budget is the bound)."""
    resp = free_client.post(
        "/api/ai/copilot/chat",
        json={"question": "What is overdue for me?", "mode": "lookup"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["answer"]
    assert "interaction_id" in body
    assert "references" in body


def test_free_tenant_cannot_call_the_reasoned_path(free_client):
    """mode=reasoned forces the LLM writer — 403 behind the ai_assistant
    feature gate for a Free tenant."""
    resp = free_client.post(
        "/api/ai/copilot/chat",
        json={"question": "Draft a deep analysis of project risk", "mode": "reasoned"},
    )
    assert resp.status_code == 403
    assert "ai_assistant" in resp.json()["detail"]


def test_lookup_budget_enforced_at_the_daily_cap(free_client, free_auth, monkeypatch):
    """The daily cap 429s after LOOKUP_DAILY_LIMIT calls; a rejected call
    consumes nothing (the counter stays at the cap)."""
    from app.services import plan_enforcement

    monkeypatch.setattr(plan_enforcement, "lookup_budget", plan_enforcement._DailyCounter(2))

    for _ in range(2):
        resp = free_client.post(
            "/api/ai/copilot/chat",
            json={"question": "What is overdue for me?", "mode": "lookup"},
        )
        assert resp.status_code == 200

    resp = free_client.post(
        "/api/ai/copilot/chat",
        json={"question": "What is overdue for me?", "mode": "lookup"},
    )
    assert resp.status_code == 429
    assert "Daily lookup limit reached" in resp.json()["detail"]
    day, count = plan_enforcement.lookup_budget._counts[free_auth["tenant"].id]
    assert day == date.today()
    assert count == 2  # the rejected call consumed nothing


# ─────────────── Honest metering: llm_usage rows (P3) ───────────────

def test_no_key_llm_call_writes_no_usage_row(db, free_auth, monkeypatch):
    """A call with no API key configured attempted nothing — no HTTP request
    and no llm_usage row (honest metering)."""
    from app.models.llm_usage import LlmUsage
    from app.services.llm import FALLBACK_TEXT, call_llm
    from app.services.usage_service import ai_calls_this_month

    fake = _FakeClient("count")
    monkeypatch.setattr(httpx, "Client", fake)

    tid = free_auth["tenant"].id
    out = call_llm("system", "user", tenant_config={"tenant_id": tid})
    assert out == FALLBACK_TEXT
    assert fake.attempts == []  # no HTTP call without a key
    assert db.query(LlmUsage).filter(LlmUsage.tenant_id == tid).count() == 0
    assert ai_calls_this_month(db, tid) == 0


def test_failed_call_does_not_consume_quota_but_appears_in_breakdown(db, free_auth, monkeypatch):
    """A failed call (dead proxy) writes the ok=0 fallback row — kept for the
    per-capability breakdown — but does NOT consume the monthly quota."""
    from app.models.llm_usage import LlmUsage
    from app.services.llm import FALLBACK_TEXT, call_llm
    from app.services.usage_service import ai_calls_this_month, ai_capability_breakdown

    monkeypatch.setattr("app.services.llm.RETRY_DELAY_S", 0)  # no real sleep in tests
    fake = _FakeClient("fail")
    monkeypatch.setattr(httpx, "Client", fake)

    tid = free_auth["tenant"].id
    out = call_llm("s", "u", tenant_config={"api_key": "k", "tenant_id": tid},
                   feature="copilot.reasoned")
    assert out == FALLBACK_TEXT

    # The fallback row is kept for the per-capability breakdown…
    rows = db.query(LlmUsage).filter(LlmUsage.tenant_id == tid).all()
    assert len(rows) == 1
    assert rows[0].ok is False and rows[0].error == "fallback"
    # …but a dead proxy must never eat the monthly quota.
    assert ai_calls_this_month(db, tid) == 0
    breakdown = ai_capability_breakdown(db, tid)
    assert "copilot.reasoned" in breakdown
    assert breakdown["copilot.reasoned"]["calls"] == 1


# ─────────────── Drawer quota statics (house static-pin style) ───────────────

def _read(path: Path) -> str:
    assert path.exists(), f"{path.name} missing"
    return path.read_text(encoding="utf-8")


def _js_body(src: str, name: str) -> str:
    """A store method body — the test_qa_sweep_static._js_body pattern."""
    m = re.search(
        rf"(?:get {name}\(\) \{{|async {name}\([^)]*\) \{{|{name}\([^)]*\) \{{)(.*?\n\}},)",
        src, re.S,
    )
    assert m, f"{name} missing"
    return m.group(0)


def test_drawer_header_renders_the_quota_pill():
    """The header shows ai_calls used/limit, keyed on the copilotQuota state,
    hidden for unlimited plans (999999)."""
    src = _read(COPILOT_DRAWER)
    assert ('x-show="copilotQuota && copilotQuota.limit != null '
            '&& copilotQuota.limit < 999999"' in src)
    assert "copilotQuota.used + '/' + copilotQuota.limit" in src


def test_drawer_403_renders_the_deterministic_settings_cta():
    """A quota-exceeded message renders the Open Settings chip, not a bare
    error bubble."""
    src = _read(COPILOT_DRAWER)
    assert "msg.quotaExceeded" in src
    assert '@click="openCopilotSettings()"' in src


def test_copilot_js_fetches_usage_as_the_drawer_opens():
    """toggleCopilot loads /tenant/usage when the drawer opens."""
    js = _read(COPILOT_JS)
    body = _js_body(js, "toggleCopilot")
    assert "this.copilotLoadQuota();" in body
    loader = _js_body(js, "copilotLoadQuota")
    assert "'/tenant/usage'" in loader
    assert "data.ai_calls" in loader and "data.ai_calls_limit" in loader


def test_copilot_js_403_renders_the_deterministic_message():
    """The 403 chat path tags quota errors and renders the ONE deterministic
    text with the Settings CTA — never a bare error bubble."""
    js = _read(COPILOT_JS)
    assert "err.quota = true" in js          # the 403 tag (stream path)
    assert "m.quotaExceeded = true" in js    # the bubble flag the drawer keys on
    assert "_copilotQuotaExceededText" in js  # one deterministic text
    cta = _js_body(js, "openCopilotSettings")
    assert "this.copilotOpen = false" in cta
    assert "this.navigate('settings')" in cta
