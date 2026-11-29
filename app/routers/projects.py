"""Projects API router — CRUD endpoints with hierarchical RBAC."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.client import Client
from app.models.project import Project
from app.models.release import Release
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
    """List projects visible to the current user."""
    projects = get_visible_projects(current_user, db, tenant_id=current_tenant.id)
    if client_id is not None:
        projects = [p for p in projects if p.client_id == client_id]
    return projects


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
                    f"Cannot complete the project — {len(in_flight)} release(s) "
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
