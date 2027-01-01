"""Planning API router — vision, KPIs, roadmaps, milestones."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.backlog_item import BacklogItem
from app.models.kpi import KPI
from app.models.milestone import Milestone
from app.models.project import Project
from app.models.project_vision import ProjectVision
from app.models.release import Release
from app.models.roadmap import Roadmap
from app.models.tenant import Tenant
from app.models.user import User
from app.models.user_task import UserTask
from app.schemas.planning import (
    KPICreate,
    KPIResponse,
    KPIUpdate,
    MilestoneCreate,
    MilestoneResponse,
    MilestoneUpdate,
    RoadmapCreate,
    RoadmapResponse,
    RoadmapUpdate,
    RoadmapWithMilestonesResponse,
    VisionCreate,
    VisionResponse,
    VisionUpdate,
)
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api", tags=["planning"])


# ===== Vision =====
@router.post("/projects/{project_id}/vision", response_model=VisionResponse, status_code=201)
def create_vision(project_id: int, vision: VisionCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Create a vision for a project."""
    if not tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first():
        raise HTTPException(status_code=404, detail="Project not found")
    if vision.project_id != project_id:
        raise HTTPException(status_code=400, detail="project_id mismatch")
    if tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == project_id).first():
        raise HTTPException(status_code=409, detail="Vision already exists for this project")
    db_vision = ProjectVision(**vision.model_dump(), tenant_id=current_tenant.id)
    db.add(db_vision)
    db.commit()
    db.refresh(db_vision)
    return db_vision

@router.get("/projects/{project_id}/vision", response_model=VisionResponse)
def get_vision(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Get the vision for a project."""
    vision = tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == project_id).first()
    if not vision:
        raise HTTPException(status_code=404, detail="No vision found for this project")
    return vision

@router.put("/projects/{project_id}/vision", response_model=VisionResponse)
def update_vision(project_id: int, vision_update: VisionUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Update a project's vision."""
    vision = tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == project_id).first()
    if not vision:
        raise HTTPException(status_code=404, detail="No vision found for this project")
    for field, val in vision_update.model_dump(exclude_unset=True).items():
        setattr(vision, field, val)
    db.commit()
    db.refresh(vision)
    return vision


