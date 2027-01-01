"""Release CRUD & lifecycle routes — the core REST surface of the releases family.

Extracted from app/routers/releases.py (the route bodies are a VERBATIM move —
same paths, methods, status codes, response models and dependency wiring):
- project release CRUD (create/list/detail/update/delete) + the gate-path
  advance route
- the release item links (add/remove backlog items)
- the drift radar + next-version reads

Included by the app/routers/releases.py aggregator in the original
registration order. Gate helpers live in release_gates.py, the release docs
in release_docs.py, the sign-off PDF in release_signoff.py.
"""
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalChecklistItem, ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.form_template import FormInstance, FormTemplate
from app.models.milestone import Milestone
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.tenant import Tenant
from app.models.user import User
from app.routers.release_gates import _compute_phase_gates
from app.schemas.release import ReleaseCreate, ReleaseResponse, ReleaseUpdate
from app.services.client_gate import require_client_acceptance
from app.services.lifecycle import (
    RELEASE_LIFECYCLE_SOFTWARE,
    SOFTWARE_FAMILY_TYPES,
    _release_ladder_key,
    get_effective_lifecycle,
    release_done_phases,
    release_lifecycle,
)
from app.services.notifications import log_activity
from app.services.release_machine import advance_release_phase
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api", tags=["releases"])

# Cancelled is a terminal status, not a phase in the progress bar
CANCELLED = "Cancelled"

# The V-cycle phase tuples and the phase-gate table moved to
# app/services/lifecycle.py (RELEASE_LIFECYCLE_SOFTWARE / the release-gate
# data) — the ONE release-stage ladder + gate source, shared with the
# advance machine. The fixed palette cycled by ladder index below colors
# the non-software ladders (the software family keeps its authored colors).
_CYCLE_COLORS = ["brand", "blue", "amber", "violet", "orange", "emerald", "teal"]


