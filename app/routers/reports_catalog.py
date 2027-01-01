"""Reports — a simple catalog of reports, each given to the roles that should get it.

The reports are the ones the system already generates:
  status         — the deterministic status snapshot
  exec_weekly, pm_weekly, approver_gate, client, team_daily — the audience
                   reports from services/brief.py (LLM narrative with a
                   deterministic fallback)

A Company Admin decides which roles get each report and can turn a report off
(Reports › Settings). Company Admins always get every report that is on.
The project-level draft and send endpoints enforce the same access.

  GET /api/reports/catalog          — the reports this person can get
  GET /api/reports/settings         — access by role (Company Admin)
  PUT /api/reports/settings         — change it (Company Admin)
  GET /api/reports/sent             — recently sent reports on projects they can see
"""
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.artifact_chain import ArtifactChain
from app.models.project import Project
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.scope import tenant_scoped
from app.services.settings_service import get_setting, set_setting
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api/reports", tags=["reports"])

SETTING_KEY = "report_access"
ROLES = ["account_manager", "project_manager", "team_member"]  # Company Admins always have access

REPORTS = {
    "status": {
        "label": "Project status snapshot",
        "description": "Progress, releases, open risks and milestones. Counts only, no AI.",
        "default_roles": ["account_manager", "project_manager", "team_member"],
    },
    "exec_weekly": {
        "label": "Executive weekly verdict",
        "description": "One page for leadership: the verdict, what changed, risks and decisions needed.",
        "default_roles": ["account_manager"],
    },
    "pm_weekly": {
        "label": "PM operational weekly",
        "description": "Gates waiting, ageing items, overdue tasks and what needs escalating.",
        "default_roles": ["account_manager", "project_manager"],
    },
    "approver_gate": {
        "label": "Approver gate digest",
        "description": "What's waiting on approvers, with the evidence.",
        "default_roles": ["account_manager", "project_manager", "team_member"],
    },
    "client": {
        "label": "Client status update",
        "description": "Plain-language progress and next steps. Sent copies appear in the client portal.",
        "default_roles": ["account_manager", "project_manager"],
    },
    "team_daily": {
        "label": "Team daily tasks",
        "description": "Today's work, what was sent back, and blockers.",
        "default_roles": ["account_manager", "project_manager", "team_member"],
    },
}


def _role(db: Session, user: User, tenant: Tenant) -> str:
    from app.routers.users_admin import main_role
    m = db.query(TenantMembership).filter(TenantMembership.user_id == user.id, TenantMembership.tenant_id == tenant.id).first()
    if user.system_role == "super_admin" and not m:
        return "company_admin"
    return main_role(user, m)


def load_settings(db: Session, tenant_id: int) -> dict:
    """{report_id: {"enabled": bool, "roles": [..]}} with defaults filled in."""
    raw = get_setting(db, tenant_id, SETTING_KEY)
    try:
        saved = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        saved = {}
    out = {}
    for rid, spec in REPORTS.items():
        s = saved.get(rid) or {}
        roles = [r for r in s.get("roles", spec["default_roles"]) if r in ROLES]
        out[rid] = {"enabled": bool(s.get("enabled", True)), "roles": roles}
    return out


def plan_includes(db: Session, tenant: Tenant, report_id: str) -> bool:
    """Report packaging set by the Super admin: which reports each plan includes (all, by default)."""
    from app.services.platform import kv_get
    packaging = kv_get(db, "report_packaging", {}) or {}
    included = packaging.get(str(tenant.plan_id)) if tenant.plan_id else None
    return included is None or report_id in included


def can_get_report(db: Session, user: User, tenant: Tenant, report_id: str) -> bool:
    settings = load_settings(db, tenant.id)
    s = settings.get(report_id)
    if not s or not s["enabled"] or not plan_includes(db, tenant, report_id):
        return False
    from app.services.custom_roles import area_level
    if area_level(db, user, tenant.id, "reports") == "none":
        return False
    role = _role(db, user, tenant)
    return role == "company_admin" or role in s["roles"]


