"""Stakeholder + Roles API router."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.activity_log import ActivityLog
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.notification import Notification, NotificationPreference
from app.models.project import Project
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.stakeholder import Stakeholder
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.models.user_task import UserTask
from app.permissions import (
    can_assign_role,
    can_create_user,
    can_delete_user,
    can_manage_stakeholders,
    can_set_system_role,
    users_share_tenant,
)
from app.schemas.stakeholder import (
    RoleAssignmentCreate,
    RoleAssignmentUpdate,
    RoleCreate,
    RoleResponse,
    RoleUpdate,
    StakeholderCreate,
    StakeholderResponse,
    StakeholderUpdate,
)
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api", tags=["stakeholders"])


# ===== Stakeholders =====

@router.post("/projects/{project_id}/stakeholders", response_model=StakeholderResponse, status_code=201)
def create_stakeholder(
    project_id: int,
    stakeholder: StakeholderCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Add a stakeholder to a project (super admin, AM, or PM for this project)."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not can_manage_stakeholders(current_user, project, db):
        raise HTTPException(status_code=403, detail="You don't have permission to manage stakeholders on this project")
    db_stakeholder = Stakeholder(project_id=project_id, tenant_id=current_tenant.id, **stakeholder.model_dump())
    db.add(db_stakeholder)
    db.commit()
    db.refresh(db_stakeholder)
    return db_stakeholder


@router.get("/projects/{project_id}/stakeholders", response_model=list[StakeholderResponse])
def list_stakeholders(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all stakeholders for a project."""
    return tenant_scoped(db, Stakeholder, current_tenant.id).filter(Stakeholder.project_id == project_id).order_by(Stakeholder.role_name).all()


