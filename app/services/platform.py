"""Platform admin console: settings, tenant billing, admin roles and the audit log.

Every platform admin has system_role "super_admin" (that is what opens the
console and lets them read everything). What each one may CHANGE comes from
their platform role, stored in platform_kv as admin_role:{user_id}:

  Super admin       — everything
  Support           — support access, users (passwords, lock/unlock)
  Billing           — plans, a tenant's plan, limits and billing details
  Customer Success  — tenants (status, members) and users

An admin with no stored role is a Super admin (every admin before roles existed).
The check runs for every change under /api/admin/ (see enforce below).
"""
import json
import re
from datetime import date

from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from app.models.platform import PlatformAudit, PlatformKV
from app.models.user import User

ROLE_SUPER = "Super admin"
PLATFORM_ROLES: dict[str, dict] = {
    ROLE_SUPER: {
        "perms": ["tenants", "billing", "plans", "support", "users", "admins", "settings"],
        "summary": "Everything: tenants, plans, users, settings and support access.",
        "tone": "purple",
    },
    "Support": {
        "perms": ["support", "users"],
        "summary": "Reads everything. Can open a workspace for support, reset passwords and turn accounts on or off.",
        "tone": "blue",
    },
    "Billing": {
        "perms": ["billing", "plans"],
        "summary": "Reads everything. Can edit plans, change a tenant's plan, limits and billing details.",
        "tone": "green",
    },
    "Customer Success": {
        "perms": ["tenants", "users"],
        "summary": "Reads everything. Can change a tenant's status and members, and help users get back in.",
        "tone": "orange",
    },
}
PERM_LABEL = {
    "tenants": "Create, suspend and change tenants",
    "billing": "Billing details and renewals",
    "plans": "Plans, prices and report packaging",
    "support": "Open a workspace for support",
    "users": "Set passwords and turn accounts on or off",
    "admins": "Add and remove platform admins",
    "settings": "Platform settings and roles",
}
NO_PERM = {
    "tenants": "Only a Super admin or Customer Success can change tenants.",
    "billing": "Only Billing or a Super admin can change billing details.",
    "plans": "Only Billing or a Super admin can change plans.",
    "support": "Only Support or a Super admin can open a workspace.",
    "users": "Only Support, Customer Success or a Super admin can manage users.",
    "admins": "Only a Super admin can manage platform admins.",
    "settings": "Only a Super admin can change platform settings.",
}

DEFAULT_SETTINGS = {
    "default_plan_id": None,
    "trial_days": 14,
    "currency": "SAR",
    "email_from_name": "Obelion PMO",
    "announcement": {"on": False, "text": "", "tone": "blue"},
    "support_minutes": 30,
}


# ── Key-value store ──────────────────────────────────────────────────────────

def kv_get(db: Session, key: str, default=None):
    row = db.query(PlatformKV).filter(PlatformKV.key == key).first()
    if not row or row.value is None:
        return default
    try:
        return json.loads(row.value)
    except ValueError:
        return default


def kv_set(db: Session, key: str, value) -> None:
    row = db.query(PlatformKV).filter(PlatformKV.key == key).first()
    text = json.dumps(value)
    if row:
        row.value = text
    else:
        db.add(PlatformKV(key=key, value=text))


def kv_delete(db: Session, key: str) -> None:
    db.query(PlatformKV).filter(PlatformKV.key == key).delete()


def get_settings(db: Session) -> dict:
    stored = kv_get(db, "platform_settings", {}) or {}
    out = {**DEFAULT_SETTINGS, **{k: v for k, v in stored.items() if k in DEFAULT_SETTINGS}}
    out["announcement"] = {**DEFAULT_SETTINGS["announcement"], **(out.get("announcement") or {})}
    return out


# ── Tenant billing ───────────────────────────────────────────────────────────

BILLING_DEFAULT = {"billing_cycle": "Monthly", "billing_ref": "", "trial_ends_at": None, "renewal_date": None, "status_reason": None}


