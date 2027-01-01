"""Users — one place to add people and give them access.

A Company Admin (tenant owner or admin) adds a user in two steps:

1. Details: name, email, password and their main role.
2. Access: the projects they can open, each with a role on that project.
   Each project starts with a role that follows the user's main role and can
   be changed per project.

Main roles map onto the existing model, so every permission check keeps working:

    Company Admin    → tenant membership "admin" (an existing "owner" also shows as Company Admin)
    Account Manager  → system_role "account_manager" + the clients they look after
    Project Manager  → system_role "project_manager"
    Team Member      → system_role "member"

A project role is either "Project Manager" (sets the project's manager) or one
of the tenant's RACI roles (a role assignment). Passwords travel in the JSON
body, never in the URL.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.client import Client
from app.models.custom_role import CustomRole
from app.models.project import Project
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.tenant import MEMBER_ROLE_ADMIN, MEMBER_ROLE_MEMBER, MEMBER_ROLE_OWNER, Tenant, TenantMembership
from app.models.user import User
from app.services.auth import hash_password
from app.services.custom_roles import AREAS, parse_areas
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api/tenant", tags=["users"])

MAIN_ROLES = ("company_admin", "account_manager", "project_manager", "team_member")
ROLE_LABEL = {
    "company_admin": "Company Admin",
    "account_manager": "Account Manager",
    "project_manager": "Project Manager",
    "team_member": "Team Member",
}
PROJECT_MANAGER = "Project Manager"
# The project role a new project starts with, by main role.
DEFAULT_PROJECT_ROLE = {
    "company_admin": PROJECT_MANAGER,
    "account_manager": PROJECT_MANAGER,
    "project_manager": PROJECT_MANAGER,
    "team_member": "Engineering Team",
}


class ProjectAccess(BaseModel):
    project_id: int
    project_role: str = Field(..., min_length=1, max_length=100)


class UserAccountCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=72)
    role: str = "team_member"
    custom_role_id: int | None = None
    access: list[ProjectAccess] = []
    client_ids: list[int] = []


class UserAccountUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    email: EmailStr | None = None
    role: str | None = None
    custom_role_id: int | None = None  # send null with a main role to clear it
    access: list[ProjectAccess] | None = None
    client_ids: list[int] | None = None


class PasswordReset(BaseModel):
    password: str = Field(..., min_length=8, max_length=72)


def _membership(db: Session, user_id: int, tenant_id: int) -> TenantMembership | None:
    return db.query(TenantMembership).filter(
        TenantMembership.user_id == user_id, TenantMembership.tenant_id == tenant_id
    ).first()


def _require_company_admin(db: Session, user: User, tenant: Tenant) -> None:
    if user.system_role == "super_admin":
        return
    m = _membership(db, user.id, tenant.id)
    if not m or m.role not in (MEMBER_ROLE_OWNER, MEMBER_ROLE_ADMIN):
        raise HTTPException(403, "Only a Company Admin can manage users.")


def _require_may_change_email(db: Session, actor: User, target: User, m: TenantMembership) -> None:
    """An email is the sign-in and where reset links go, so changing it hands over the account."""
    if actor.id == target.id or actor.system_role == "super_admin":
        return
    if m.role == MEMBER_ROLE_OWNER:
        raise HTTPException(403, "Only the owner can change the owner's email.")
    if target.system_role == "super_admin":
        raise HTTPException(403, "Only a platform admin can change a platform admin's email.")
    elsewhere = db.query(TenantMembership).filter(
        TenantMembership.user_id == target.id, TenantMembership.tenant_id != m.tenant_id
    ).first()
    if elsewhere:
        raise HTTPException(403, "This person also belongs to another workspace, so only a platform admin can change their email.")


def main_role(user: User, membership: TenantMembership | None) -> str:
    """The one role shown for a person in this tenant."""
    if membership and membership.role in (MEMBER_ROLE_OWNER, MEMBER_ROLE_ADMIN):
        return "company_admin"
    if user.system_role == "account_manager":
        return "account_manager"
    if user.system_role == "project_manager":
        return "project_manager"
    return "team_member"


def _access_of(db: Session, tenant_id: int, user_id: int) -> list[dict]:
    rows: dict[int, dict] = {}
    for p in tenant_scoped(db, Project, tenant_id).filter(Project.project_manager_id == user_id).all():
        rows[p.id] = {"project_id": p.id, "project_name": p.name, "project_role": PROJECT_MANAGER}
    q = (
        tenant_scoped(db, RoleAssignment, tenant_id)
        .filter(RoleAssignment.user_id == user_id)
        .join(Role, Role.id == RoleAssignment.role_id)
        .join(Project, Project.id == RoleAssignment.project_id)
        .with_entities(Project.id, Project.name, Role.name)
        # A person can hold several roles on a project; show the same one every time.
        .order_by(RoleAssignment.id)
    )
    for pid, pname, rname in q.all():
        rows.setdefault(pid, {"project_id": pid, "project_name": pname, "project_role": rname})
    return sorted(rows.values(), key=lambda r: r["project_name"].lower())


def _serialize(db: Session, tenant_id: int, user: User, m: TenantMembership | None) -> dict:
    role = main_role(user, m)
    clients = tenant_scoped(db, Client, tenant_id).filter(Client.account_manager_id == user.id).all()
    custom = db.query(CustomRole).filter(CustomRole.id == m.custom_role_id).first() if m and m.custom_role_id else None
    return {
        "user_id": user.id,
        "name": user.name,
        "email": user.email,
        "role": role,
        "role_label": custom.name if custom else ROLE_LABEL[role],
        "custom_role_id": custom.id if custom else None,
        "base_role_label": ROLE_LABEL[role],
        "is_owner": bool(m and m.role == MEMBER_ROLE_OWNER),
        "is_active": user.is_active,
        "access": _access_of(db, tenant_id, user.id),
        "client_ids": [c.id for c in clients],
    }


def _apply_role(db: Session, tenant: Tenant, user: User, m: TenantMembership, role: str) -> None:
    if role not in MAIN_ROLES:
        raise HTTPException(422, f"Role must be one of: {', '.join(ROLE_LABEL.values())}.")
    if role == "company_admin":
        if m.role != MEMBER_ROLE_OWNER:
            m.role = MEMBER_ROLE_ADMIN
        user.system_role = "member" if user.system_role != "super_admin" else user.system_role
        return
    if m.role == MEMBER_ROLE_OWNER:
        raise HTTPException(400, "The workspace owner stays a Company Admin.")
    m.role = MEMBER_ROLE_MEMBER
    if user.system_role != "super_admin":
        user.system_role = {"account_manager": "account_manager", "project_manager": "project_manager"}.get(role, "member")


def _resolve_custom_role(db: Session, custom_role_id: int | None, m: TenantMembership) -> CustomRole | None:
    """The custom role to give, checked. None clears it."""
    if not custom_role_id:
        return None
    cr = db.query(CustomRole).filter(CustomRole.id == custom_role_id, CustomRole.is_active.is_(True)).first()
    if not cr:
        raise HTTPException(404, "That role isn't available.")
    if m.role == MEMBER_ROLE_OWNER:
        raise HTTPException(400, "The workspace owner keeps the full Company Admin role.")
    return cr


def _apply_access(db: Session, tenant: Tenant, user: User, access: list[ProjectAccess]) -> None:
    """Make the user's project access match this list.

    The list carries one role per project (the one _access_of shows), but a
    person can hold more. So only what was changed is touched: a project left
    out loses every role, a project whose role is unchanged keeps all of them,
    and a changed role replaces just the one that was shown.
    """
    tid = tenant.id
    wanted: dict[int, str] = {}
    for a in access:
        if a.project_id in wanted:
            raise HTTPException(422, "Each project can be listed once.")
        wanted[a.project_id] = a.project_role.strip()
    projects = {p.id: p for p in tenant_scoped(db, Project, tid).filter(Project.id.in_(list(wanted) or [0])).all()}
    missing = set(wanted) - set(projects)
    if missing:
        raise HTTPException(404, "Project not found.")
    roles = {r.name: r for r in tenant_scoped(db, Role, tid).all()}
    for pr in wanted.values():
        if pr != PROJECT_MANAGER and pr not in roles:
            raise HTTPException(422, f"Unknown project role: {pr}.")

    shown = {a["project_id"]: a["project_role"] for a in _access_of(db, tid, user.id)}
    existing = tenant_scoped(db, RoleAssignment, tid).filter(RoleAssignment.user_id == user.id).all()

    # Projects taken off the list: no longer their manager, no roles left.
    for p in tenant_scoped(db, Project, tid).filter(Project.project_manager_id == user.id).all():
        if p.id not in wanted:
            p.project_manager_id = None
    for ra in existing:
        if ra.project_id not in wanted:
            db.delete(ra)

    for pid, new in wanted.items():
        old = shown.get(pid)
        if new == old:
            continue
        if old == PROJECT_MANAGER:
            projects[pid].project_manager_id = None
        elif old in roles:
            for ra in existing:
                if ra.project_id == pid and ra.role_id == roles[old].id:
                    db.delete(ra)
        if new == PROJECT_MANAGER:
            projects[pid].project_manager_id = user.id
        elif not any(ra.project_id == pid and ra.role_id == roles[new].id for ra in existing):
            db.add(RoleAssignment(user_id=user.id, role_id=roles[new].id, project_id=pid, tenant_id=tid))


def _apply_clients(db: Session, tenant: Tenant, user: User, client_ids: list[int] | None, role: str,
                   previous_role: str | None = None) -> None:
    """Which clients this person is the account manager of.

    The list is only edited for Account Managers. Moving someone from Account
    Manager to Project Manager or Team Member takes their clients away. In every
    other case their clients are left alone: a Company Admin (such as the owner)
    can be a client's account manager, and saving their record must not undo that.
    """
    tid = tenant.id
    if role == "account_manager":
        if client_ids is None:
            return
        ids = set(client_ids)
    elif previous_role == "account_manager" and role != "company_admin":
        ids = set()
    else:
        return
    found = {c.id for c in tenant_scoped(db, Client, tid).filter(Client.id.in_(list(ids) or [0])).all()}
    if ids - found:
        raise HTTPException(404, "Client not found.")
    for c in tenant_scoped(db, Client, tid).filter(Client.account_manager_id == user.id).all():
        if c.id not in ids:
            c.account_manager_id = None
    for c in tenant_scoped(db, Client, tid).filter(Client.id.in_(list(ids) or [0])).all():
        c.account_manager_id = user.id


@router.get("/user-accounts")
def list_user_accounts(
    db: Session = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
    current_user: User = Depends(get_current_user),
):
    """Everyone in this workspace with their role and project access (Company Admin only)."""
    _require_company_admin(db, current_user, current_tenant)
    out = []
    for m in db.query(TenantMembership).filter(TenantMembership.tenant_id == current_tenant.id).all():
        u = db.query(User).filter(User.id == m.user_id).first()
        if u:
            out.append(_serialize(db, current_tenant.id, u, m))
    out.sort(key=lambda r: r["name"].lower())
    return out


@router.get("/user-accounts/options")
def user_account_options(
    db: Session = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
    current_user: User = Depends(get_current_user),
):
    """What the Add user form offers: main roles, project roles, projects and clients."""
    _require_company_admin(db, current_user, current_tenant)
    tid = current_tenant.id
    return {
        "roles": [{"id": k, "label": v} for k, v in ROLE_LABEL.items()],
        "custom_roles": [
            {"id": r.id, "name": r.name, "description": r.description or "", "base_role": r.base_role,
             "base_role_label": ROLE_LABEL.get(r.base_role, r.base_role), "areas": parse_areas(r.areas)}
            for r in db.query(CustomRole).filter(CustomRole.is_active.is_(True)).order_by(CustomRole.name).all()
        ],
        "areas": [{"id": k, "label": v[0]} for k, v in AREAS.items()],
        "default_project_role": DEFAULT_PROJECT_ROLE,
        "project_roles": [PROJECT_MANAGER] + [r.name for r in tenant_scoped(db, Role, tid).order_by(Role.id).all()],
        "projects": [
            {"id": p.id, "name": p.name, "client_id": p.client_id, "project_manager_id": p.project_manager_id}
            for p in tenant_scoped(db, Project, tid).order_by(Project.name).all()
        ],
        "clients": [{"id": c.id, "name": c.name} for c in tenant_scoped(db, Client, tid).order_by(Client.name).all()],
    }


@router.post("/user-accounts", status_code=201)
def create_user_account(
    body: UserAccountCreate,
    db: Session = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
    current_user: User = Depends(get_current_user),
):
    """Add a user with a password, a role and project access. No invitation email."""
    from app.services.usage_service import METRIC_USERS, check_quota

    _require_company_admin(db, current_user, current_tenant)
    if body.role not in MAIN_ROLES and not body.custom_role_id:
        raise HTTPException(422, f"Role must be one of: {', '.join(ROLE_LABEL.values())}.")
    email = body.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if user and _membership(db, user.id, current_tenant.id):
        raise HTTPException(400, "Someone in this workspace already uses this email.")
    if user:
        raise HTTPException(400, "This email belongs to an account in another workspace.")
    check_quota(db, current_tenant, METRIC_USERS)
    try:
        return _create(db, current_tenant, body, email)
    except HTTPException:
        db.rollback()  # nothing half-made is left behind
        raise


def _create(db: Session, current_tenant: Tenant, body: UserAccountCreate, email: str) -> dict:
    user = User(
        email=email, name=body.name.strip(), hashed_password=hash_password(body.password),
        system_role="member", is_active=True, active_tenant_id=current_tenant.id,
    )
    db.add(user)
    db.flush()
    m = TenantMembership(user_id=user.id, tenant_id=current_tenant.id, role=MEMBER_ROLE_MEMBER)
    db.add(m)
    db.flush()
    cr = _resolve_custom_role(db, body.custom_role_id, m)
    role = cr.base_role if cr else body.role
    _apply_role(db, current_tenant, user, m, role)
    m.custom_role_id = cr.id if cr else None
    _apply_access(db, current_tenant, user, body.access)
    _apply_clients(db, current_tenant, user, body.client_ids, role)
    db.commit()
    return _serialize(db, current_tenant.id, user, m)


@router.put("/user-accounts/{user_id}")
def update_user_account(
    user_id: int,
    body: UserAccountUpdate,
    db: Session = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
    current_user: User = Depends(get_current_user),
):
    """Change someone's details, role or access."""
    _require_company_admin(db, current_user, current_tenant)
    m = _membership(db, user_id, current_tenant.id)
    user = db.query(User).filter(User.id == user_id).first()
    if not m or not user:
        raise HTTPException(404, "User not found in this workspace.")
    role_change = "custom_role_id" in body.model_fields_set or (body.role is not None and body.role != main_role(user, m))
    if user_id == current_user.id and role_change and (body.custom_role_id or 0) != (m.custom_role_id or 0):
        raise HTTPException(400, "You can't change your own role.")
    if user_id == current_user.id and body.role is not None and body.role != main_role(user, m):
        raise HTTPException(400, "You can't change your own role.")
    # The form always sends the email, so only a different one counts as a change.
    email = body.email.lower().strip() if body.email is not None else None
    if email == user.email.lower():
        email = None
    if email:
        _require_may_change_email(db, current_user, user, m)
    if body.name is not None:
        user.name = body.name.strip()
    if email:
        clash = db.query(User).filter(User.email == email, User.id != user.id).first()
        if clash:
            raise HTTPException(400, "Someone already uses this email.")
        user.email = email
    try:
        return _update(db, current_tenant, user, m, body)
    except HTTPException:
        db.rollback()
        raise


