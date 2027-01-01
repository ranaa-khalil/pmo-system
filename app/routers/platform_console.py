"""Platform admin console: overview, tenants list, plan deactivation, billing,
admin roles, settings, reporting packaging and the audit log.

Super admin console only (system_role "super_admin"). What each admin may
change is checked by app.services.platform.enforce for every /api/admin change.
"""
import json
from collections import Counter
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.artifact_chain import ArtifactChain
from app.models.backlog_item import BacklogItem
from app.models.plan import Plan
from app.models.platform import PlatformAudit
from app.models.project import Project
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services import platform as P

router = APIRouter(prefix="/api/admin", tags=["platform-console"])

UNLIMITED = 999999


def _require_console(user: User) -> None:
    if user.system_role != "super_admin":
        raise HTTPException(403, "Super admin access required.")


def _lim(v):
    return None if v is None or v >= UNLIMITED else v


def _plan_limits(plan: Plan | None) -> dict:
    if not plan:
        return {"users": None, "projects": None}
    return {"users": _lim(plan.max_users), "projects": _lim(plan.max_projects)}


def _monthly_value(plan: Plan | None, billing: dict) -> float:
    if not plan:
        return 0
    if billing.get("billing_cycle") == "Yearly" and plan.price_yearly:
        return plan.price_yearly / 12
    return plan.price_monthly or 0


def _tenant_rows(db: Session) -> list[dict]:
    plans = {p.id: p for p in db.query(Plan).all()}
    members = dict(db.query(TenantMembership.tenant_id, func.count(TenantMembership.id)).group_by(TenantMembership.tenant_id).all())
    projects = dict(db.query(Project.tenant_id, func.count(Project.id)).group_by(Project.tenant_id).all())
    emails: dict[int, list[str]] = {}
    for tid, email in db.query(TenantMembership.tenant_id, User.email).join(User, User.id == TenantMembership.user_id).all():
        emails.setdefault(tid, []).append(email)
    last_active = dict(db.query(BacklogItem.tenant_id, func.max(BacklogItem.updated_at)).group_by(BacklogItem.tenant_id).all())
    rows = []
    for t in db.query(Tenant).order_by(Tenant.created_at.desc()).all():
        plan = plans.get(t.plan_id)
        billing = P.get_billing(db, t.id)
        lim = _plan_limits(plan)
        used = {"users": members.get(t.id, 0), "projects": projects.get(t.id, 0)}
        tight = None
        for k in ("users", "projects"):
            if lim[k]:
                pct = used[k] / lim[k]
                if tight is None or pct > tight["pct"]:
                    tight = {"key": k, "label": "Members" if k == "users" else "Projects", "pct": round(pct, 3)}
        la = last_active.get(t.id) or t.updated_at or t.created_at
        rows.append({
            "id": t.id, "name": t.name, "slug": t.slug, "status": t.status,
            "display_status": P.display_status(t.status, billing),
            "plan_id": t.plan_id, "plan_name": plan.name if plan else (t.plan or "").title() or "No plan",
            "members": used["users"], "projects": used["projects"],
            "limit_users": lim["users"], "limit_projects": lim["projects"], "tightest": tight,
            "billing": billing, "trial_days_left": P.days_until(billing.get("trial_ends_at")),
            "renewal_days": P.days_until(billing.get("renewal_date")),
            "monthly_value": _monthly_value(plan, billing) if t.status == "active" and not billing.get("trial_ends_at") else 0,
            "emails": emails.get(t.id, []),
            "last_active": (la.isoformat() if hasattr(la, "isoformat") else str(la)) if la else None,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        })
    return rows