def get_billing(db: Session, tenant_id: int) -> dict:
    return {**BILLING_DEFAULT, **(kv_get(db, f"tenant_billing:{tenant_id}", {}) or {})}


def set_billing(db: Session, tenant_id: int, values: dict) -> dict:
    cur = get_billing(db, tenant_id)
    for k in BILLING_DEFAULT:
        if k in values:
            cur[k] = values[k]
    kv_set(db, f"tenant_billing:{tenant_id}", cur)
    return cur


def display_status(tenant_status: str, billing: dict) -> str:
    """Active | Trial | Suspended | Cancelled — a trial is an active tenant with a trial end date."""
    s = (tenant_status or "active").lower()
    if s == "suspended":
        return "Suspended"
    if s == "cancelled":
        return "Cancelled"
    if billing.get("trial_ends_at"):
        return "Trial"
    return "Active"


def days_until(iso: str | None) -> int | None:
    if not iso:
        return None
    try:
        return (date.fromisoformat(str(iso)[:10]) - date.today()).days
    except ValueError:
        return None


# ── Platform roles ───────────────────────────────────────────────────────────

def role_of(db: Session, user: User) -> str:
    role = kv_get(db, f"admin_role:{user.id}")
    return role if role in PLATFORM_ROLES else ROLE_SUPER


def perms_of(db: Session, user: User) -> list[str]:
    if user.system_role != "super_admin":
        return []
    return PLATFORM_ROLES[role_of(db, user)]["perms"]


def require_perm(db: Session, user: User, perm: str) -> None:
    if user.system_role != "super_admin":
        raise HTTPException(403, "Super admin access required.")
    if perm not in perms_of(db, user):
        raise HTTPException(403, NO_PERM.get(perm, "Your platform role can't do this."))


# First match wins. Paths are route templates under /api/admin.
RULES: list[tuple[str, str]] = [
    (r"^/api/admin/platform-admins", "admins"),
    (r"^/api/admin/users/\{user_id\}/(active|password)", "users"),
    (r"^/api/admin/tenants/\{tenant_id\}/members/\{user_id\}/reset-password", "users"),
    (r"^/api/admin/plans", "plans"),
    (r"^/api/admin/reporting", "plans"),
    (r"^/api/admin/tenants/\{tenant_id\}/(plan|billing)", "billing"),
    (r"^/api/admin/(custom-roles|settings)", "settings"),
    (r"^/api/admin/tenants", "tenants"),
]
MUTATING = {"POST", "PUT", "PATCH", "DELETE"}


def perm_for(path: str) -> str | None:
    for pattern, perm in RULES:
        if re.search(pattern, path):
            return perm
    return None


def enforce(request: Request, user: User, db: Session) -> None:
    """Refuse a console change the admin's platform role doesn't include."""
    if request.method not in MUTATING or user.system_role != "super_admin":
        return
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    if not path.startswith("/api/admin/"):
        return
    perm = perm_for(path)
    if perm and perm not in perms_of(db, user):
        raise HTTPException(403, NO_PERM.get(perm, "Your platform role can't do this."))


# ── Audit log ────────────────────────────────────────────────────────────────

def audit(db: Session, actor: User | None, action: str, target: str = "", detail: str = "", reason: str | None = None) -> None:
    """Record one console change. The caller commits."""
    db.add(PlatformAudit(
        actor_id=actor.id if actor else None,
        actor_name=actor.name if actor else "System",
        action=action[:80], target=(target or "")[:255], detail=detail or "", reason=(reason or None),
    ))


def audit_row(a: PlatformAudit) -> dict:
    return {
        "id": a.id, "actor_id": a.actor_id, "actor_name": a.actor_name or "System",
        "action": a.action, "target": a.target or "", "detail": a.detail or "", "reason": a.reason,
        "at": a.created_at.isoformat() if a.created_at else None,
    }
