"""Custom roles: the permission areas and the one place they are enforced.

A custom role = a base role (one of the four main roles) + areas switched off.
The base role keeps deciding what someone can see and do everywhere; a custom
role can only take actions away. Enforcement runs inside get_current_user for
every signed-in request that changes something (POST/PUT/PATCH/DELETE): the
route is mapped to an area and refused with 403 when that area is off.

Reading is never blocked here — what someone sees still follows their base role.
"""
import json
import re

from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from app.models.custom_role import CustomRole
from app.models.tenant import TenantMembership
from app.models.user import User

AREAS = {
    "clients": ("Clients", "Add, edit and delete clients and assign account managers."),
    "projects": ("Run projects", "Create and edit projects, releases, risks, KPIs, roadmaps, stakeholders and project roles."),
    "work": ("Work items", "Create and change backlog items, tasks, comments, decisions and time entries."),
    "approvals": ("Approve gates", "Approve, reject or skip gate steps."),
    "reports": ("Reports", "Get and send reports."),
    "client_portal": ("Client portal", "Manage client portal accounts, reply to clients and answer demo requests."),
    "users": ("Users", "Add users, change roles and set passwords."),
    "settings": ("Workspace settings", "Branding, integrations, lifecycle, project roles, API keys and automation."),
}

MUTATING = {"POST", "PUT", "PATCH", "DELETE"}

# Always allowed: your own session, preferences and notifications, the
# assistant chat itself (its proposals are checked when confirmed), and routes
# that use their own non-user auth.
ALWAYS = [
    r"^/api/auth/", r"^/api/me(/|$)", r"^/api/notifications", r"^/api/preferences",
    r"^/api/ai/copilot/chat", r"^/api/ai/today-brief", r"^/api/portal/", r"^/api/guest/",
    r"^/api/share/", r"^/api/admin/",  # admin routes are Super admin only already
    r"^/api/v2/",  # the design frontend's API checks roles itself (app_perms)
]

# First match wins. Paths are route templates, e.g. /api/projects/{project_id}/backlog.
RULES: list[tuple[str, str]] = [
    (r"^/api/tenant/(user-accounts|users|members|invite|invitations|accept-invite)", "users"),
    (r"^/api/users(/|$)", "users"),
    (r"^/api/clients/\{client_id\}/(portal|users)", "client_portal"),
    (r"^/api/items/\{item_id\}/client-messages", "client_portal"),
    (r"^/api/demos/", "client_portal"),
    (r"^/api/clients(/|$)", "clients"),
    (r"^/api/approvals/", "approvals"),
    (r"^/api/guest-links", "approvals"),
    (r"^/api/projects/\{project_id\}/reports", "reports"),
    (r"^/api/reports/settings", "settings"),
    (r"^/api/(tenant|integrations|automation|api-keys|item-types|lifecycle|roles|tags|officer|mcp)(/|$)", "settings"),
    (r"^/api/ai/(config|automation)", "settings"),
    (r"^/api/projects/\{project_id\}/(github|github-config)", "settings"),
    (r"^/api/projects/\{project_id\}/(backlog|time-entries|timesheets|views|decisions|engagements)", "work"),
    (r"^/api/projects(/|$)", "projects"),
    (r"^/api/(releases|milestones|kpis|roadmaps|risks|stakeholders|assignments|infra|forms|share-links)(/|$)", "projects"),
]
DEFAULT_AREA = "work"  # anything else that changes data (items, tasks, comments, AI intake…)


def area_for(path: str) -> str | None:
    if any(re.search(p, path) for p in ALWAYS):
        return None
    for pattern, area in RULES:
        if re.search(pattern, path):
            return area
    return DEFAULT_AREA


LEVELS = ("none", "view", "edit")


def _level(v) -> str:
    """A stored area value as a level: True/'edit' → edit, False/'view' → view, 'none' → none."""
    if v in LEVELS:
        return v
    return "edit" if v in (True, None) else "view"


def parse_levels(raw: str | None) -> dict[str, str]:
    """Each area's level: none (no access), view (see, no changes) or edit (see and change)."""
    try:
        data = json.loads(raw or "{}")
    except ValueError:
        data = {}
    return {a: _level(data.get(a, True)) for a in AREAS}


def parse_areas(raw: str | None) -> dict[str, bool]:
    """Whether each area allows changes (edit level)."""
    return {a: lvl == "edit" for a, lvl in parse_levels(raw).items()}


def levels_from_body(areas: dict) -> dict[str, str]:
    """Accept booleans (old form) or levels from the role drawer.

    Approval gates are never limited by a custom role: who approves follows
    the gate roles on each project, so the approvals area is always edit.
    """
    out = {a: _level(areas.get(a, True)) for a in AREAS}
    out["approvals"] = "edit"
    return out


def custom_role_for(db: Session, user: User, tenant_id: int | None) -> CustomRole | None:
    if not tenant_id or user.system_role == "super_admin":
        return None
    m = db.query(TenantMembership).filter(
        TenantMembership.user_id == user.id, TenantMembership.tenant_id == tenant_id
    ).first()
    if not m or not m.custom_role_id:
        return None
    role = db.query(CustomRole).filter(CustomRole.id == m.custom_role_id).first()
    return role if role and role.is_active else None


def area_allowed(db: Session, user: User, tenant_id: int | None, area: str) -> bool:
    role = custom_role_for(db, user, tenant_id)
    return True if role is None else parse_areas(role.areas).get(area, True)


def mapped_area(path: str) -> str | None:
    """The area a route belongs to by an explicit rule (no default)."""
    if any(re.search(p, path) for p in ALWAYS):
        return None
    for pattern, area in RULES:
        if re.search(pattern, path):
            return area
    return None


def area_level(db: Session, user: User, tenant_id: int | None, area: str) -> str:
    role = custom_role_for(db, user, tenant_id)
    return "edit" if role is None else parse_levels(role.areas).get(area, "edit")


def enforce(request: Request, user: User, db: Session) -> None:
    """Refuse what the user's custom role doesn't include.

    Edit: everything. View: reading only. None: no reading either, for the
    routes that clearly belong to that area (reads elsewhere are untouched).
    """
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    mutating = request.method in MUTATING
    area = area_for(path) if mutating else mapped_area(path)
    if area is None:
        return
    role = custom_role_for(db, user, user.active_tenant_id)
    if role is None:
        return
    if area == "approvals":
        return  # approval gates follow the gate roles, never a custom role
    level = parse_levels(role.areas).get(area, "edit")
    label = AREAS[area][0]
    if mutating and level != "edit":
        raise HTTPException(403, f"Your role ({role.name}) doesn't include {label.lower()}.")
    if not mutating and level == "none":
        raise HTTPException(403, f"Your role ({role.name}) has no access to {label.lower()}.")