def require_report(db: Session, user: User, tenant: Tenant, report_id: str) -> None:
    if not can_get_report(db, user, tenant, report_id):
        raise HTTPException(403, "Your role doesn't get this report. A Company Admin can change that in Reports › Settings.")


@router.get("/catalog")
def report_catalog(db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                   current_tenant: Tenant = Depends(get_current_tenant)):
    from app.services.custom_roles import area_allowed, area_level
    role = _role(db, current_user, current_tenant)
    settings = load_settings(db, current_tenant.id)
    reports = []
    can_report = area_level(db, current_user, current_tenant.id, "reports") != "none"
    for rid, spec in REPORTS.items():
        if not can_report:
            break
        s = settings[rid]
        if not s["enabled"] or not plan_includes(db, current_tenant, rid):
            continue
        if role != "company_admin" and role not in s["roles"]:
            continue
        reports.append({"id": rid, "label": spec["label"], "description": spec["description"]})
    can_configure = role == "company_admin" and area_allowed(db, current_user, current_tenant.id, "settings")
    return {"reports": reports, "can_configure": can_configure}


@router.get("/settings")
def report_settings(db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                    current_tenant: Tenant = Depends(get_current_tenant)):
    if _role(db, current_user, current_tenant) != "company_admin":
        raise HTTPException(403, "Only a Company Admin can change report access.")
    settings = load_settings(db, current_tenant.id)
    return {
        "roles": [{"id": "company_admin", "label": "Company Admin", "always": True}]
        + [{"id": r, "label": r.replace("_", " ").title()} for r in ROLES],
        "reports": [
            {"id": rid, "label": spec["label"], "description": spec["description"], **settings[rid]}
            for rid, spec in REPORTS.items()
        ],
    }


class ReportAccess(BaseModel):
    enabled: bool = True
    roles: list[str] = []


class ReportSettingsBody(BaseModel):
    reports: dict[str, ReportAccess]


@router.put("/settings")
def update_report_settings(body: ReportSettingsBody, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                           current_tenant: Tenant = Depends(get_current_tenant)):
    if _role(db, current_user, current_tenant) != "company_admin":
        raise HTTPException(403, "Only a Company Admin can change report access.")
    current = load_settings(db, current_tenant.id)
    for rid, acc in body.reports.items():
        if rid not in REPORTS:
            raise HTTPException(422, f"Unknown report: {rid}")
        bad = [r for r in acc.roles if r not in ROLES]
        if bad:
            raise HTTPException(422, f"Unknown role: {bad[0]}")
        current[rid] = {"enabled": acc.enabled, "roles": sorted(set(acc.roles), key=ROLES.index)}
    set_setting(db, current_tenant.id, SETTING_KEY, json.dumps(current))
    db.commit()
    return report_settings(db, current_user, current_tenant)


@router.get("/sent")
def sent_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                 current_tenant: Tenant = Depends(get_current_tenant)):
    """Reports sent on projects this person can open, newest first."""
    from app.permissions import can_manage_project, is_tenant_admin
    projects = {p.id: p for p in tenant_scoped(db, Project, current_tenant.id).all()}
    if not is_tenant_admin(current_user, db):
        projects = {pid: p for pid, p in projects.items() if can_manage_project(current_user, p, db)}
    entries = (
        tenant_scoped(db, ArtifactChain, current_tenant.id)
        .filter(ArtifactChain.entity_type == "report", ArtifactChain.entity_id.in_(list(projects) or [0]))
        .order_by(ArtifactChain.id.desc())
        .limit(50)
        .all()
    )
    out = []
    for e in entries:
        payload = e.payload or {}
        draft = payload.get("draft") or {}
        rid = draft.get("audience") or "status"
        out.append({
            "id": e.id,
            "project_id": e.entity_id,
            "project_name": projects[e.entity_id].name if e.entity_id in projects else "",
            "report_id": rid,
            "report_label": REPORTS.get(rid, {}).get("label", "Report"),
            "sent_by": e.actor_name,
            "sent_at": str(e.created_at),
            "markdown": draft.get("markdown"),
            "snapshot": payload.get("report"),
        })
    return out