@router.put("/stakeholders/{stakeholder_id}", response_model=StakeholderResponse)
def update_stakeholder(
    stakeholder_id: int,
    update: StakeholderUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Update a stakeholder."""
    s = tenant_scoped(db, Stakeholder, current_tenant.id).filter(Stakeholder.id == stakeholder_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="Stakeholder not found")
    for field, val in update.model_dump(exclude_unset=True).items():
        setattr(s, field, val)
    db.commit()
    db.refresh(s)
    return s


@router.delete("/stakeholders/{stakeholder_id}", status_code=204)
def delete_stakeholder(
    stakeholder_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Delete a stakeholder."""
    s = tenant_scoped(db, Stakeholder, current_tenant.id).filter(Stakeholder.id == stakeholder_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="Stakeholder not found")
    db.delete(s)
    db.commit()


# ===== Roles =====

@router.get("/roles", response_model=list[RoleResponse])
def list_roles(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all RACI roles."""
    return tenant_scoped(db, Role, current_tenant.id).order_by(Role.id).all()


@router.post("/roles", response_model=RoleResponse, status_code=201)
def create_role(
    role: RoleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create a new role."""
    if tenant_scoped(db, Role, current_tenant.id).filter(Role.name == role.name).first():
        raise HTTPException(status_code=400, detail="Role already exists")
    db_role = Role(**role.model_dump(), tenant_id=current_tenant.id)
    db.add(db_role)
    try:
        db.commit()
    except IntegrityError:
        # The tenant-scoped duplicate check can race a concurrent create —
        # the per-tenant unique (tenant_id, name) is the backstop, and it
        # must surface as a 400, never an unhandled 500.
        db.rollback()
        raise HTTPException(status_code=400, detail="Role already exists")
    db.refresh(db_role)
    return db_role


@router.put("/roles/{role_id}", response_model=RoleResponse)
def update_role(
    role_id: int,
    update: RoleUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Update a role."""
    r = tenant_scoped(db, Role, current_tenant.id).filter(Role.id == role_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Role not found")
    for field, val in update.model_dump(exclude_unset=True).items():
        setattr(r, field, val)
    db.commit()
    db.refresh(r)
    return r


@router.delete("/roles/{role_id}", status_code=204)
def delete_role(
    role_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Delete a role."""
    r = tenant_scoped(db, Role, current_tenant.id).filter(Role.id == role_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Role not found")
    db.delete(r)
    db.commit()


# ===== Role Assignments =====

# ── Gate roles (handoff 28 People & roles) ──────────────────────────────
# The 5 canonical gate roles with the handoff descriptions (verbatim). The
# roles table carries the same names per tenant; the holder resolves from the
# project's RoleAssignments.
GATE_ROLE_DEFS = [
    ("Product Manager", "Owns the plan and the work; approves leaving UAT"),
    ("Product Owner", "Owns acceptance; approves leaving Planning"),
    ("Tech Lead", "Owns the build; approves leaving In Progress"),
    ("QA Lead", "Owns quality; approves leaving Testing"),
    ("DevOps Lead", "Owns deployment; approves Pre-Release and Released"),
]


@router.get("/projects/{project_id}/gate-roles", response_model=list[dict])
def list_gate_roles(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """The 5 canonical gate roles for the project, with the assigned holder."""
    tid = current_tenant.id
    assignments = tenant_scoped(db, RoleAssignment, tid).filter(
        RoleAssignment.project_id == project_id
    ).all()
    by_role = {a.role_id: a for a in assignments}
    result = []
    for name, description in GATE_ROLE_DEFS:
        role = tenant_scoped(db, Role, tid).filter(Role.name == name).first()
        if not role:
            continue
        a = by_role.get(role.id)
        holder = (
            db.query(User).filter(User.id == a.user_id).first() if a else None
        )
        result.append({
            "role_id": role.id,
            "role_name": name,
            "description": description,
            "user_id": a.user_id if a else None,
            "user_name": holder.name if holder else None,
        })
    return result


@router.get("/projects/{project_id}/assignments", response_model=list[dict])
def list_assignments(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List role assignments for a project — returns user + role info."""
    tid = current_tenant.id
    assignments = tenant_scoped(db, RoleAssignment, tid).filter(RoleAssignment.project_id == project_id).all()
    result = []
    for a in assignments:
        user = db.query(User).filter(User.id == a.user_id).first()
        role = tenant_scoped(db, Role, tid).filter(Role.id == a.role_id).first()
        result.append({
            "id": a.id,
            "user_id": a.user_id,
            "user_name": user.name if user else "Unknown",
            "user_email": user.email if user else "",
            "role_id": a.role_id,
            "role_name": role.name if role else "Unknown",
            "project_id": a.project_id,
        })
    return result


@router.post("/projects/{project_id}/assignments", status_code=201)
def create_assignment(
    project_id: int,
    assignment: RoleAssignmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Assign a user to a role on a project (super admin, AM, or PM for this project)."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not can_assign_role(current_user, project, db):
        raise HTTPException(status_code=403, detail="You don't have permission to assign roles on this project")
    if assignment.project_id != project_id:
        raise HTTPException(status_code=400, detail="project_id mismatch")
    existing = tenant_scoped(db, RoleAssignment, current_tenant.id).filter(
        RoleAssignment.user_id == assignment.user_id,
        RoleAssignment.role_id == assignment.role_id,
        RoleAssignment.project_id == project_id,
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Assignment already exists")
    db_assignment = RoleAssignment(**assignment.model_dump(), tenant_id=current_tenant.id)
    db.add(db_assignment)
    db.commit()
    db.refresh(db_assignment)
    return {"id": db_assignment.id, "message": "Assignment created"}


@router.put("/assignments/{assignment_id}")
def update_assignment(
    assignment_id: int,
    update: RoleAssignmentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Re-assign a role assignment: change the user, the role, or both.

    Super admin, tenant owner/admin, AM, or PM for this project. Validates
    the same tenant-scope and duplicate rules as create. Accepts partial
    updates: fields not sent keep their current value.
    """
    a = tenant_scoped(db, RoleAssignment, current_tenant.id).filter(
        RoleAssignment.id == assignment_id
    ).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assignment not found")
    if not can_assign_role(current_user, a.project, db):
        raise HTTPException(status_code=403, detail="You don't have permission to assign roles on this project")
    new_user_id = update.user_id if update.user_id is not None else a.user_id
    new_role_id = update.role_id if update.role_id is not None else a.role_id
    if new_user_id == a.user_id and new_role_id == a.role_id:
        return {"id": a.id, "user_id": a.user_id, "role_id": a.role_id, "message": "No change"}
    existing = tenant_scoped(db, RoleAssignment, current_tenant.id).filter(
        RoleAssignment.user_id == new_user_id,
        RoleAssignment.role_id == new_role_id,
        RoleAssignment.project_id == a.project_id,
    ).first()
    if existing and existing.id != a.id:
        raise HTTPException(status_code=400, detail="Assignment already exists")
    a.user_id = new_user_id
    a.role_id = new_role_id
    db.commit()
    db.refresh(a)
    return {"id": a.id, "user_id": a.user_id, "role_id": a.role_id, "message": "Assignment updated"}


@router.delete("/assignments/{assignment_id}", status_code=204)
def delete_assignment(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Remove a role assignment."""
    a = tenant_scoped(db, RoleAssignment, current_tenant.id).filter(RoleAssignment.id == assignment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assignment not found")
    db.delete(a)
    db.commit()


@router.get("/projects/{project_id}/traceability")
def get_traceability(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Return the full traceability chain: Vision → KPIs → Milestones → Releases → Backlog Items."""
    tid = current_tenant.id
    from app.models.backlog_item import BacklogItem
    from app.models.kpi import KPI
    from app.models.milestone import Milestone
    from app.models.project_vision import ProjectVision
    from app.models.release import Release, ReleaseItem
    from app.models.roadmap import Roadmap

    # Vision
    vision = tenant_scoped(db, ProjectVision, tid).filter(ProjectVision.project_id == project_id).first()
    vision_data = None
    if vision:
        vision_data = {
            "statement": vision.statement,
            "strategic_objectives": vision.strategic_objectives,
        }

    # KPIs (with linked backlog items)
    kpis = tenant_scoped(db, KPI, tid).filter(KPI.project_id == project_id).all()
    kpi_data = []
    for k in kpis:
        linked_items = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.kpi_id == k.id).all()
        kpi_data.append({
            "id": k.id,
            "name": k.name,
            "target_value": k.target_value,
            "current_value": k.current_value,
            "unit": k.unit,
            "category": k.category,
            "vision_objective": k.vision_objective,
            "backlog_items": [{"id": i.id, "title": i.title, "phase": i.current_phase, "status": i.status} for i in linked_items],
        })

    # Roadmaps → Milestones → Releases
    roadmaps = tenant_scoped(db, Roadmap, tid).filter(Roadmap.project_id == project_id).all()
    roadmap_data = []
    for rm in roadmaps:
        milestones = tenant_scoped(db, Milestone, tid).filter(Milestone.roadmap_id == rm.id).all()
        milestone_list = []
        for ms in milestones:
            linked_releases = tenant_scoped(db, Release, tid).filter(Release.milestone_id == ms.id).all()
            release_list = []
            for rel in linked_releases:
                items = tenant_scoped(db, ReleaseItem, tid).filter(ReleaseItem.release_id == rel.id).all()
                backlog_items = []
                for ri in items:
                    bi = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.id == ri.backlog_item_id).first()
                    if bi:
                        backlog_items.append({
                            "id": bi.id, "title": bi.title, "phase": bi.current_phase,
                            "status": bi.status, "priority": bi.priority, "kpi_id": bi.kpi_id,
                        })
                release_list.append({
                    "id": rel.id, "version": rel.version, "name": rel.name,
                    "status": rel.status, "target_date": rel.target_date,
                    "items": backlog_items,
                })
            milestone_list.append({
                "id": ms.id, "title": ms.title, "target_date": str(ms.target_date) if ms.target_date else None,
                "status": ms.status, "releases": release_list,
            })
        roadmap_data.append({
            "id": rm.id, "title": rm.title,
            "start_date": str(rm.start_date) if rm.start_date else None,
            "end_date": str(rm.end_date) if rm.end_date else None,
            "milestones": milestone_list,
        })

    # Unlinked backlog items (no KPI)
    unlinked = tenant_scoped(db, BacklogItem, tid).filter(
        BacklogItem.project_id == project_id, BacklogItem.kpi_id.is_(None)
    ).all()
    unlinked_data = [{"id": i.id, "title": i.title, "phase": i.current_phase, "status": i.status, "priority": i.priority} for i in unlinked]

    # Unlinked releases (no milestone)
    unlinked_releases = tenant_scoped(db, Release, tid).filter(
        Release.project_id == project_id, Release.milestone_id.is_(None)
    ).all()
    unlinked_rel_data = [{"id": r.id, "version": r.version, "name": r.name, "status": r.status, "target_date": r.target_date} for r in unlinked_releases]

    return {
        "vision": vision_data,
        "kpis": kpi_data,
        "roadmaps": roadmap_data,
        "unlinked_backlog": unlinked_data,
        "unlinked_releases": unlinked_rel_data,
    }


# ===== User Management (Super Admin) =====

@router.get("/users", response_model=list[dict])
def list_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all users (super admin only)."""
    tid = current_tenant.id
    users = db.query(User).filter(User.active_tenant_id == tid).order_by(User.created_at.desc()).all()

    # Workload (screen 12): open tasks assigned to each user + overdue, and
    # the item load across each user's managed portfolio. Items carry no
    # per-user assignee in this schema, so the item load is the managed
    # portfolio's. All reads through the seam.
    from datetime import date as _date
    _today = _date.today()
    project_ids = [p.id for p in tenant_scoped(db, Project, tid).all()]
    items_by_project = dict(
        tenant_scoped(db, BacklogItem, tid)
        .filter(BacklogItem.project_id.in_(project_ids))
        .group_by(BacklogItem.project_id)
        .with_entities(BacklogItem.project_id, func.count(BacklogItem.id))
        .all()
    ) if project_ids else {}
    tasks_by_user = dict(
        tenant_scoped(db, UserTask, tid)
        .filter(UserTask.status != "Completed")
        .group_by(UserTask.assigned_to)
        .with_entities(UserTask.assigned_to, func.count(UserTask.id))
        .all()
    )
    overdue_by_user = dict(
        tenant_scoped(db, UserTask, tid)
        .filter(UserTask.status != "Completed", UserTask.due_date < _today)
        .group_by(UserTask.assigned_to)
        .with_entities(UserTask.assigned_to, func.count(UserTask.id))
        .all()
    )

    result = []
    for u in users:
        assignments = tenant_scoped(db, RoleAssignment, tid).filter(RoleAssignment.user_id == u.id).all()
        roles = []
        for a in assignments:
            role = tenant_scoped(db, Role, tid).filter(Role.id == a.role_id).first()
            if role:
                roles.append({"role": role.name, "project_id": a.project_id})
        # Find managed clients and projects
        managed_clients = tenant_scoped(db, Client, tid).filter(Client.account_manager_id == u.id).all()
        managed_projects = tenant_scoped(db, Project, tid).filter(Project.project_manager_id == u.id).all()
        # Screen 12's load tag: the workload at a glance (items + open tasks).
        items_total = sum(items_by_project.get(p.id, 0) for p in managed_projects)
        tasks_total = tasks_by_user.get(u.id, 0)
        _overdue = overdue_by_user.get(u.id, 0)
        load = "Heavy" if (items_total + tasks_total) >= 5 else ("Light" if (items_total + tasks_total) >= 1 else None)
        result.append({
            "id": u.id,
            "email": u.email,
            "name": u.name,
            "system_role": u.system_role,
            "is_active": u.is_active,
            "created_at": str(u.created_at) if u.created_at else None,
            "roles": roles,
            "managed_clients": [{"id": c.id, "name": c.name} for c in managed_clients],
            "managed_projects": [{"id": p.id, "name": p.name} for p in managed_projects],
            "items_total": items_total,
            "tasks_total": tasks_total,
            "overdue": _overdue,
            "load": load,
        })
    return result


@router.post("/users", status_code=201)
def create_user(
    data: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create a new user (super admin, tenant owner/admin, AM, or PM)."""
    if not can_create_user(current_user, db):
        raise HTTPException(status_code=403, detail="You don't have permission to create users")
    from app.services.auth import hash_password
    email = data.get("email")
    name = data.get("name")
    password = data.get("password")
    system_role = data.get("system_role", "member")
    if not email or not name or not password:
        raise HTTPException(status_code=400, detail="email, name, and password are required")
    if not can_set_system_role(current_user, system_role, db):
        raise HTTPException(status_code=403, detail=f"You don't have permission to create a user with role '{system_role}'")
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="Email already registered")
    user = User(email=email, name=name, hashed_password=hash_password(password), system_role=system_role, active_tenant_id=current_tenant.id)
    db.add(user)
    db.commit()
    db.refresh(user)
    # Membership row — without it get_current_tenant rejects the new user
    from app.models.tenant import TenantMembership
    db.add(TenantMembership(user_id=user.id, tenant_id=current_tenant.id, role="member"))
    db.commit()
    return {"id": user.id, "email": user.email, "name": user.name, "system_role": user.system_role, "message": "User created"}


@router.put("/users/me")
def update_me(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Update the current user's own profile (name, job title, department, avatar colour)."""
    allowed = ("name", "job_title", "department", "avatar_colour")
    for key in allowed:
        if key in payload:
            value = payload[key]
            if key == "name":
                if not (value or "").strip():
                    raise HTTPException(status_code=400, detail="Name cannot be empty")
                current_user.name = value.strip()
            else:
                setattr(current_user, key, value or None)
    db.commit()
    db.refresh(current_user)
    return {
        "id": current_user.id,
        "email": current_user.email,
        "name": current_user.name,
        "job_title": current_user.job_title,
        "department": current_user.department,
        "avatar_colour": current_user.avatar_colour,
        "message": "Profile updated",
    }


@router.put("/users/me/password")
def update_my_password(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Change the current user's password (verifies the current password server-side)."""
    from app.services.auth import hash_password, verify_password

    current_password = payload.get("current_password") or ""
    new_password = payload.get("new_password") or ""
    if not current_password or not new_password:
        raise HTTPException(status_code=400, detail="Current and new password are required")
    if len(new_password) < 8:
        raise HTTPException(status_code=400, detail="New password must be at least 8 characters")
    if not verify_password(current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="Current password is wrong")
    current_user.hashed_password = hash_password(new_password)
    db.commit()
    return {"message": "Password updated"}


@router.delete("/users/{user_id}", status_code=204)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Delete a user (super admin, AM, or PM depending on target's role)."""
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    # Cross-tenant guard (IDOR): the target must belong to the actor's active
    # tenant BEFORE any role grant is consulted. Super admins act globally.
    if current_user.system_role != "super_admin" and not users_share_tenant(
        current_user, user, db
    ):
        raise HTTPException(status_code=403, detail="You don't have permission to delete this user")
    if not can_delete_user(current_user, user, db):
        raise HTTPException(status_code=403, detail="You don't have permission to delete this user")
    # Child rows with NO ACTION FKs would 500 the delete on live Postgres:
    # audit history survives the user (user_id is nullable), notifications
    # and preferences are meaningless without them. Memberships and role
    # assignments are NOT NULL on user_id — the ORM would NULL them out at
    # flush (NOT NULL violation) before any DB-level cascade; they are
    # meaningless without the user, so delete them application-level
    # (SQLite fires no ON DELETE CASCADE without the pragma either).
    db.query(ActivityLog).filter(ActivityLog.user_id == user_id).update(
        {"user_id": None}, synchronize_session=False
    )
    db.query(Notification).filter(Notification.user_id == user_id).delete(synchronize_session=False)
    db.query(NotificationPreference).filter(NotificationPreference.user_id == user_id).delete(
        synchronize_session=False
    )
    db.query(TenantMembership).filter(TenantMembership.user_id == user_id).delete(
        synchronize_session=False
    )
    db.query(RoleAssignment).filter(RoleAssignment.user_id == user_id).delete(
        synchronize_session=False
    )
    db.delete(user)
    db.commit()