@router.post("/projects/{project_id}/releases", response_model=ReleaseResponse, status_code=201)
def create_release(
    project_id: int,
    release: ReleaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create a new release for a project."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    # The release starts at S1 of its project's ladder (BA FR-R1): software
    # "Planning" (byte-identical to the model default), other ladders their
    # first release stage.
    ladder = release_lifecycle(db, current_tenant.id, getattr(project, "project_type", None))
    db_release = Release(
        tenant_id=current_tenant.id,
        project_id=project_id,
        created_by=current_user.id,
        status=ladder["stages"][0],
        **release.model_dump(),
    )
    db.add(db_release)
    db.flush()  # assign the ID before the audit write

    log_activity(db, current_user.id, current_user.name, project_id,
                 "release", db_release.id, "created",
                 f"Created release {db_release.version} — {db_release.name}")

    # Single atomic commit: the release and its audit trail together.
    # log_activity/append_artifact only flush — a write left after the only
    # commit rolls back when the request session closes (live-only failure).
    db.commit()
    db.refresh(db_release)

    return db_release


@router.get("/projects/{project_id}/releases", response_model=list[ReleaseResponse])
def list_releases(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all releases for a project."""
    return tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == project_id).order_by(Release.created_at.desc()).all()


@router.get("/releases/{release_id}", response_model=dict)
def get_release(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Get release detail with linked backlog items, forms, approvals, milestone, and progress."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    # The resolved ladder drives every computed field below (v_cycle_index,
    # progress, next_phase, done-detection, phase gates) — one source, the
    # effective lifecycle.
    project = db.query(Project).filter(Project.id == release.project_id).first()
    project_type = getattr(project, "project_type", None)
    ladder = release_lifecycle(db, current_tenant.id, project_type)
    eff = get_effective_lifecycle(db, current_tenant.id, project_type)
    stages = ladder["stages"]

    # Backlog items — done is the template-derived display set
    items = []
    done_phases = release_done_phases(db, current_tenant.id, project_type)
    for ri in release.items:
        bi = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == ri.backlog_item_id).first()
        if bi:
            items.append({
                "id": bi.id, "title": bi.title, "description": bi.description,
                "current_phase": bi.current_phase, "status": bi.status,
                "priority": bi.priority, "kpi_id": bi.kpi_id,
                "item_type": bi.item_type, "added_at": ri.added_at,
                "is_done": bi.current_phase in done_phases,
            })

    total_items = len(items)
    completed_items = len([i for i in items if i["is_done"]])

    # Milestone
    milestone = None
    if release.milestone_id:
        ms = db.query(Milestone).filter(Milestone.id == release.milestone_id).first()
        if ms:
            milestone = {
                "id": ms.id, "title": ms.title,
                "target_date": str(ms.target_date) if ms.target_date else None,
                "status": ms.status,
            }

    # Forms (linked to this project)
    forms = []
    form_instances = db.query(FormInstance).filter(FormInstance.project_id == release.project_id).all()
    for fi in form_instances:
        # Get template name and form_type
        template = db.query(FormTemplate).filter(FormTemplate.id == fi.template_id).first()
        forms.append({
            "id": fi.id, "template_id": fi.template_id,
            "status": fi.status, "created_by": fi.created_by,
            "name": template.name if template else f"Form #{fi.id}",
            "form_type": template.form_type if template else "",
        })

    # Approvals (for this project, type=release, linked to THIS release)
    approvals = []
    approval_requests = tenant_scoped(db, ApprovalRequest, current_tenant.id).filter(
        ApprovalRequest.project_id == release.project_id,
        ApprovalRequest.request_type == "release",
        ApprovalRequest.release_id == release_id,
    ).all()
    pending_approval = None
    for ar in approval_requests:
        steps = db.query(ApprovalStep).filter(ApprovalStep.request_id == ar.id).order_by(ApprovalStep.step_order).all()
        current_step = None
        approver_name = None
        decided_at = None
        decided_comment = None
        approved_role = None
        for s in steps:
            if s.status == "Pending":
                current_step = {"role_name": s.role_name, "step_order": s.step_order, "id": s.id}
            # Show approver name for both approved and pending steps
            if s.approver_id:
                approver_user = db.query(User).filter(User.id == s.approver_id).first()
                approver_name = approver_user.name if approver_user else s.role_name
                if s.status == "Approved":
                    decided_at = str(s.decided_at) if s.decided_at else None
                    decided_comment = s.comment
                    approved_role = s.role_name
        approval_data = {
            "id": ar.id, "title": ar.title, "status": ar.status,
            "target_phase": ar.target_phase,
            "total_steps": len(steps),
            "approved_steps": len([s for s in steps if s.status == "Approved"]),
            "current_step": current_step,
            "approver_name": approver_name,
            "decided_at": decided_at,
            "decided_comment": decided_comment,
            "approved_role": approved_role,
            # Gate checklist (Phase 4 Batch 2, handoff 23): readiness items are
            # blocking — approve unlocks when each is verified (server rule).
            "checklist": [
                {
                    "id": ci.id, "text": ci.text, "source": ci.source,
                    "verified": ci.verified, "evidence_url": ci.evidence_url,
                    "verified_by_name": (
                        db.query(User).filter(User.id == ci.verified_by).first().name
                        if ci.verified_by else None
                    ),
                }
                for ci in tenant_scoped(db, ApprovalChecklistItem, current_tenant.id).filter(
                    ApprovalChecklistItem.request_id == ar.id
                ).all()
            ],
        }
        approvals.append(approval_data)
        if ar.status == "Pending" and not pending_approval:
            pending_approval = approval_data

    # V-cycle progress — ladder indexes
    v_cycle_index = stages.index(release.status) if release.status in stages else -1
    v_cycle_progress = round((v_cycle_index / (len(stages) - 1)) * 100) if v_cycle_index >= 0 and len(stages) > 1 else 0

    # Phase actions — what the user can do next
    next_phase = None
    if v_cycle_index >= 0 and v_cycle_index < len(stages) - 1:  # not at final stage
        next_phase = stages[v_cycle_index + 1]

    # v_cycle payload: the software family keeps its authored V-cycle tuples
    # (byte-identical); other ladders default the description to the stage
    # name and cycle a fixed palette by index.
    key = _release_ladder_key(project_type)
    if ladder["source"] == "builtin" and key in SOFTWARE_FAMILY_TYPES:
        v_cycle = [{"phase": p, "description": d, "color": c} for p, d, c in RELEASE_LIFECYCLE_SOFTWARE]
    else:
        v_cycle = [
            {"phase": s, "description": s, "color": _CYCLE_COLORS[i % len(_CYCLE_COLORS)]}
            for i, s in enumerate(stages)
        ]

    # Scope freeze (Phase 4 Revision B, handoff 23): links stamped after the
    # freeze are the unplanned items the card flags before UAT. Links with no
    # added_at predate the column — planned by definition.
    frozen_by_name = None
    if release.scope_frozen_by:
        fu = db.query(User).filter(User.id == release.scope_frozen_by).first()
        frozen_by_name = fu.name if fu else None
    frozen_at = release.scope_frozen_at
    if frozen_at:
        unplanned = [i for i in items if i.get("added_at") and str(i["added_at"]) > str(frozen_at)]
    else:
        unplanned = []
    scope = {
        "frozen_at": frozen_at,
        "frozen_by_name": frozen_by_name,
        "planned_count": total_items - len(unplanned),
        "unplanned": unplanned,
        "delivering_exactly": frozen_at is not None and len(unplanned) == 0,
    }

    return {
        "id": release.id,
        "project_id": release.project_id,
        "version": release.version,
        "name": release.name,
        "description": release.description,
        "status": release.status,
        "target_date": release.target_date,
        "release_date": release.release_date,
        "release_notes": release.release_notes,
        "milestone_id": release.milestone_id,
        "milestone": milestone,
        "created_by": release.created_by,
        "scope": scope,
        "items": items,
        "total_items": total_items,
        "completed_items": completed_items,
        "progress_pct": round((completed_items / total_items * 100) if total_items > 0 else 0),
        "v_cycle_index": v_cycle_index,
        "v_cycle_progress": v_cycle_progress,
        "next_phase": next_phase,
        "forms": forms,
        "approvals": approvals,
        "v_cycle": v_cycle,
        "phase_gates": _compute_phase_gates(release, items, v_cycle_index, ladder, eff),
        "pending_approval": pending_approval,
    }


@router.put("/releases/{release_id}", response_model=ReleaseResponse)
def update_release(
    release_id: int,
    update: ReleaseUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Update a release."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    updates = update.model_dump(exclude_unset=True)

    # §3.7 — direct status PUTs restricted (the gate bypass is closed):
    # a forward move skips a gate, so it is refused; Cancelled stays allowed
    # (terminal, outside the gate path); in-ladder backward/same-stage writes
    # land (re-plan, rollback, legacy import). All other fields unchanged.
    if "status" in updates and updates["status"] != CANCELLED:
        new_status = updates["status"]
        project = db.query(Project).filter(Project.id == release.project_id).first()
        project_type = getattr(project, "project_type", None)
        stages = release_lifecycle(db, current_tenant.id, project_type)["stages"]
        if new_status not in stages:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown status: {new_status}. Valid stages: {', '.join(stages)}",
            )
        if release.status in stages and stages.index(new_status) > stages.index(release.status):
            raise HTTPException(
                status_code=400,
                detail="Status changes only through the gate path: POST /api/releases/{id}/advance",
            )
        # Cancelling and then re-opening at a later stage gets past the check above.
        require_client_acceptance(db, release, new_status)

    for field, val in updates.items():
        setattr(release, field, val)
    db.commit()
    db.refresh(release)
    return release


@router.post("/releases/{release_id}/advance", response_model=dict)
def advance_phase(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Request advancement to the next V-cycle phase.

    The machine lives once in app/services/release_machine.py (Rethink v2 F1)
    — this router path parses the request (tenant-scoped fetch + 404) and
    delegates; the response shape, status codes and error strings are
    byte-identical to the pre-extraction router.
    """
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    return advance_release_phase(db, current_tenant, current_user, release)


@router.post("/releases/{release_id}/freeze-scope", response_model=dict)
def freeze_scope(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Freeze the Scope (handoff 23): stamp scope_frozen_at/by. Links newer
    than the stamp are the unplanned items the Scope card flags before UAT.
    Re-freezing re-stamps — the snapshot is always 'now' with the current
    items."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    release.scope_frozen_at = datetime.now(UTC).isoformat()
    release.scope_frozen_by = current_user.id
    db.commit()
    count = db.query(ReleaseItem).filter(ReleaseItem.release_id == release.id).count()
    return {
        "message": "Scope frozen",
        "frozen_at": release.scope_frozen_at,
        "frozen_by": current_user.name,
        "items": count,
    }


@router.post("/releases/{release_id}/send-back", response_model=dict)
def send_back(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Send the release back one stage on its ladder (handoff 23's Send back
    verb — rework before the gate). Status changes only through this path:
    the PUT /releases route refuses status edits (see update_release)."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    project = db.query(Project).filter(Project.id == release.project_id).first()
    ladder = release_lifecycle(db, current_tenant.id, getattr(project, "project_type", None))
    stages = ladder["stages"]
    idx = stages.index(release.status) if release.status in stages else -1
    if idx <= 0:
        raise HTTPException(status_code=400, detail="Already at the first stage")
    release.status = stages[idx - 1]
    db.commit()
    return {"message": f"Sent back to {release.status}", "status": release.status}


@router.delete("/releases/{release_id}", status_code=204)
def delete_release(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Delete a release."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    db.delete(release)
    db.commit()


@router.post("/releases/{release_id}/items/{backlog_item_id}", status_code=201)
def add_item_to_release(
    release_id: int,
    backlog_item_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Link a backlog item to a release."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    item = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == backlog_item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Backlog item not found")
    existing = db.query(ReleaseItem).filter(
        ReleaseItem.release_id == release_id,
        ReleaseItem.backlog_item_id == backlog_item_id,
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Item already in this release")
    ri = ReleaseItem(release_id=release_id, backlog_item_id=backlog_item_id, tenant_id=current_tenant.id,
                     added_at=datetime.now(UTC).isoformat())
    db.add(ri)
    db.commit()
    return {"message": "Item added to release"}


@router.delete("/releases/{release_id}/items/{backlog_item_id}", status_code=204)
def remove_item_from_release(
    release_id: int,
    backlog_item_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Remove a backlog item from a release."""
    ri = db.query(ReleaseItem).filter(
        ReleaseItem.release_id == release_id,
        ReleaseItem.backlog_item_id == backlog_item_id,
    ).first()
    if not ri:
        raise HTTPException(status_code=404, detail="Item not in this release")
    db.delete(ri)
    db.commit()


@router.get("/projects/{project_id}/releases/drift")
def release_drift_radar(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Drift Radar (Rethink §3 #3) for one project's in-flight releases.

    Deterministic compute (app/services/grounding.py drift_radar, consuming
    schedule.py's project_schedule): per in-flight release — target vs
    planned-finish drift + the critical-path items causing it + one
    rules-based suggested move. Surfaces on the release view, not on request.
    """
    from app.services.grounding import drift_radar

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return drift_radar(db, current_tenant, [project.id])


@router.get("/projects/{project_id}/releases/next-version")
def get_next_version(
    project_id: int,
    bump: str = "minor",  # "major", "minor", or "patch"
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Suggest the next SemVer version for a project based on existing releases.

    Rules (from Versioning & Release Cadence v1.2):
    - MAJOR: breaking changes / new platform (1.x → 2.0.0)
    - MINOR: new features, monthly release train (1.0.0 → 1.1.0)
    - PATCH: hotfixes, bug fixes (1.0.0 → 1.0.1)

    If project has version_prefix (e.g. "1.0"), the first release is 1.0.0.
    """
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    releases = tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == project_id).all()

    if not releases:
        # First release — use version_prefix if set, otherwise 1.0.0
        if project.version_prefix:
            parts = project.version_prefix.split(".")
            major = int(parts[0]) if len(parts) > 0 else 1
            minor = int(parts[1]) if len(parts) > 1 else 0
            return {"version": f"{major}.{minor}.0", "bump": "initial", "previous": None}

        return {"version": "1.0.0", "bump": "initial", "previous": None}

    # Find the highest existing version
    def parse_version(v):
        try:
            parts = v.split(".")
            return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0, int(parts[2]) if len(parts) > 2 else 0)
        except (ValueError, IndexError):
            return (0, 0, 0)

    latest = max(releases, key=lambda r: parse_version(r.version))
    major, minor, patch = parse_version(latest.version)

    if bump == "major":
        major += 1
        minor = 0
        patch = 0
    elif bump == "patch":
        patch += 1
    else:  # minor (default)
        minor += 1
        patch = 0

    return {"version": f"{major}.{minor}.{patch}", "bump": bump, "previous": latest.version}
