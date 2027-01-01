"""Projects API router — CRUD endpoints with hierarchical RBAC."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.stakeholder import Stakeholder
from app.models.tenant import Tenant
from app.models.user import User
from app.permissions import (
    can_assign_pm,
    can_create_project,
    can_manage_client,
    can_manage_project,
    get_visible_projects,
)
from app.schemas.project import ProjectCreate, ProjectResponse, ProjectUpdate
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api/projects", tags=["projects"])

# Release statuses that do NOT block a project's Completed transition — a
# shipped ("Released") or abandoned ("Cancelled") release is no longer
# in-flight. The ladder phases (Planning, In Progress, Testing, UAT,
# Pre-Release, Post-Release and the per-type ladders) are all in-flight.
RELEASE_TERMINAL_STATUSES = ("Released", "Cancelled")


def _parse_target(value) -> date | None:
    """A release's target as a real date, or None for free-text targets —
    the same tolerance grounding.py's drift rule applies (never a 500)."""
    if value is None:
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def _card_metadata_map(db: Session, tenant_id, projects: list[Project]) -> dict[int, dict]:
    """Per-project card metadata for the Projects page (screen 09), computed
    per request and never stored (health.py's rule: derived from real rows).

    One pass for the whole list: items shipped/total/overdue from the
    ladder-aware release math (grounding.py's in-flight rule — Cancelled and
    the project ladder's done set have shipped), next in-flight release,
    team avatars from the project's stakeholders. health_pct comes from
    compute_project_health — the single builder, consumed not re-implemented.
    """
    pids = [p.id for p in projects]
    if not pids:
        return {}
    today = date.today()
    ptypes = {p.id: p.project_type for p in projects}
    done_cache: dict[int, set] = {}

    def done_phases(pid: int) -> set:
        if pid not in done_cache:
            from app.services.lifecycle import release_done_phases
            done_cache[pid] = set(release_done_phases(db, tenant_id, ptypes.get(pid)))
        return done_cache[pid]

    rels = tenant_scoped(db, Release, tenant_id).filter(
        Release.project_id.in_(pids),
    ).all()
    rel_by_id = {r.id: r for r in rels}

    # Screen 09's "N of M items shipped": M is the project's item count (the
    # health builder's basis — all items, tenant-scoped), N is the shipped
    # subset (release-linked, ladder-aware below).
    items_all: dict[int, int] = {}
    for i in tenant_scoped(db, BacklogItem, tenant_id).filter(
        BacklogItem.project_id.in_(pids),
    ).all():
        items_all[i.project_id] = items_all.get(i.project_id, 0) + 1

    items_shipped: dict[int, int] = {}
    items_overdue: dict[int, int] = {}
    if rels:
        # Both sides through the seam, joined in Python — the release-items
        # link table scoped by its own tenant_id, the items scoped + filtered
        # to the listed projects.
        link_rows = tenant_scoped(db, ReleaseItem, tenant_id).filter(
            ReleaseItem.release_id.in_([r.id for r in rels]),
        ).all()
        items_by_id = {
            i.id: i
            for i in tenant_scoped(db, BacklogItem, tenant_id).filter(
                BacklogItem.project_id.in_(pids),
            ).all()
        }
        for ri in link_rows:
            item = items_by_id.get(ri.backlog_item_id)
            rel = rel_by_id.get(ri.release_id)
            if item is None or rel is None or item.epic:
                continue
            pid = item.project_id
            shipped = rel.status in done_phases(pid)
            if shipped:
                items_shipped[pid] = items_shipped.get(pid, 0) + 1
                continue
            if rel.status == "Cancelled" or item.current_phase == "Ready for UAT":
                continue
            target = _parse_target(rel.target_date)
            if target is not None and target < today:
                items_overdue[pid] = items_overdue.get(pid, 0) + 1

    # Next in-flight release per project — earliest parseable target first
    # (undated in-flight releases come last, dated-or-not beats nothing).
    next_release: dict[int, dict] = {}
    for pid in pids:
        candidates = []
        for rel in rels:
            if rel.project_id != pid or rel.status == "Cancelled" or rel.status in done_phases(pid):
                continue
            target = _parse_target(rel.target_date)
            candidates.append(((target or date.max), rel))
        if not candidates:
            continue
        target, rel = min(candidates, key=lambda t: (t[0], t[1].id))
        next_release[pid] = {
            "version": rel.version,
            "name": rel.name,
            "status": rel.status,
            "target": str(rel.target_date) if rel.target_date else None,
            "days_late": max((today - target).days, 0) if target != date.max else 0,
        }

    # Team avatars — the project's stakeholders, first 4, initials from the name.
    team: dict[int, list] = {}
    stake_rows = tenant_scoped(db, Stakeholder, tenant_id).filter(
        Stakeholder.project_id.in_(pids),
    ).all()
    for s in stake_rows:
        bucket = team.setdefault(s.project_id, [])
        if len(bucket) >= 4:
            continue
        parts = [p for p in (s.name or "").split() if p]
        initials = "".join(p[0].upper() for p in parts[:2]) or "?"
        bucket.append({"name": s.name, "initials": initials, "role": s.role_name})

    # Health % + gate aging — the single builder (health.py), consumed per project.
    from app.services.health import compute_project_health
    health_stats = {
        p.id: compute_project_health(db, tenant_id, p.id)
        for p in projects
    }
    health = {pid: s["health_score"] for pid, s in health_stats.items()}
    gate_aging = {pid: s.get("gate_aging") for pid, s in health_stats.items()}

    return {pid: {
        "items_total": items_all.get(pid, 0),
        "items_shipped": items_shipped.get(pid, 0),
        "items_overdue": items_overdue.get(pid, 0),
        "health_pct": health.get(pid),
        "gate_aging": gate_aging.get(pid),
        "next_release": next_release.get(pid),
        "team": team.get(pid, []),
    } for pid in pids}