@router.get("/console/tenants")
def console_tenants(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    return _tenant_rows(db)


@router.get("/console/overview")
def console_overview(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Everything the platform overview shows: counts, revenue, plan split,
    new tenants per month, largest tenants, what needs a look, recent activity."""
    _require_console(current_user)
    rows = _tenant_rows(db)
    settings = P.get_settings(db)
    by = Counter(r["display_status"] for r in rows)
    live = [r for r in rows if r["display_status"] != "Cancelled"]
    mrr = round(sum(r["monthly_value"] for r in rows))

    attention = []
    for r in rows:
        if r["display_status"] == "Cancelled":
            continue
        if r["display_status"] == "Trial" and r["trial_days_left"] is not None:
            d = r["trial_days_left"]
            attention.append({"tenant_id": r["id"], "tenant": r["name"], "plan": r["plan_name"], "kind": "trial", "tone": "blue",
                              "text": "Trial ended" if d < 0 else ("Trial ends today" if d == 0 else f"Trial ends in {d} days"), "sort": 0})
        t = r["tightest"]
        if t and t["pct"] >= 0.8:
            attention.append({"tenant_id": r["id"], "tenant": r["name"], "plan": r["plan_name"], "kind": "limit", "tone": "red" if t["pct"] >= 1 else "orange",
                              "text": f"{t['label']} at {round(t['pct'] * 100)}% of the plan limit", "sort": 1})
        if r["display_status"] == "Suspended":
            attention.append({"tenant_id": r["id"], "tenant": r["name"], "plan": r["plan_name"], "kind": "suspended", "tone": "orange",
                              "text": "Suspended · " + (r["billing"].get("status_reason") or "no reason recorded"), "sort": 2})
        if r["display_status"] == "Active" and r["renewal_days"] is not None and r["renewal_days"] <= 30:
            attention.append({"tenant_id": r["id"], "tenant": r["name"], "plan": r["plan_name"], "kind": "renewal", "tone": "blue",
                              "text": f"Renews in {r['renewal_days']} days · {r['billing'].get('billing_ref') or 'no billing reference'}", "sort": 3})
        if r["display_status"] == "Active" and r["last_active"]:
            idle = (date.today() - date.fromisoformat(r["last_active"][:10])).days
            if idle >= 30:
                attention.append({"tenant_id": r["id"], "tenant": r["name"], "plan": r["plan_name"], "kind": "idle", "tone": "gray",
                                  "text": f"No activity for {idle} days", "sort": 4})
    attention.sort(key=lambda a: a["sort"])

    plans = db.query(Plan).order_by(Plan.sort_order, Plan.id).all()
    dist = []
    for p in plans:
        on = [r for r in live if r["plan_id"] == p.id]
        if on or p.is_active:
            dist.append({"plan_id": p.id, "name": p.name, "tenants": len(on), "mrr": round(sum(r["monthly_value"] for r in on)),
                         "free": not p.price_monthly, "active": bool(p.is_active)})

    today = date.today().replace(day=1)
    months = []
    for i in range(5, -1, -1):
        y, m = today.year, today.month - i
        while m <= 0:
            m += 12
            y -= 1
        key = f"{y}-{m:02d}"
        months.append({"key": key, "label": date(y, m, 1).strftime("%b"), "count": sum(1 for r in rows if (r["created_at"] or "").startswith(key))})

    largest = sorted(live, key=lambda r: r["members"], reverse=True)[:5]
    recent = db.query(PlatformAudit).order_by(PlatformAudit.created_at.desc(), PlatformAudit.id.desc()).limit(6).all()
    return {
        "counts": {"total": len(rows), "active": by.get("Active", 0), "trial": by.get("Trial", 0),
                   "suspended": by.get("Suspended", 0), "cancelled": by.get("Cancelled", 0)},
        "members": sum(r["members"] for r in live),
        "projects": sum(r["projects"] for r in live),
        "mrr": mrr, "currency": settings["currency"],
        "attention": attention, "plans": dist, "months": months,
        "largest": [{"id": r["id"], "name": r["name"], "display_status": r["display_status"], "members": r["members"], "limit_users": r["limit_users"]} for r in largest],
        "recent": [P.audit_row(a) for a in recent],
    }


# ── Billing and trial ────────────────────────────────────────────────────────

class BillingIn(BaseModel):
    billing_cycle: str | None = None
    billing_ref: str | None = Field(None, max_length=200)
    trial_ends_at: str | None = None
    renewal_date: str | None = None
    end_trial: bool = False


@router.put("/tenants/{tenant_id}/billing")
def update_billing(tenant_id: int, body: BillingIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    t = db.query(Tenant).filter(Tenant.id == tenant_id).first()
    if not t:
        raise HTTPException(404, "Tenant not found")
    vals = body.model_dump(exclude_unset=True)
    vals.pop("end_trial", None)
    if body.billing_cycle is not None and body.billing_cycle not in ("Monthly", "Yearly"):
        raise HTTPException(422, "Billing cycle is Monthly or Yearly.")
    for k in ("trial_ends_at", "renewal_date"):
        if vals.get(k):
            try:
                date.fromisoformat(vals[k][:10])
            except ValueError as e:
                raise HTTPException(422, f"{k.replace('_', ' ')} must be a date (YYYY-MM-DD).") from e
    if body.end_trial:
        vals["trial_ends_at"] = None
    billing = P.set_billing(db, t.id, vals)
    P.audit(db, current_user, "Changed billing" if not body.end_trial else "Activated tenant", t.name,
            "Trial ended, tenant active" if body.end_trial else ", ".join(f"{k.replace('_', ' ')}: {v or '—'}" for k, v in vals.items()))
    db.commit()
    return billing


# ── Plans: deactivate with tenant handling ───────────────────────────────────

class DeactivateIn(BaseModel):
    move_to: int | None = None


@router.post("/plans/{plan_id}/deactivate")
def deactivate_plan(plan_id: int, body: DeactivateIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Switch a plan off. Its tenants either keep it (as a legacy plan) or move to another plan."""
    _require_console(current_user)
    plan = db.query(Plan).filter(Plan.id == plan_id).first()
    if not plan:
        raise HTTPException(404, "Plan not found")
    moved = 0
    if body.move_to:
        target = db.query(Plan).filter(Plan.id == body.move_to, Plan.is_active.is_(True)).first()
        if not target or target.id == plan.id:
            raise HTTPException(400, "Choose an active plan to move the tenants to.")
        limits = json.dumps({"users": target.max_users, "projects": target.max_projects, "ai_calls": target.max_ai_calls,
                             "storage_bytes": target.max_storage_bytes, "portals": target.max_portals})
        for t in db.query(Tenant).filter(Tenant.plan_id == plan.id).all():
            t.plan_id = target.id
            t.plan = target.name.lower()
            t.limits = limits
            moved += 1
    plan.is_active = False
    P.audit(db, current_user, "Deactivated plan", plan.name,
            f"{moved} tenant{'' if moved == 1 else 's'} moved to {target.name}" if body.move_to else "Tenants keep it as a legacy plan")
    db.commit()
    return {"ok": True, "moved": moved}


# ── Platform admins and roles ────────────────────────────────────────────────

@router.get("/platform-roles")
def platform_roles(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    return {
        "roles": [{"id": k, "name": k, **v} for k, v in P.PLATFORM_ROLES.items()],
        "perm_labels": P.PERM_LABEL,
        "me": {"id": current_user.id, "role": P.role_of(db, current_user), "perms": P.perms_of(db, current_user)},
    }


class RoleIn(BaseModel):
    role: str


@router.put("/platform-admins/{user_id}/role")
def set_admin_role(user_id: int, body: RoleIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    if body.role not in P.PLATFORM_ROLES:
        raise HTTPException(422, "Unknown role.")
    u = db.query(User).filter(User.id == user_id, User.system_role == "super_admin").first()
    if not u:
        raise HTTPException(404, "Admin not found")
    if u.id == current_user.id:
        raise HTTPException(400, "You can't change your own role.")
    if P.role_of(db, u) == P.ROLE_SUPER and body.role != P.ROLE_SUPER:
        supers = [a for a in db.query(User).filter(User.system_role == "super_admin", User.is_active.is_(True)).all()
                  if a.id != u.id and P.role_of(db, a) == P.ROLE_SUPER]
        if not supers:
            raise HTTPException(400, "Keep at least one active Super admin.")
    old = P.role_of(db, u)
    P.kv_set(db, f"admin_role:{u.id}", body.role)
    P.audit(db, current_user, "Changed admin role", u.name, f"{old} → {body.role}")
    db.commit()
    return {"ok": True, "role": body.role}


# ── Platform settings ────────────────────────────────────────────────────────

class SettingsIn(BaseModel):
    default_plan_id: int | None = None
    trial_days: int | None = Field(None, ge=1, le=90)
    currency: str | None = None
    email_from_name: str | None = Field(None, max_length=120)
    announcement: dict | None = None
    support_minutes: int | None = None


@router.get("/settings")
def get_platform_settings(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    from app.config import settings as app_settings
    s = P.get_settings(db)
    sender = "Brevo" if app_settings.brevo_api_key else "Resend" if app_settings.resend_api_key else "SMTP" if app_settings.smtp_host else "Not set up"
    return {**s, "email_from": app_settings.email_from, "email_service": sender,
            "system": {"version": "1.2.0", "environment": app_settings.env, "tenants": db.query(Tenant).count()}}


@router.put("/settings")
def put_platform_settings(body: SettingsIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    cur = P.get_settings(db)
    vals = body.model_dump(exclude_unset=True)
    if "currency" in vals and vals["currency"] not in ("SAR", "AED", "USD", "EUR"):
        raise HTTPException(422, "Currency must be SAR, AED, USD or EUR.")
    if "support_minutes" in vals and vals["support_minutes"] not in (15, 30, 60, 120):
        raise HTTPException(422, "Support sessions last 15, 30, 60 or 120 minutes.")
    if vals.get("default_plan_id") and not db.query(Plan).filter(Plan.id == vals["default_plan_id"]).first():
        raise HTTPException(422, "Default plan not found.")
    if "announcement" in vals:
        a = vals["announcement"] or {}
        vals["announcement"] = {"on": bool(a.get("on")), "text": str(a.get("text") or "")[:300],
                                "tone": a.get("tone") if a.get("tone") in ("blue", "orange", "red") else "blue"}
    changed = [k.replace("_", " ") for k, v in vals.items() if cur.get(k) != v]
    cur.update(vals)
    P.kv_set(db, "platform_settings", cur)
    P.audit(db, current_user, "Changed settings", "Platform settings", ", ".join(changed) or "No changes")
    db.commit()
    return cur


# ── Reporting: system reports and plan packaging ─────────────────────────────

@router.get("/reporting")
def reporting(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    from app.routers.reports_catalog import REPORTS
    packaging = P.kv_get(db, "report_packaging", {}) or {}
    plans = db.query(Plan).order_by(Plan.sort_order, Plan.id).all()
    since = datetime.now(UTC) - timedelta(days=30)
    sent = db.query(ArtifactChain).filter(ArtifactChain.entity_type == "report", ArtifactChain.action == "sent").all()
    by_report: Counter = Counter()
    by_tenant: Counter = Counter()
    recent = 0
    for a in sent:
        payload = a.payload if isinstance(a.payload, dict) else {}
        audience = ((payload.get("draft") or {}).get("audience")) or "status"
        by_report[audience] += 1
        by_tenant[a.tenant_id] += 1
        created = a.created_at
        if created and (created.tzinfo is None and created >= since.replace(tzinfo=None) or created.tzinfo and created >= since):
            recent += 1
    names = {t.id: t.name for t in db.query(Tenant).all()}
    return {
        "reports": [{"id": k, "label": v["label"], "description": v["description"], "default_roles": v["default_roles"],
                     "sent": by_report.get(k, 0),
                     "plans": [p.name for p in plans if k in packaging.get(str(p.id), list(REPORTS))]} for k, v in REPORTS.items()],
        "plans": [{"id": p.id, "name": p.name, "active": bool(p.is_active), "reports": packaging.get(str(p.id), list(REPORTS))} for p in plans],
        "usage": {"sent_total": len(sent), "sent_30d": recent,
                  "by_tenant": [{"tenant": names.get(tid, "Unknown"), "sent": n} for tid, n in by_tenant.most_common(8)]},
    }


class PackagingIn(BaseModel):
    plan_id: int
    reports: list[str]


@router.put("/reporting/packaging")
def set_packaging(body: PackagingIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    from app.routers.reports_catalog import REPORTS
    plan = db.query(Plan).filter(Plan.id == body.plan_id).first()
    if not plan:
        raise HTTPException(404, "Plan not found")
    unknown = set(body.reports) - set(REPORTS)
    if unknown:
        raise HTTPException(422, f"Unknown report: {', '.join(sorted(unknown))}")
    packaging = P.kv_get(db, "report_packaging", {}) or {}
    packaging[str(plan.id)] = [r for r in REPORTS if r in body.reports]
    P.kv_set(db, "report_packaging", packaging)
    P.audit(db, current_user, "Changed report packaging", plan.name, ", ".join(REPORTS[r]["label"] for r in packaging[str(plan.id)]) or "No reports")
    db.commit()
    return {"ok": True, "reports": packaging[str(plan.id)]}


# ── Audit log ────────────────────────────────────────────────────────────────

@router.get("/audit")
def audit_log(q: str = "", action: str = "", limit: int = 200, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_console(current_user)
    query = db.query(PlatformAudit)
    if action:
        query = query.filter(PlatformAudit.action == action)
    if q:
        like = f"%{q}%"
        query = query.filter((PlatformAudit.target.ilike(like)) | (PlatformAudit.detail.ilike(like)) | (PlatformAudit.actor_name.ilike(like)))
    rows = query.order_by(PlatformAudit.created_at.desc(), PlatformAudit.id.desc()).limit(max(1, min(limit, 500))).all()
    actions = [a for (a,) in db.query(PlatformAudit.action).distinct().order_by(PlatformAudit.action).all()]
    return {"items": [P.audit_row(a) for a in rows], "actions": actions}


# ── Announcement for every signed-in workspace ───────────────────────────────

announce_router = APIRouter(prefix="/api/platform", tags=["platform"])


@announce_router.get("/announcement")
def announcement(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    a = P.get_settings(db)["announcement"]
    return a if a.get("on") and a.get("text") else {"on": False}
