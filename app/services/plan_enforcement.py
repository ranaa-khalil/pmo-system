"""Plan enforcement — feature gates based on tenant plan.

Checks whether a tenant's plan allows a specific feature.
Raises 403 with an upgrade message if the feature is not available.

Plans and features:
  Free:      basic backlog, V-Cycle, RBAC, max 1 project, 3 users
  Team:      + GitHub sync, AI assistant, approvals, KPIs, max 10 projects
  Business:  + SSO (OIDC), audit logs export, data export, unlimited projects
  Enterprise: + SAML SSO, white-label, dedicated instance
"""
from datetime import date

from fastapi import HTTPException

from app.models.tenant import PLAN_BUSINESS, PLAN_ENTERPRISE, PLAN_FREE, PLAN_TEAM

# Feature → minimum plan required
FEATURE_GATES = {
    "github_sync": PLAN_TEAM,
    "ai_assistant": PLAN_TEAM,
    "approvals": PLAN_TEAM,
    "kpis": PLAN_TEAM,
    "releases": PLAN_TEAM,
    "sprint_planning": PLAN_BUSINESS,
    "risk_register": PLAN_TEAM,
    "data_export": PLAN_BUSINESS,
    "audit_log_export": PLAN_BUSINESS,
    "sso_oidc": PLAN_BUSINESS,
    "sso_saml": PLAN_ENTERPRISE,
    "white_label": PLAN_ENTERPRISE,
}

# Plan hierarchy for comparison
_PLAN_ORDER = {PLAN_FREE: 0, PLAN_TEAM: 1, PLAN_BUSINESS: 2, PLAN_ENTERPRISE: 3}


def _plan_level(plan: str) -> int:
    return _PLAN_ORDER.get(plan, 0)


def has_feature(plan: str, feature: str) -> bool:
    """Check if a plan includes a specific feature."""
    required = FEATURE_GATES.get(feature)
    if required is None:
        return True  # No gate for this feature
    return _plan_level(plan) >= _plan_level(required)


def require_feature(plan: str, feature: str):
    """Raise 403 if the plan doesn't include the feature."""
    if not has_feature(plan, feature):
        required = FEATURE_GATES.get(feature, PLAN_FREE)
        raise HTTPException(
            status_code=403,
            detail=f"Feature '{feature}' requires the {required} plan or higher. "
                   f"Your current plan is {plan}. Contact your administrator to upgrade.",
        )


# ── Free-plan copilot-lookup budget ──────────────────────────────────────
# The deterministic fast path (copilot_lookup) costs ZERO LLM tokens, so
# cheap plans get generous free lookups instead of the ai_assistant gate —
# bounded by a per-tenant in-process daily counter (same family as the
# middleware rate limiter; Redis-backend upgradeable later). Paid plans keep
# the ai_assistant feature and are never budgeted here.
LOOKUP_DAILY_LIMIT = 200


class _DailyCounter:
    """Per-tenant in-process daily counter: {tenant_id: (date, count)}.

    check() consumes one unit and returns (allowed, used_today); the day
    key rolls over at the local midnight."""

    def __init__(self, limit: int):
        self._limit = limit
        self._counts: dict = {}

    def check(self, tenant_id) -> tuple[bool, int]:
        today = date.today()
        day, count = self._counts.get(tenant_id, (today, 0))
        if day != today:
            day, count = today, 0
        if count >= self._limit:
            return False, count
        self._counts[tenant_id] = (day, count + 1)
        return True, count + 1


# Singleton — one budget per process (matches the middleware rate limiter).
lookup_budget = _DailyCounter(LOOKUP_DAILY_LIMIT)


def require_lookup_budget(tenant_id: int) -> None:
    """Raise 429 when the tenant's daily copilot-lookup budget is spent."""
    allowed, used = lookup_budget.check(tenant_id)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=f"Daily lookup limit reached ({used}/{LOOKUP_DAILY_LIMIT} per day). "
                   f"Fast lookups reset tomorrow — upgrade your plan for the full AI assistant.",
        )