@router.post("", response_model=ProjectResponse, status_code=201)
def create_project(project: ProjectCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Create a new project (super admin or account manager for this client)."""
    # Check quota before creating
    from app.services.usage_service import METRIC_PROJECTS, check_quota
    check_quota(db, current_tenant, METRIC_PROJECTS)

    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == project.client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if not can_create_project(current_user, client, db):
        raise HTTPException(status_code=403, detail="You don't have permission to create projects for this client")
    db_project = Project(
        name=project.name,
        client_id=project.client_id,
        description=project.description,
        status=project.status or "Active",
        health=project.health,
        budget_hours=project.budget_hours,
        budget_amount=project.budget_amount,
        project_type=project.project_type or "software",
        start_date=project.start_date,
        github_repo=project.github_repo,
        version_prefix=project.version_prefix,
        dev_url=project.dev_url,
        uat_url=project.uat_url,
        prod_url=project.prod_url,
        tenant_id=current_tenant.id,
    )
    db.add(db_project)
    db.commit()
    db.refresh(db_project)
    return db_project


@router.get("", response_model=list[ProjectResponse])
def list_projects(
    client_id: int | None = Query(None, description="Filter by client ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List projects visible to the current user.

    Each row carries per-request card metadata (Projects page, screen 09) —
    additive optional fields on ProjectResponse, so create/update/detail
    responses keep their exact shape.
    """
    projects = get_visible_projects(current_user, db, tenant_id=current_tenant.id)
    if client_id is not None:
        projects = [p for p in projects if p.client_id == client_id]
    meta = _card_metadata_map(db, current_tenant.id, projects)
    return [
        ProjectResponse.model_validate(p).model_copy(update=meta.get(p.id, {}))
        for p in projects
    ]


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Get a specific project by ID."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.put("/{project_id}", response_model=ProjectResponse)
def update_project(project_id: int, project_update: ProjectUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Update a project (super admin, AM, or PM)."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not can_manage_project(current_user, project, db):
        raise HTTPException(status_code=403, detail="You don't have permission to manage this project")
    update_data = project_update.model_dump(exclude_unset=True)
    # Completion transition (P3): a project can only be marked Completed when
    # no release is still in-flight — every release must be Released or
    # Cancelled first. The 422 lists the blocking releases (version + stage).
    if update_data.get("status") == "Completed":
        in_flight = (
            db.query(Release)
            .filter(Release.project_id == project_id)
            .filter(~Release.status.in_(RELEASE_TERMINAL_STATUSES))
            .all()
        )
        if in_flight:
            blockers = ", ".join(f"{r.version} ({r.status})" for r in in_flight)
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Cannot complete the project — {len(in_flight)} release{'' if len(in_flight) == 1 else 's'} "
                    f"still in flight: {blockers}. Move them to Released or "
                    f"Cancelled first."
                ),
            )
    for field, value in update_data.items():
        setattr(project, field, value)
    db.commit()
    db.refresh(project)
    return project


@router.put("/{project_id}/project-manager", response_model=ProjectResponse)
def assign_project_manager(
    project_id: int,
    data: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Assign a project manager to a project (super admin, AM, or current PM)."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not can_assign_pm(current_user, project, db):
        raise HTTPException(status_code=403, detail="You don't have permission to assign a PM to this project")
    pm_id = data.get("project_manager_id")
    if pm_id:
        pm = db.query(User).filter(User.id == pm_id).first()
        if not pm:
            raise HTTPException(status_code=404, detail="User not found")
        if pm.system_role == "member":
            pm.system_role = "project_manager"
    project.project_manager_id = pm_id
    db.commit()
    db.refresh(project)
    return project


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Delete a project (super admin or AM)."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == project.client_id).first()
    if not can_manage_client(current_user, client, db):
        raise HTTPException(status_code=403, detail="You don't have permission to delete projects")
    # Stakeholders FK is ON DELETE NO ACTION with a NOT NULL project_id —
    # delete them explicitly (live Postgres would 500 otherwise).
    db.query(Stakeholder).filter(Stakeholder.project_id == project_id).delete(synchronize_session=False)
    db.delete(project)
    db.commit()