def _update(db: Session, current_tenant: Tenant, user: User, m: TenantMembership, body: UserAccountUpdate) -> dict:
    previous_role = main_role(user, m)
    role = body.role or previous_role
    if "custom_role_id" in body.model_fields_set:
        cr = _resolve_custom_role(db, body.custom_role_id, m)
        if cr:
            role = cr.base_role
            _apply_role(db, current_tenant, user, m, role)
        elif body.role is not None:
            _apply_role(db, current_tenant, user, m, body.role)
        m.custom_role_id = cr.id if cr else None
    elif body.role is not None:
        _apply_role(db, current_tenant, user, m, body.role)
        m.custom_role_id = None
    if body.access is not None:
        _apply_access(db, current_tenant, user, body.access)
    _apply_clients(db, current_tenant, user, body.client_ids, role, previous_role)
    db.commit()
    return _serialize(db, current_tenant.id, user, m)


@router.put("/user-accounts/{user_id}/password")
def set_user_password(
    user_id: int,
    body: PasswordReset,
    db: Session = Depends(get_db),
    current_tenant: Tenant = Depends(get_current_tenant),
    current_user: User = Depends(get_current_user),
):
    """Set a new password for someone (Company Admin). Signs them out everywhere."""
    _require_company_admin(db, current_user, current_tenant)
    m = _membership(db, user_id, current_tenant.id)
    user = db.query(User).filter(User.id == user_id).first()
    if not m or not user:
        raise HTTPException(404, "User not found in this workspace.")
    if m.role == MEMBER_ROLE_OWNER and current_user.id != user.id and current_user.system_role != "super_admin":
        raise HTTPException(403, "Only the owner can change the owner's password.")
    user.hashed_password = hash_password(body.password)
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    return {"ok": True}