# ===== KPIs =====
@router.post("/projects/{project_id}/kpis", response_model=KPIResponse, status_code=201)
def create_kpi(project_id: int, kpi: KPICreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    if not tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first():
        raise HTTPException(status_code=404, detail="Project not found")
    kpi.project_id = project_id
    db_kpi = KPI(**kpi.model_dump(), tenant_id=current_tenant.id)
    db.add(db_kpi)
    db.commit()
    db.refresh(db_kpi)
    return db_kpi

@router.get("/projects/{project_id}/kpis", response_model=list[KPIResponse])
def list_kpis(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    return tenant_scoped(db, KPI, current_tenant.id).filter(KPI.project_id == project_id).all()

@router.put("/kpis/{kpi_id}", response_model=KPIResponse)
def update_kpi(kpi_id: int, kpi_update: KPIUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    kpi = tenant_scoped(db, KPI, current_tenant.id).filter(KPI.id == kpi_id).first()
    if not kpi:
        raise HTTPException(status_code=404, detail="KPI not found")
    updates = kpi_update.model_dump(exclude_unset=True)
    value_changed = "current_value" in updates and updates["current_value"] != kpi.current_value
    for field, val in updates.items():
        setattr(kpi, field, val)
    db.commit()
    db.refresh(kpi)
    # Snapshot history: a KpiHistory row is written whenever current_value
    # changes — this is what the kpi_trend analytics and predictive flags read.
    if value_changed:
        from app.models.kpi_history import KpiHistory
        db.add(KpiHistory(
            tenant_id=current_tenant.id,
            project_id=kpi.project_id,
            kpi_id=kpi.id,
            value=kpi.current_value or "",
            source="manual",
        ))
        db.commit()
    return kpi

@router.delete("/kpis/{kpi_id}", status_code=204)
def delete_kpi(kpi_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    kpi = tenant_scoped(db, KPI, current_tenant.id).filter(KPI.id == kpi_id).first()
    if not kpi:
        raise HTTPException(status_code=404, detail="KPI not found")
    db.delete(kpi)
    db.commit()


# ── Velocity / sprint planning (Business plan+) ──────────────────────────
@router.get("/projects/{project_id}/velocity")
def project_velocity(
    project_id: int,
    sprint_days: int = 14,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Rolling velocity + recommended next-sprint scope. Gated: sprint_planning."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "sprint_planning")

    project = tenant_scoped(db, Project, current_tenant.id).filter(
        Project.id == project_id,
    ).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    from app.services.velocity import compute_velocity, recommend_scope
    return {
        "velocity": compute_velocity(db, project, sprint_days=sprint_days),
        "scope": recommend_scope(db, project, sprint_days=sprint_days),
    }


@router.get("/kpis/{kpi_id}/detail")
def get_kpi_detail(kpi_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Get a KPI with related items: linked vision objective, releases, backlog items."""
    tid = current_tenant.id
    kpi = tenant_scoped(db, KPI, tid).filter(KPI.id == kpi_id).first()
    if not kpi:
        raise HTTPException(status_code=404, detail="KPI not found")

    project_id = kpi.project_id

    # Linked vision objective
    vision = tenant_scoped(db, ProjectVision, tid).filter(ProjectVision.project_id == project_id).first()

    # Releases for this project (the KPI measures the project's output)
    releases = tenant_scoped(db, Release, tid).filter(Release.project_id == project_id).all()

    # Backlog items for this project
    backlog_items = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.project_id == project_id).all()

    return {
        "id": kpi.id,
        "name": kpi.name,
        "target_value": kpi.target_value,
        "current_value": kpi.current_value,
        "unit": kpi.unit,
        "category": kpi.category,
        "vision_objective": kpi.vision_objective,
        "project_id": kpi.project_id,
        "vision_statement": vision.statement if vision else None,
        "strategic_objectives": vision.strategic_objectives if vision else None,
        "releases": [{"id": r.id, "version": r.version, "status": r.status, "target_date": r.target_date} for r in releases],
        "backlog_items_count": len(backlog_items),
        "backlog_items_done": len([b for b in backlog_items if b.status == "Done"]),
        "backlog_items_in_progress": len([b for b in backlog_items if b.status not in ("Done",)]),
    }


# ===== Roadmaps =====
@router.post("/projects/{project_id}/roadmaps", response_model=RoadmapResponse, status_code=201)
def create_roadmap(project_id: int, roadmap: RoadmapCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    if not tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first():
        raise HTTPException(status_code=404, detail="Project not found")
    roadmap.project_id = project_id
    db_roadmap = Roadmap(**roadmap.model_dump(), tenant_id=current_tenant.id)
    db.add(db_roadmap)
    db.commit()
    db.refresh(db_roadmap)
    return db_roadmap

@router.get("/projects/{project_id}/roadmaps", response_model=list[RoadmapWithMilestonesResponse])
def list_roadmaps(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    roadmaps = tenant_scoped(db, Roadmap, current_tenant.id).filter(Roadmap.project_id == project_id).all()
    for rm in roadmaps:
        rm.milestones = tenant_scoped(db, Milestone, current_tenant.id).filter(Milestone.roadmap_id == rm.id).all()
    return roadmaps

@router.put("/roadmaps/{roadmap_id}", response_model=RoadmapResponse)
def update_roadmap(roadmap_id: int, rm_update: RoadmapUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    rm = tenant_scoped(db, Roadmap, current_tenant.id).filter(Roadmap.id == roadmap_id).first()
    if not rm:
        raise HTTPException(status_code=404, detail="Roadmap not found")
    for field, val in rm_update.model_dump(exclude_unset=True).items():
        setattr(rm, field, val)
    db.commit()
    db.refresh(rm)
    return rm

@router.delete("/roadmaps/{roadmap_id}", status_code=204)
def delete_roadmap(roadmap_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    rm = tenant_scoped(db, Roadmap, current_tenant.id).filter(Roadmap.id == roadmap_id).first()
    if not rm:
        raise HTTPException(status_code=404, detail="Roadmap not found")
    db.delete(rm)
    db.commit()


# ===== Milestones =====
@router.post("/roadmaps/{roadmap_id}/milestones", response_model=MilestoneResponse, status_code=201)
def create_milestone(roadmap_id: int, milestone: MilestoneCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    if not tenant_scoped(db, Roadmap, current_tenant.id).filter(Roadmap.id == roadmap_id).first():
        raise HTTPException(status_code=404, detail="Roadmap not found")
    milestone.roadmap_id = roadmap_id
    db_ms = Milestone(**milestone.model_dump(), tenant_id=current_tenant.id)
    db.add(db_ms)
    db.commit()
    db.refresh(db_ms)
    return db_ms

@router.get("/milestones/{milestone_id}/detail")
def get_milestone_detail(milestone_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Get a milestone with all related items: tasks, releases, backlog items."""
    tid = current_tenant.id
    ms = tenant_scoped(db, Milestone, tid).filter(Milestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")

    # Related user tasks
    tasks = tenant_scoped(db, UserTask, tid).filter(UserTask.milestone_id == milestone_id).all()

    # Related releases
    releases = tenant_scoped(db, Release, tid).filter(Release.milestone_id == milestone_id).all()

    # Backlog items for this milestone's project
    rm = tenant_scoped(db, Roadmap, tid).filter(Roadmap.id == ms.roadmap_id).first()
    backlog_items = []
    if rm:
        backlog_items = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.project_id == rm.project_id).all()

    return {
        "id": ms.id,
        "title": ms.title,
        "target_date": str(ms.target_date) if ms.target_date else None,
        "status": ms.status,
        "roadmap_id": ms.roadmap_id,
        "tasks": [{"id": t.id, "title": t.title, "status": t.status, "assignee_id": t.assignee_id} for t in tasks],
        "releases": [{"id": r.id, "version": r.version, "status": r.status, "target_date": r.target_date} for r in releases],
        "backlog_items_count": len(backlog_items),
        "backlog_items_done": len([b for b in backlog_items if b.status == "Done"]),
    }


@router.put("/milestones/{milestone_id}", response_model=MilestoneResponse)
def update_milestone(milestone_id: int, ms_update: MilestoneUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Update a milestone (used by the milestone edit modal in the UI)."""
    ms = tenant_scoped(db, Milestone, current_tenant.id).filter(Milestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")
    for field, val in ms_update.model_dump(exclude_unset=True).items():
        setattr(ms, field, val)
    db.commit()
    db.refresh(ms)
    return ms


@router.delete("/milestones/{milestone_id}", status_code=204)
def delete_milestone(milestone_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """Delete a milestone."""
    ms = tenant_scoped(db, Milestone, current_tenant.id).filter(Milestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")
    db.delete(ms)
    db.commit()


# ===== Traceability =====
@router.get("/projects/{project_id}/traceability")
def get_traceability_matrix(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Return the full traceability chain: Vision → KPIs → Milestones → Releases → Backlog Items."""
    tid = current_tenant.id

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

    # Roadmaps + Milestones (each milestone carries its releases — the
    # Roadmap list's "releases vX.Y (Phase)" line and the chain card's
    # releases-without-milestone gap read from here)
    releases_all = tenant_scoped(db, Release, tid).filter(Release.project_id == project_id).all()
    milestone_releases = {}
    for rel in releases_all:
        if rel.milestone_id:
            milestone_releases.setdefault(rel.milestone_id, []).append(rel)
    roadmaps = tenant_scoped(db, Roadmap, tid).filter(Roadmap.project_id == project_id).all()
    roadmap_data = []
    for rm in roadmaps:
        milestones = tenant_scoped(db, Milestone, tid).filter(Milestone.roadmap_id == rm.id).all()
        roadmap_data.append({
            "id": rm.id,
            "title": rm.title,
            "milestones": [{
                "id": m.id, "title": m.title,
                "target_date": str(m.target_date) if m.target_date else None,
                "status": m.status,
                "releases": [{
                    "id": rel.id, "version": rel.version, "name": rel.name,
                    "status": rel.status,
                } for rel in milestone_releases.get(m.id, [])],
            } for m in milestones],
        })

    # Releases (with linked backlog items)
    from app.models.release import ReleaseItem
    releases = tenant_scoped(db, Release, tid).filter(Release.project_id == project_id).all()
    release_data = []
    for rel in releases:
        rel_items = tenant_scoped(db, ReleaseItem, tid).filter(ReleaseItem.release_id == rel.id).all()
        item_ids = [ri.backlog_item_id for ri in rel_items]
        linked_items = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.id.in_(item_ids)).all() if item_ids else []
        release_data.append({
            "id": rel.id,
            "version": rel.version,
            "name": rel.name,
            "status": rel.status,
            "target_date": str(rel.target_date) if rel.target_date else None,
            "items": [{"id": i.id, "title": i.title, "phase": i.current_phase, "status": i.status} for i in linked_items],
        })

    # All backlog items
    backlog_items = tenant_scoped(db, BacklogItem, tid).filter(BacklogItem.project_id == project_id).all()
    backlog_data = [{"id": i.id, "title": i.title, "phase": i.current_phase, "status": i.status, "priority": i.priority, "item_type": i.item_type, "has_criteria": bool(i.acceptance_criteria)} for i in backlog_items]

    unlinked_backlog = [
        {"id": i.id, "title": i.title} for i in backlog_items if not i.kpi_id
    ]
    unlinked_releases = [
        {"id": rel.id, "version": rel.version} for rel in releases_all if not rel.milestone_id
    ]
    return {
        "vision": vision_data,
        "kpis": kpi_data,
        "roadmaps": roadmap_data,
        "releases": release_data,
        "backlog_items": backlog_data,
        "unlinked_backlog": unlinked_backlog,
        "unlinked_releases": unlinked_releases,
    }


# ===== KPI Coverage =====
@router.get("/projects/{project_id}/coverage")
def get_project_coverage(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Both-direction KPI coverage: KPI → its work, item → its KPI (orphans).

    The share of KPIs with at least one linked backlog item (null when the
    project has no KPIs), each KPI's work block, the orphan items with
    kpi_id NULL, and the KPIs that have no work beneath them.
    """
    if not tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first():
        raise HTTPException(status_code=404, detail="Project not found")
    from app.services.coverage import compute_coverage
    return compute_coverage(db, current_tenant.id, project_id)
