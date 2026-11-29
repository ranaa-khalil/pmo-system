"""Release API router — dynamic-ladder release management with full detail."""
import logging
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.form_template import FormInstance, FormTemplate
from app.models.milestone import Milestone
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.role import Role
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.release import ReleaseCreate, ReleaseResponse, ReleaseUpdate
from app.services.lifecycle import (
    RELEASE_LIFECYCLE_SOFTWARE,
    SOFTWARE_FAMILY_TYPES,
    _release_ladder_key,
    get_effective_lifecycle,
    release_done_phases,
    release_gate,
    release_lifecycle,
    release_sync_done_phases,
)
from app.services.notifications import log_activity
from app.services.release_machine import advance_release_phase
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant, resolve_tenant_for_user

router = APIRouter(prefix="/api", tags=["releases"])

# Cancelled is a terminal status, not a phase in the progress bar
CANCELLED = "Cancelled"

# The V-cycle phase tuples and the phase-gate table moved to
# app/services/lifecycle.py (RELEASE_LIFECYCLE_SOFTWARE / the release-gate
# data) — the ONE release-stage ladder + gate source, shared with the
# advance machine. The fixed palette cycled by ladder index below colors
# the non-software ladders (the software family keeps its authored colors).
_CYCLE_COLORS = ["brand", "blue", "amber", "violet", "orange", "emerald", "teal"]


def _compute_phase_gates(release, items, v_cycle_index, ladder, eff):
    """Compute phase gate checklist status based on actual release data.

    Ladder-aware (the dynamic release lifecycle): gates map to the release's
    RESOLVED ladder stages — every non-terminal stage carries a gate
    (release_gate), and the checklist evaluation walks ladder indexes.
    Each checklist item is evaluated against the real state of the release
    and its linked backlog items; template checklists whose items match no
    heuristic render unchecked until the gate is reached — the approval step
    is the gate, the checkbox is the display.
    """

    # Item stats
    total_items = len(items)
    done_items = len([i for i in items if i.get("is_done")])
    has_items = total_items > 0
    has_release_notes = bool(release.release_notes)

    # Check how many items are past each phase
    items_past_testing = len([i for i in items if i.get("current_phase") in ("Ready for UAT", "UAT", "Pre-Release", "Release", "Post-Release", "Retrospective")])
    items_in_or_past_testing = len([i for i in items if i.get("current_phase") in ("Testing", "Ready for UAT", "UAT", "Pre-Release", "Release", "Post-Release", "Retrospective")])
    # Past DEVELOPMENT is its own bucket — an item qualifies when it has left
    # the Development phase (Testing or later), or when the item is Done: a
    # Done item is developed regardless of where its phase pointer sits (it
    # can be marked Done without ever advancing through the item machine).
    # It is NOT the Testing bucket (items_in_or_past_testing) — that one also
    # gates the Testing checklist below.
    items_past_development = len([i for i in items if i.get("is_done") or i.get("current_phase") in ("Testing", "Ready for UAT", "UAT", "Pre-Release", "Release", "Post-Release", "Retrospective")])

    # Phase index helpers — ladder indexes, not a hardcoded V-cycle
    stages = ladder["stages"]
    current_idx = v_cycle_index

    def phase_reached(phase_name):
        """True if the release has passed this gate (moved beyond this phase)."""
        idx = stages.index(phase_name) if phase_name in stages else -1
        return current_idx > idx

    gates = []
    for stage in stages[:-1]:  # the terminal stage carries no gate
        role, desc, checklist = release_gate(stage, eff)
        gate_reached = phase_reached(stage)

        # Compute checked status for each checklist item
        checked_items = []
        for item_text in checklist:
            checked = _is_checklist_item_satisfied(
                item_text, stage, gate_reached, has_items, total_items,
                done_items, items_past_testing, items_in_or_past_testing,
                items_past_development, has_release_notes, release, stages
            )
            checked_items.append({"text": item_text, "checked": checked})

        gates.append({
            "phase": stage,
            "role": role,
            "description": desc,
            "checklist": checked_items,
            "reached": gate_reached,
        })
    return gates


def _is_checklist_item_satisfied(item_text, phase, gate_reached, has_items,
                                  total_items, done_items, items_past_testing,
                                  items_in_or_past_testing, items_past_development,
                                  has_release_notes, release, stages):
    """Determine if a specific checklist item is satisfied based on release data."""
    text = item_text.lower()

    # If the gate has been reached (release passed this phase), all items are checked
    if gate_reached:
        return True

    def stage_passed(stage_name):
        """True if the release sits beyond `stage_name` on its ladder."""
        current_idx = stages.index(release.status) if release.status in stages else -1
        target_idx = stages.index(stage_name) if stage_name in stages else -1
        return current_idx > target_idx

    # Otherwise, check specific conditions based on the item text
    # Planning gate
    if "backlog items selected" in text:
        return has_items
    if "requirements reviewed" in text:
        return has_items and total_items > 0
    if "scope and priority" in text:
        return has_items

    # In Progress gate
    if "all features developed" in text:
        return total_items > 0 and items_past_development == total_items
    if "unit tests passing" in text:
        return total_items > 0 and items_past_development == total_items
    if "technical debt logged" in text:
        return total_items > 0 and items_past_development >= total_items * 0.5
    if "branch merged" in text:
        return total_items > 0 and items_past_development == total_items

    # Testing gate
    if "integration testing" in text or "sit" in text:
        return total_items > 0 and items_in_or_past_testing == total_items
    if "critical defects resolved" in text:
        return total_items > 0 and items_in_or_past_testing >= total_items * 0.5
    if "regression tests" in text:
        return total_items > 0 and items_in_or_past_testing == total_items
    if "test report" in text:
        return total_items > 0 and items_in_or_past_testing == total_items

    # UAT gate
    if "uat scenarios" in text:
        return stage_passed("UAT")
    if "must-fix defects" in text:
        return stage_passed("UAT")
    if "business sign-off" in text:
        return stage_passed("UAT")
    if "no critical" in text:
        return stage_passed("UAT")

    # Pre-Release gate
    if "release notes" in text:
        return has_release_notes
    if "deployment runbook" in text:
        return stage_passed("Pre-Release")
    if "rollback plan" in text:
        return stage_passed("Pre-Release")
    if "db migrations" in text:
        return stage_passed("Pre-Release")
    if "monitoring and alerts" in text:
        return stage_passed("Pre-Release")

    # Released gate
    if "deployment to production" in text:
        return stage_passed("Released")
    if "smoke tests" in text:
        return stage_passed("Released")
    if "stakeholders notified" in text:
        return stage_passed("Released")
    if "post-release monitoring" in text:
        return stage_passed("Released")

    return False


def _sync_release_items_to_phase(db: Session, release: Release, phase: str):
    """When a release advances, update all linked backlog items to reflect
    the release-level phase (UAT, Pre-Release, Release, Post-Release, Retrospective).

    Also auto-generate the appropriate form for the new phase.
    """
    from app.models.backlog_item import BacklogItem
    from app.models.release import ReleaseItem

    items = db.query(BacklogItem).join(
        ReleaseItem, ReleaseItem.backlog_item_id == BacklogItem.id
    ).filter(ReleaseItem.release_id == release.id).all()

    # The done rule is template-derived (the dynamic release lifecycle):
    # the software family keeps today's verbatim tuple — items' status flips
    # Done no earlier than today — while other ladders use their own set.
    project = db.query(Project).filter(Project.id == release.project_id).first()
    project_type = getattr(project, "project_type", None)
    sync_done = release_sync_done_phases(db, release.tenant_id, project_type)
    new_status = "Done" if phase in sync_done else None

    for item in items:
        item.current_phase = phase
        if new_status:
            item.status = new_status
            # Actuals (Timeline P2): the release sync is where the software
            # family's items reach Done — the advance machine owns item-level
            # stamps, this is its release-level twin. Set-when-None.
            if item.actual_end_date is None:
                item.actual_end_date = datetime.now().date()

    db.commit()

    # Note: Sign-offs are handled by the approval system (the RACI release
    # gates — every stage transition auto-creates an approval request),
    # not by forms.


# Mapping: release phase → (form_type, form_name)
PHASE_FORM_MAP = {
    "UAT": ("uat_signoff", "UAT Sign-off Form"),
    "Pre-Release": ("deployment_checklist", "Deployment Checklist"),
    "Post-Release": ("retrospective", "Retrospective Form"),
}


def _auto_generate_form_for_phase(db: Session, release: Release, phase: str):
    """Auto-create a form instance when a release enters a phase that requires a form."""
    from app.models.form_template import FormInstance, FormTemplate

    form_info = PHASE_FORM_MAP.get(phase)
    if not form_info:
        return

    form_type, form_name = form_info

    # Check if a form of this type already exists for this release's project
    template = db.query(FormTemplate).filter(FormTemplate.form_type == form_type).first()
    if not template:
        # Create the template if it doesn't exist
        template = _get_or_create_form_template(db, form_type, form_name)
        if not template:
            return

    # Check if an instance already exists for this project + template
    existing = db.query(FormInstance).filter(
        FormInstance.template_id == template.id,
        FormInstance.project_id == release.project_id,
    ).first()
    if existing:
        return  # Already exists, don't duplicate

    # Create the form instance
    fi = FormInstance(
        template_id=template.id,
        project_id=release.project_id,
        status="Draft",
        created_by=release.created_by,
        data={},
    )
    db.add(fi)
    db.commit()
    print(f"  📝 Auto-generated form: {form_name} (phase: {phase})")


def _get_or_create_form_template(db: Session, form_type: str, form_name: str):
    """Get or create a form template for the given type."""
    from app.models.form_template import FormTemplate

    # Check existing
    existing = db.query(FormTemplate).filter(FormTemplate.form_type == form_type).first()
    if existing:
        return existing

    # Define field schemas for each form type
    SCHEMAS = {
        "uat_signoff": [
            {"name": "tester_name", "label": "Tester Name", "type": "text"},
            {"name": "test_cases_run", "label": "Test Cases Run", "type": "number"},
            {"name": "test_cases_passed", "label": "Test Cases Passed", "type": "number"},
            {"name": "defects_found", "label": "Defects Found", "type": "number"},
            {"name": "signoff_decision", "label": "Sign-off Decision", "type": "select", "options": ["Approved", "Rejected", "Conditional"]},
            {"name": "comments", "label": "Comments", "type": "textarea"},
        ],
        "deployment_checklist": [
            {"name": "code_review_complete", "label": "Code review complete", "type": "boolean"},
            {"name": "tests_passing", "label": "All tests passing", "type": "boolean"},
            {"name": "docs_updated", "label": "Documentation updated", "type": "boolean"},
            {"name": "security_scan", "label": "Security scan passed", "type": "boolean"},
            {"name": "stakeholder_signoff", "label": "Stakeholder sign-off received", "type": "boolean"},
            {"name": "db_migrations", "label": "DB migrations applied", "type": "boolean"},
            {"name": "rollback_plan", "label": "Rollback plan ready", "type": "boolean"},
        ],
        "retrospective": [
            {"name": "what_went_well", "label": "What went well", "type": "textarea"},
            {"name": "what_didnt", "label": "What didn't go well", "type": "textarea"},
            {"name": "improvements", "label": "Improvements for next release", "type": "textarea"},
            {"name": "action_items", "label": "Action items", "type": "textarea"},
        ],
    }

    schema = SCHEMAS.get(form_type, [])
    template = FormTemplate(
        name=form_name,
        form_type=form_type,
        description=f"Auto-generated for {form_type.replace('_', ' ')}",
        field_schema=schema,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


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
        for s in steps:
            if s.status == "Pending":
                current_step = {"role_name": s.role_name, "step_order": s.step_order, "id": s.id}
            # Show approver name for both approved and pending steps
            if s.approver_id:
                approver_user = db.query(User).filter(User.id == s.approver_id).first()
                approver_name = approver_user.name if approver_user else s.role_name
                if s.status == "Approved":
                    decided_at = str(s.decided_at) if s.decided_at else None
        approval_data = {
            "id": ar.id, "title": ar.title, "status": ar.status,
            "target_phase": ar.target_phase,
            "total_steps": len(steps),
            "approved_steps": len([s for s in steps if s.status == "Approved"]),
            "current_step": current_step,
            "approver_name": approver_name,
            "decided_at": decided_at,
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


def _release_readiness_signals(db: Session, tenant_id: int, release: Release) -> list[str]:
    """Computed readiness signals for ONE release — the gate's blocking items.

    Maps the same system computes the release_readiness bundle
    (app/services/grounding.py) serves the AI grounding: the at-risk reasons
    (target date passed), the incomplete bundled release items, and the
    plan-vs-target drift (schedule.py CPM). Each signal becomes a checklist
    item with source='readiness' that must be verified before the gate can
    be approved — so the gate decision consults computed readiness, not just
    prior-approval existence.

    Computed per release (not by calling the whole bundle) so the gate
    creation stays cheap and no project-level signal (e.g. "has a pending
    gate approval" — circular at gate-creation time) seeds noise.
    """
    from datetime import date

    from app.services.grounding import DONE_STATUSES
    from app.services.schedule import project_schedule

    signals: list[str] = []
    today = date.today()

    # 1. Target date passed — the at-risk reason from the readiness bundle.
    if release.target_date:
        try:
            target = (
                release.target_date
                if isinstance(release.target_date, date)
                else date.fromisoformat(str(release.target_date))
            )
            if target < today:
                signals.append(f"Release target date {release.target_date} has passed")
        except ValueError:
            pass

    # 2. Incomplete bundled items — the release_items section of the bundle
    # (a bundled item whose status is not in DONE_STATUSES).
    item_ids = [
        ri.backlog_item_id
        for ri in tenant_scoped(db, ReleaseItem, tenant_id).filter(
            ReleaseItem.release_id == release.id
        ).all()
    ]
    if item_ids:
        outstanding = [
            item for item in tenant_scoped(db, BacklogItem, tenant_id).filter(
                BacklogItem.id.in_(item_ids)
            ).all()
            if item.status not in DONE_STATUSES
        ]
        if outstanding:
            shown = ", ".join(f"'{item.title}'" for item in outstanding[:3])
            more = f" (+{len(outstanding) - 3} more)" if len(outstanding) > 3 else ""
            signals.append(
                f"{len(outstanding)} bundled release item(s) not complete: {shown}{more}"
            )

    # 3. Plan-vs-target drift — the release_drift section (schedule.py CPM).
    project = db.query(Project).filter(Project.id == release.project_id).first()
    gantt = project_schedule(db, release.project_id, tenant_id, getattr(project, "project_type", None))
    for row in gantt.get("releases", []):
        if row.get("id") == release.id and row.get("drift_days"):
            signals.append(f"Release is drifting {row['drift_days']} day(s) past plan")

    return signals


def _seed_gate_checklist(
    db: Session, tenant_id: int, approval: ApprovalRequest,
    release: Release, gate_checklist: list[str],
):
    """Seed the gate approval's verifiable checklist (gate-evidence P1).

    Called wherever a gate approval is created: items from the lifecycle
    template's checklist (source='lifecycle', advisory) and items from the
    computed release_readiness signals (source='readiness', blocking —
    approve_step 422s while any is unverified). Every checklist item is
    verifiable from system data; the approver records verification and may
    attach evidence via the checklist PATCH.
    """
    from app.models.approval import ApprovalChecklistItem

    items = [
        ApprovalChecklistItem(tenant_id=tenant_id, request_id=approval.id, text=text, source="lifecycle")
        for text in gate_checklist
    ]
    items += [
        ApprovalChecklistItem(tenant_id=tenant_id, request_id=approval.id, text=signal, source="readiness")
        for signal in _release_readiness_signals(db, tenant_id, release)
    ]
    if items:
        db.add_all(items)
        db.commit()


def _create_phase_approval(db: Session, release: Release, current_user: User, tenant_id: int = None):
    """Auto-create an approval request for the release's current stage gate-keeper.
    Returns {'id': approval_id, 'role': role_name} or None at the final stage.

    Ladder-aware: the next stage and the gate come from the release's
    RESOLVED ladder (release_lifecycle / release_gate) — every stage
    transition creates its RACI approval, gates are mandatory.

    The approval step is auto-assigned to the user who holds the gate-keeper
    role on this project (via RoleAssignment). If no user has the role,
    the step stays unassigned (role_name is set so it can be claimed later).
    """
    from app.services.lifecycle import release_gate, release_lifecycle

    project = db.query(Project).filter(Project.id == release.project_id).first()
    project_type = getattr(project, "project_type", None)
    ladder = release_lifecycle(db, tenant_id, project_type)
    stages = ladder["stages"]

    # Find the next stage
    if release.status not in stages:
        return None
    current_idx = stages.index(release.status)
    if current_idx >= len(stages) - 1:
        return None  # terminal stage — no gate
    next_phase = stages[current_idx + 1]

    eff = get_effective_lifecycle(db, tenant_id, project_type)
    gate_role, gate_desc, gate_checklist = release_gate(release.status, eff)

    # Find the user assigned to this role on this project
    from app.models.role import Role
    from app.models.role_assignment import RoleAssignment

    approver_id = None
    # Tenant-scoped: same-named RACI roles exist per tenant (the seed creates
    # each tenant's own rows) — a gate must never auto-assign another
    # tenant's Role row.
    role = tenant_scoped(db, Role, tenant_id or release.tenant_id).filter(
        Role.name == gate_role
    ).first()
    if role:
        assignment = db.query(RoleAssignment).filter(
            RoleAssignment.role_id == role.id,
            RoleAssignment.project_id == release.project_id,
        ).first()
        if assignment:
            approver_id = assignment.user_id

    approval = ApprovalRequest(
        tenant_id=tenant_id,
        project_id=release.project_id,
        title=f"Release {release.version}: {release.status} → {next_phase}",
        description=gate_desc + "\n\nChecklist:\n" + "\n".join(f"☐ {item}" for item in gate_checklist),
        request_type="release",
        requested_by=current_user.id,
        release_id=release.id,
        target_phase=next_phase,
    )
    db.add(approval)
    db.commit()
    db.refresh(approval)

    step = ApprovalStep(
        tenant_id=tenant_id,
        request_id=approval.id,
        step_order=1,
        role_name=gate_role,
        approver_id=approver_id,  # Auto-assigned to the user with this role
    )
    db.add(step)
    db.commit()

    # Gate-evidence P1: seed the verifiable checklist — lifecycle items
    # (advisory) + computed readiness signals (blocking).
    _seed_gate_checklist(db, tenant_id or release.tenant_id, approval, release, gate_checklist)

    return {"id": approval.id, "role": gate_role, "approver_id": approver_id}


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
    ri = ReleaseItem(release_id=release_id, backlog_item_id=backlog_item_id, tenant_id=current_tenant.id)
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


def _build_release_notes(release, project, items, milestone, prev_tag, db):
    """Build release notes matching Release_Notes_Template_v1.1.docx exactly."""
    from datetime import date

    # The done set is template-derived (the dynamic release lifecycle) —
    # the software family keeps today's verbatim list.
    done_phases = release_done_phases(db, release.tenant_id, getattr(project, "project_type", None))
    completed = [i for i in items if i.current_phase in done_phases]
    in_progress = [i for i in items if i.current_phase not in done_phases]

    # Determine release type from version
    ver_parts = release.version.lstrip("v").split(".")
    release_type = "Minor / Feature"
    if len(ver_parts) >= 3:
        try:
            patch = int(ver_parts[2])
            minor = int(ver_parts[1])
            major = int(ver_parts[0])
            if patch > 0:
                release_type = "Patch / Hotfix"
            elif minor == 0 and major > 0:
                release_type = "Major / Breaking"
        except (ValueError, IndexError):
            pass

    # Categorize items
    new_features = [i for i in completed if i.item_type and i.item_type.lower() in ("feature", "story", "user story")]
    enhancements = [i for i in completed if i.item_type and i.item_type.lower() in ("enhancement", "improvement", "task")]
    bug_fixes = [i for i in completed if i.item_type and i.item_type.lower() in ("bug", "defect", "fix")]
    # If no item_type set, use priority as fallback categorization
    if not new_features and not enhancements and not bug_fixes:
        new_features = [i for i in completed if i.priority in ("Critical", "High")]
        enhancements = [i for i in completed if i.priority == "Medium"]
        bug_fixes = [i for i in completed if i.priority == "Low"]

    today = release.release_date or date.today().isoformat()
    prepared_by = ""
    pm = db.query(User).filter(User.id == project.project_manager_id).first() if project.project_manager_id else None
    if pm:
        prepared_by = pm.name

    L = []  # lines

    # ── Header metadata ──────────────────────────────────────────────
    L.append(f"# {project.name}")
    L.append("## Release Notes")
    L.append("")
    L.append("| Field | Value |")
    L.append("|---|---|")
    L.append(f"| Product | {project.name} |")
    L.append(f"| Release Version | v{release.version.lstrip('v')} |")
    L.append(f"| Release Type | {release_type} |")
    L.append(f"| Release Date | {today} |")
    L.append("| Environment | Production |")
    L.append(f"| Git Tag / Image Tag | v{release.version.lstrip('v')} |")
    L.append(f"| Prepared By (PM) | {prepared_by or '—'} |")
    L.append(f"| Status | {release.status} |")
    L.append(f"| Release Cycle / Train | {today[:7]} monthly train |")
    L.append(f"| Previous Stable Tag | {prev_tag or '—'} |")
    L.append("")

    # ── 1. Release Summary ───────────────────────────────────────────
    L.append("## 1. Release Summary")
    if release.description:
        L.append(release.description)
    else:
        summary_parts = []
        if new_features:
            summary_parts.append(f"{len(new_features)} new feature(s)")
        if enhancements:
            summary_parts.append(f"{len(enhancements)} enhancement(s)")
        if bug_fixes:
            summary_parts.append(f"{len(bug_fixes)} bug fix(es)")
        if in_progress:
            summary_parts.append(f"{len(in_progress)} item(s) carried over")
        summary = ", ".join(summary_parts) if summary_parts else "No items in this release."
        L.append(f"This release delivers {summary}.")
    L.append("")

    # ── 2. New Features ──────────────────────────────────────────────
    L.append("## 2. New Features")
    L.append("Customer-visible new capabilities. Reference the BRD / story ID.")
    L.append("")
    L.append("| Ref / Story ID | Feature | User Impact |")
    L.append("|---|---|---|")
    if new_features:
        for item in new_features:
            impact = (item.description or "")[:100]
            L.append(f"| {item.id} | {item.title} | {impact} |")
    else:
        L.append("| — | No new features in this release | — |")
    L.append("")

    # ── 3. Enhancements & Improvements ───────────────────────────────
    L.append("## 3. Enhancements & Improvements")
    L.append("Changes to existing behaviour — performance, UX, usability.")
    L.append("")
    L.append("| Ref / Story ID | Enhancement | User Impact |")
    L.append("|---|---|---|")
    if enhancements:
        for item in enhancements:
            impact = (item.description or "")[:100]
            L.append(f"| {item.id} | {item.title} | {impact} |")
    else:
        L.append("| — | No enhancements in this release | — |")
    L.append("")

    # ── 4. Bug Fixes ─────────────────────────────────────────────────
    L.append("## 4. Bug Fixes")
    L.append("Defects resolved in this release. Severity: Critical / High / Medium / Low.")
    L.append("")
    L.append("| Ref / Bug ID | Description | Severity |")
    L.append("|---|---|---|")
    if bug_fixes:
        for item in bug_fixes:
            L.append(f"| {item.id} | {item.title} | {item.priority or 'Medium'} |")
    else:
        L.append("| — | No bug fixes in this release | — |")
    L.append("")

    # ── 5. Hotfixes Included ─────────────────────────────────────────
    hotfix_items = [i for i in completed if "hotfix" in (i.item_type or "").lower()]
    L.append("## 5. Hotfixes Included")
    L.append("Only if this release rolls up prior emergency hotfixes. Otherwise delete this section.")
    L.append("")
    if hotfix_items:
        L.append("| Hotfix Tag | Description | Original Incident |")
        L.append("|---|---|---|")
        for item in hotfix_items:
            L.append(f"| v{release.version.lstrip('v')} | {item.title} | {item.id} |")
    else:
        L.append("_No hotfixes rolled up in this release._")
    L.append("")

    # ── 6. Breaking Changes & Migration Notes ────────────────────────
    breaking = [i for i in completed if "breaking" in (i.item_type or "").lower() or "migration" in (item.description or "").lower()]
    L.append("## 6. Breaking Changes & Migration Notes")
    L.append("Anything that requires action from consumers/integrators, config changes, or data migration. State 'None' if not applicable.")
    L.append("")
    if breaking:
        for item in breaking:
            L.append(f"- **{item.title}**: {item.description or ''}")
    else:
        L.append("None.")
    L.append("")

    # ── 7. Known Issues & Limitations ────────────────────────────────
    known = in_progress  # items still in progress are known limitations
    L.append("## 7. Known Issues & Limitations")
    L.append("Known defects or limitations shipping with this release, with a workaround if one exists.")
    L.append("")
    L.append("| Ref | Known Issue | Workaround / Planned Fix |")
    L.append("|---|---|---|")
    if known:
        for item in known:
            L.append(f"| {item.id} | {item.title} — {item.current_phase} ({item.status}) | Targeted for next release |")
    else:
        L.append("| — | No known issues | — |")
    L.append("")

    # ── 8. Deployment Details ────────────────────────────────────────
    L.append("## 8. Deployment Details")
    L.append("Filled by DevOps at release time. These fields make the release traceable and rollback-ready.")
    L.append("")
    L.append("| Field | Value |")
    L.append("|---|---|")
    L.append(f"| Git Commit / SHA | {'—'} |")
    L.append(f"| Container Image Tag | {'—'} |")
    L.append(f"| ArgoCD App / Sync Status | {'—'} |")
    L.append(f"| Previous Stable Tag (rollback target) | {prev_tag or '—'} |")
    L.append("| Config / Secret Changes (Vault) | None |")
    L.append("| DB Migrations (reversible?) | None |")
    L.append("| Monitoring Dashboards | Prometheus / Sentry / Uptime |")
    L.append("")

    # ── 9. Rollback Reference ────────────────────────────────────────
    L.append("## 9. Rollback Reference")
    L.append("Link to the tested rollback script/plan for this release (SHIP repo).")
    L.append("")
    L.append(f"_Rollback runbook to be linked by DevOps at release time. Previous stable tag: {prev_tag or '—'}._")
    L.append("")

    # ── 10. Sign-Offs ────────────────────────────────────────────────
    L.append("## 10. Sign-Offs")
    L.append("Aligned to the RACI gates. All four must be captured before a Production release is marked Released.")
    L.append("")
    L.append("| Role | Name | Date / Approval |")
    L.append("|---|---|---|")
    signoffs = _get_signoffs(release, db)
    for s in signoffs:
        status_icon = "✅" if s["status"] == "Approved" else "⏳"
        L.append(f"| {s['role']} | {s['name']} | {status_icon} {s['date']} |")
    L.append("")
    L.append("---")
    L.append("*Document version: Release Notes Template v1.1 · aligned to Release Process v3.4, Versioning & Release Cadence v1.2*")

    return "\n".join(L)


@router.post("/releases/{release_id}/generate-notes", response_model=dict)
def generate_release_notes(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Auto-generate structured release notes matching Release_Notes_Template_v1.1.docx."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Gather backlog items
    items = []
    for ri in release.items:
        bi = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == ri.backlog_item_id).first()
        if bi:
            items.append(bi)

    # Milestone
    milestone = None
    if release.milestone_id:
        ms = db.query(Milestone).filter(Milestone.id == release.milestone_id).first()
        if ms:
            milestone = {"id": ms.id, "title": ms.title, "target_date": str(ms.target_date) if ms.target_date else None}

    # Find previous stable tag
    all_releases = tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == release.project_id).all()
    prev_tag = None
    def parse_version(v):
        try:
            parts = v.lstrip("v").split(".")
            return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0, int(parts[2]) if len(parts) > 2 else 0)
        except (ValueError, IndexError):
            return (0, 0, 0)
    released = [r for r in all_releases if r.status == "Released" and r.id != release.id]
    if released:
        prev_tag = f"v{max(released, key=lambda r: parse_version(r.version)).version.lstrip('v')}"

    notes = _build_release_notes(release, project, items, milestone, prev_tag, db)
    release.release_notes = notes
    db.commit()

    done_phases = release_done_phases(db, current_tenant.id, getattr(project, "project_type", None))
    completed = len([i for i in items if i.current_phase in done_phases])
    return {"release_notes": notes, "total_items": len(items), "completed": completed}


def _get_signoffs(release, db):
    """Collect sign-off data from actual approval records for this release.

    Maps the V-cycle phase gate approvals to the 4 sign-off roles in the template:
    - QA Lead (QA sign-off)        ← Testing gate
    - Product Manager (UAT sign-off) ← UAT gate
    - Tech Lead (version/tag)       ← In Progress / Pre-Release gate
    - DevOps Lead (deployment)      ← Released gate
    """
    # Template sign-off roles (in order) — aligned to RACI Matrix v2.3
    signoff_roles = [
        ("QA Lead (QA sign-off)", "QA Lead"),
        ("Product Manager (UAT sign-off)", "Product Manager"),
        ("Tech Lead (version/tag)", "Tech Lead"),
        ("DevOps Lead (deployment)", "DevOps Lead"),
    ]

    # Fetch all approval steps for this release
    approval_requests = db.query(ApprovalRequest).filter(
        ApprovalRequest.release_id == release.id,
    ).all()

    # Build a map: role_name → (approver_name, date, status)
    approval_map = {}
    for ar in approval_requests:
        steps = db.query(ApprovalStep).filter(
            ApprovalStep.request_id == ar.id,
        ).order_by(ApprovalStep.step_order).all()
        for s in steps:
            approver_name = "—"
            if s.approver_id:
                u = db.query(User).filter(User.id == s.approver_id).first()
                if u:
                    approver_name = u.name
            # Only record approved steps, prefer the latest
            if s.status == "Approved":
                key = s.role_name
                approval_map[key] = (approver_name, s.decided_at or "—", "Approved")

    # Build the sign-off rows
    result = []
    for template_role, gate_role in signoff_roles:
        if gate_role in approval_map:
            name, date_str, status = approval_map[gate_role]
            # Clean up date format
            if date_str and date_str != "—":
                # Try to format nicely
                try:
                    from datetime import datetime
                    dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
                    date_str = dt.strftime("%d-%b-%Y")
                except (ValueError, TypeError):
                    pass
            result.append({"role": template_role, "name": name, "date": date_str, "status": status})
        else:
            result.append({"role": template_role, "name": "—", "date": "—", "status": "Pending"})

    return result


def _build_docx(release, project, items, prev_tag, db):
    """Build a DOCX that matches Release_Notes_Template_v1.1.docx exactly."""
    from datetime import date, datetime
    from io import BytesIO

    from docx import Document
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    # The done set is template-derived (the dynamic release lifecycle) —
    # the software family keeps today's verbatim list.
    done_phases = release_done_phases(db, release.tenant_id, getattr(project, "project_type", None))
    completed = [i for i in items if i.current_phase in done_phases]
    in_progress = [i for i in items if i.current_phase not in done_phases]

    # Determine release type
    ver_parts = release.version.lstrip("v").split(".")
    release_type = "Minor / Feature"
    if len(ver_parts) >= 3:
        try:
            patch_n = int(ver_parts[2])
            minor_n = int(ver_parts[1])
            major_n = int(ver_parts[0])
            if patch_n > 0:
                release_type = "Patch / Hotfix"
            elif minor_n == 0 and major_n > 0:
                release_type = "Major / Breaking"
        except (ValueError, IndexError):
            pass

    # Categorize items
    new_features = [i for i in completed if i.item_type and i.item_type.lower() in ("feature", "story", "user story")]
    enhancements = [i for i in completed if i.item_type and i.item_type.lower() in ("enhancement", "improvement", "task")]
    bug_fixes = [i for i in completed if i.item_type and i.item_type.lower() in ("bug", "defect", "fix")]
    if not new_features and not enhancements and not bug_fixes:
        new_features = [i for i in completed if i.priority in ("Critical", "High")]
        enhancements = [i for i in completed if i.priority == "Medium"]
        bug_fixes = [i for i in completed if i.priority == "Low"]

    # Prepared by
    prepared_by = "—"
    if project.project_manager_id:
        pm = db.query(User).filter(User.id == project.project_manager_id).first()
        if pm:
            prepared_by = pm.name

    today = release.release_date or date.today().isoformat()
    try:
        dt = datetime.fromisoformat(today)
        today_fmt = dt.strftime("%d-%b-%Y")
    except (ValueError, TypeError):
        today_fmt = today

    # ── Create document ──────────────────────────────────────────────
    doc = Document()

    # Set margins
    for section in doc.sections:
        section.top_margin = Cm(2)
        section.bottom_margin = Cm(2)
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(2.5)

    # Set default font
    style = doc.styles['Normal']
    font = style.font
    font.name = 'Calibri'
    font.size = Pt(11)

    def _set_cell_shading(cell, color_hex):
        """Set cell background color."""
        shading = cell._element.get_or_add_tcPr()
        shd = shading.makeelement(qn('w:shd'), {
            qn('w:val'): 'clear',
            qn('w:color'): 'auto',
            qn('w:fill'): color_hex,
        })
        shading.append(shd)

    def _set_cell_text(cell, text, bold=False, size=10, color=None, italic=False):
        """Set cell text with formatting."""
        cell.text = ""
        p = cell.paragraphs[0]
        run = p.add_run(str(text) if text else "")
        run.bold = bold
        run.italic = italic
        run.font.size = Pt(size)
        run.font.name = 'Calibri'
        if color:
            run.font.color.rgb = RGBColor(*color)

    def _add_field_value_table(rows):
        """Add a 2-column field/value table like the template header."""
        table = doc.add_table(rows=len(rows), cols=2)
        table.style = 'Table Grid'
        table.alignment = WD_TABLE_ALIGNMENT.LEFT
        for idx, (field, value) in enumerate(rows):
            _set_cell_text(table.rows[idx].cells[0], field, bold=True, size=10, color=(0x4a, 0x55, 0x68))
            _set_cell_text(table.rows[idx].cells[1], value, size=10)
            _set_cell_shading(table.rows[idx].cells[0], 'F3F4F6')
        # Set column widths
        for row in table.rows:
            row.cells[0].width = Cm(5.5)
            row.cells[1].width = Cm(11)
        return table

    def _add_data_table(headers, rows, col_widths=None):
        """Add a data table with styled header row and optional grey example row."""
        table = doc.add_table(rows=1 + len(rows), cols=len(headers))
        table.style = 'Table Grid'
        # Header row
        for c_idx, h in enumerate(headers):
            _set_cell_text(table.rows[0].cells[c_idx], h, bold=True, size=9, color=(0xFF, 0xFF, 0xFF))
            _set_cell_shading(table.rows[0].cells[c_idx], '4F46E5')
        # Data rows
        for r_idx, row in enumerate(rows):
            for c_idx, val in enumerate(row):
                _set_cell_text(table.rows[r_idx + 1].cells[c_idx], val, size=9)
        # Column widths
        if col_widths:
            for row in table.rows:
                for c_idx, w in enumerate(col_widths):
                    if c_idx < len(row.cells):
                        row.cells[c_idx].width = Cm(w)
        return table

    # ── Title ────────────────────────────────────────────────────────
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title.add_run(project.name)
    run.bold = True
    run.font.size = Pt(20)
    run.font.color.rgb = RGBColor(0x4F, 0x46, 0xE5)

    subtitle = doc.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = subtitle.add_run("Release Notes")
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

    doc.add_paragraph("")

    # ── Header metadata table ────────────────────────────────────────
    header_rows = [
        ("Product", project.name),
        ("Release Version", f"v{release.version.lstrip('v')}"),
        ("Release Type", release_type),
        ("Release Date", today_fmt),
        ("Environment", "Production"),
        ("Git Tag / Image Tag", f"v{release.version.lstrip('v')}"),
        ("Prepared By (PM)", prepared_by),
        ("Status", release.status),
        ("Release Cycle / Train", f"{today[:7]} monthly train"),
        ("Previous Stable Tag", prev_tag or "—"),
    ]
    _add_field_value_table(header_rows)

    doc.add_paragraph("")

    # ── 1. Release Summary ───────────────────────────────────────────
    doc.add_heading("1. Release Summary", level=2)
    p = doc.add_paragraph()
    if release.description:
        p.add_run(release.description)
    else:
        parts = []
        if new_features: parts.append(f"{len(new_features)} new feature(s)")
        if enhancements: parts.append(f"{len(enhancements)} enhancement(s)")
        if bug_fixes: parts.append(f"{len(bug_fixes)} bug fix(es)")
        if in_progress: parts.append(f"{len(in_progress)} item(s) carried over")
        summary = ", ".join(parts) if parts else "No items in this release."
        p.add_run(f"This release delivers {summary}.")

    # ── 2. New Features ──────────────────────────────────────────────
    doc.add_heading("2. New Features", level=2)
    doc.add_paragraph("Customer-visible new capabilities. Reference the BRD / story ID.")
    if new_features:
        rows = [(str(i.id), i.title, (i.description or "")[:100]) for i in new_features]
    else:
        rows = [("—", "No new features in this release", "—")]
    _add_data_table(["Ref / Story ID", "Feature", "User Impact"], rows, col_widths=[3, 6, 7])

    # ── 3. Enhancements & Improvements ───────────────────────────────
    doc.add_heading("3. Enhancements & Improvements", level=2)
    doc.add_paragraph("Changes to existing behaviour — performance, UX, usability.")
    if enhancements:
        rows = [(str(i.id), i.title, (i.description or "")[:100]) for i in enhancements]
    else:
        rows = [("—", "No enhancements in this release", "—")]
    _add_data_table(["Ref / Story ID", "Enhancement", "User Impact"], rows, col_widths=[3, 6, 7])

    # ── 4. Bug Fixes ─────────────────────────────────────────────────
    doc.add_heading("4. Bug Fixes", level=2)
    doc.add_paragraph("Defects resolved in this release. Severity: Critical / High / Medium / Low.")
    if bug_fixes:
        rows = [(str(i.id), i.title, i.priority or "Medium") for i in bug_fixes]
    else:
        rows = [("—", "No bug fixes in this release", "—")]
    _add_data_table(["Ref / Bug ID", "Description", "Severity"], rows, col_widths=[3, 9, 4])

    # ── 5. Hotfixes Included ─────────────────────────────────────────
    hotfix_items = [i for i in completed if "hotfix" in (i.item_type or "").lower()]
    doc.add_heading("5. Hotfixes Included", level=2)
    doc.add_paragraph("Only if this release rolls up prior emergency hotfixes. Otherwise delete this section.")
    if hotfix_items:
        rows = [(f"v{release.version.lstrip('v')}", i.title, str(i.id)) for i in hotfix_items]
        _add_data_table(["Hotfix Tag", "Description", "Original Incident"], rows, col_widths=[3, 8, 5])
    else:
        p = doc.add_paragraph()
        run = p.add_run("No hotfixes rolled up in this release.")
        run.italic = True
        run.font.size = Pt(10)

    # ── 6. Breaking Changes & Migration Notes ────────────────────────
    doc.add_heading("6. Breaking Changes & Migration Notes", level=2)
    doc.add_paragraph("Anything that requires action from consumers/integrators, config changes, or data migration. State 'None' if not applicable.")
    breaking = [i for i in completed if "breaking" in (i.item_type or "").lower() or "migration" in (i.description or "").lower()]
    if breaking:
        for item in breaking:
            p = doc.add_paragraph(style='List Bullet')
            run = p.add_run(f"{item.title}: ")
            run.bold = True
            p.add_run(item.description or "")
    else:
        doc.add_paragraph("None.")

    # ── 7. Known Issues & Limitations ────────────────────────────────
    doc.add_heading("7. Known Issues & Limitations", level=2)
    doc.add_paragraph("Known defects or limitations shipping with this release, with a workaround if one exists.")
    if in_progress:
        rows = [(str(i.id), f"{i.title} — {i.current_phase} ({i.status})", "Targeted for next release") for i in in_progress]
    else:
        rows = [("—", "No known issues", "—")]
    _add_data_table(["Ref", "Known Issue", "Workaround / Planned Fix"], rows, col_widths=[2, 8, 6])

    # ── 8. Deployment Details ────────────────────────────────────────
    doc.add_heading("8. Deployment Details", level=2)
    doc.add_paragraph("Filled by DevOps at release time. These fields make the release traceable and rollback-ready.")
    deploy_rows = [
        ("Git Commit / SHA", "—"),
        ("Container Image Tag", "—"),
        ("ArgoCD App / Sync Status", "—"),
        ("Previous Stable Tag (rollback target)", prev_tag or "—"),
        ("Config / Secret Changes (Vault)", "None"),
        ("DB Migrations (reversible?)", "None"),
        ("Monitoring Dashboards", "Prometheus / Sentry / Uptime"),
    ]
    _add_field_value_table(deploy_rows)

    # ── 9. Rollback Reference ────────────────────────────────────────
    doc.add_heading("9. Rollback Reference", level=2)
    doc.add_paragraph("Link to the tested rollback script/plan for this release (SHIP repo).")
    p = doc.add_paragraph()
    run = p.add_run(f"Rollback runbook to be linked by DevOps at release time. Previous stable tag: {prev_tag or '—'}.")
    run.italic = True

    # ── 10. Sign-Offs ────────────────────────────────────────────────
    doc.add_heading("10. Sign-Offs", level=2)
    doc.add_paragraph("Aligned to the RACI gates. All four must be captured before a Production release is marked Released.")

    signoffs = _get_signoffs(release, db)
    signoff_rows = [(s["role"], s["name"], s["date"]) for s in signoffs]
    signoff_table = _add_data_table(["Role", "Name", "Date / Approval"], signoff_rows, col_widths=[6, 5, 5])
    # Color-code the status column — shade approved rows green, pending rows amber
    for r_idx, s in enumerate(signoffs):
        row = signoff_table.rows[r_idx + 1]
        if s["status"] == "Approved":
            _set_cell_shading(row.cells[2], 'D1FAE5')  # emerald-100
        else:
            _set_cell_shading(row.cells[2], 'FEF3C7')  # amber-100

    # ── Footer ───────────────────────────────────────────────────────
    doc.add_paragraph("")
    p = doc.add_paragraph()
    run = p.add_run("Document version: Release Notes Template v1.1  ·  aligned to Release Process v3.4, Versioning & Release Cadence v1.2")
    run.italic = True
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor(0x9C, 0xA3, 0xAF)

    # Save to BytesIO
    buf = BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf


@router.get("/releases/{release_id}/download-notes")
def download_release_notes(
    release_id: int,
    token: str = None,
    db: Session = Depends(get_db),
):
    """Download release notes as a DOCX file matching Release_Notes_Template_v1.1.docx."""
    # Authenticate via query param token (for window.open downloads)
    from app.dependencies import get_current_user
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    current_user = get_current_user(token, db)
    # window.open requests carry no Authorization header, so the tenant comes
    # from the token-derived user (same rules as the get_current_tenant
    # dependency, which would 401 before the route body ran).
    current_tenant = resolve_tenant_for_user(db, current_user)

    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    if not release.release_notes:
        raise HTTPException(status_code=400, detail="Generate release notes first")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Gather items
    items = []
    for ri in release.items:
        bi = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == ri.backlog_item_id).first()
        if bi:
            items.append(bi)

    # Find previous stable tag
    all_releases = tenant_scoped(db, Release, current_tenant.id).filter(Release.project_id == release.project_id).all()
    prev_tag = None
    def parse_version(v):
        try:
            parts = v.lstrip("v").split(".")
            return (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0, int(parts[2]) if len(parts) > 2 else 0)
        except (ValueError, IndexError):
            return (0, 0, 0)
    released = [r for r in all_releases if r.status == "Released" and r.id != release.id]
    if released:
        prev_tag = f"v{max(released, key=lambda r: parse_version(r.version)).version.lstrip('v')}"

    buf = _build_docx(release, project, items, prev_tag, db)

    from fastapi.responses import StreamingResponse
    filename = f"Release_Notes_v{release.version.lstrip('v')}_{project.name.replace(' ', '_')}.docx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@router.post("/releases/{release_id}/share", response_model=dict)
def share_release_notes(
    release_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Mark release notes as shared with project stakeholders."""
    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    if not release.release_notes:
        raise HTTPException(status_code=400, detail="Generate release notes first")

    # Get project stakeholders
    from app.models.stakeholder import Stakeholder
    stakeholders = tenant_scoped(db, Stakeholder, current_tenant.id).filter(Stakeholder.project_id == release.project_id).all()

    # Get assigned users (RACI roles)
    from app.models.role_assignment import RoleAssignment
    assignments = db.query(RoleAssignment).filter(RoleAssignment.project_id == release.project_id).all()

    shared_with = []
    for s in stakeholders:
        shared_with.append({"name": s.name, "role": s.role or "Stakeholder", "email": s.email or ""})
    for a in assignments:
        u = db.query(User).filter(User.id == a.user_id).first()
        role = db.query(Role).filter(Role.id == a.role_id).first() if hasattr(a, 'role_id') else None
        if u:
            role_name = role.name if role else (getattr(a, 'role_name', None) or "Team Member")
            shared_with.append({"name": u.name, "role": role_name, "email": u.email})

    return {
        "message": f"Release notes shared with {len(shared_with)} stakeholder(s)",
        "shared_with": shared_with,
        "release_version": release.version,
        "release_name": release.name,
    }


# ── Sign-off PDF ────────────────────────────────────────────────────────────
# Core PDF fonts (Helvetica) are cp1252-only: any Arabic name or emoji in a
# project/title/approver string raised FPDFUnicodeEncodingException → 500.
# The build below embeds a Unicode TTF instead, sanitizes every cell's text
# to the font's actual cmap (unsupported codepoints → "?"), and the route
# degrades any build failure to a fallback page — a text problem can never
# 500 the download.

_UNICODE_FONT_CANDIDATES = (
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
)

_unicode_font_cache: dict = {}


def _unicode_font_path():
    """First usable Unicode TTF on this host (cached; None when none exists)."""
    if "path" not in _unicode_font_cache:
        _unicode_font_cache["path"] = next(
            (p for p in _UNICODE_FONT_CANDIDATES if Path(p).is_file()), None
        )
    return _unicode_font_cache["path"]


def _unicode_supported_chars():
    """The chosen font's cmap as a frozenset of codepoints (None if unknown)."""
    if "cmap" not in _unicode_font_cache:
        path = _unicode_font_path()
        cmap = None
        if path:
            try:
                from fontTools.ttLib import TTFont

                cmap = frozenset(TTFont(path, lazy=True).getBestCmap().keys())
            except Exception:
                cmap = None
        _unicode_font_cache["cmap"] = cmap
    return _unicode_font_cache["cmap"]


def _pdf_safe_text(value, supported_chars=None) -> str:
    """Sanitize a string for fpdf's cell(): control chars → space (cell()
    cannot draw them), codepoints outside the font's cmap → "?".

    fpdf2 tolerates missing glyphs in a TTF (blank render); mapping them to
    "?" keeps the placeholder visible instead of silently vanishing.
    """
    text = "".join(" " if (ord(c) < 32 or ord(c) == 127) else c for c in str(value))
    if supported_chars is not None:
        text = "".join(c if ord(c) in supported_chars else "?" for c in text)
    return text


def _register_unicode_font(pdf):
    """Register the Unicode TTF on ``pdf`` and return the family name to use
    (None → no font found; the caller falls back to core Helvetica)."""
    path = _unicode_font_path()
    if not path:
        return None
    # Same TTF under each style — fpdf2 has no synthetic bold for TTFs.
    pdf.add_font("Uni", "", path)
    pdf.add_font("Uni", "B", path)
    pdf.add_font("Uni", "I", path)
    return "Uni"


def _build_signoff_pdf(db, release, project, items, phase_gates, approval_requests):
    """The sign-off PDF build — every cell through the Unicode font + sanitizer."""
    from io import BytesIO

    from fpdf import FPDF

    supported = _unicode_supported_chars()

    def safe(value):
        return _pdf_safe_text(value, supported)

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    family = _register_unicode_font(pdf) or "Helvetica"

    # Header
    pdf.set_font(family, "B", 16)
    pdf.set_text_color(30, 27, 75)  # indigo-950
    pdf.cell(0, 8, safe("Release Sign-off Document"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    # Release info table
    pdf.set_font(family, "", 9)
    pdf.set_text_color(51, 51, 51)

    info_data = [
        ("Project", project.name if project else "-"),
        ("Release", f"{release.name} (v{release.version})"),
        ("Status", release.status),
        ("Release Date", release.release_date or "-"),
        ("Target Date", release.target_date or "-"),
        ("Generated", datetime.now().strftime("%Y-%m-%d %H:%M")),
    ]
    for label, value in info_data:
        pdf.set_font(family, "B", 9)
        pdf.cell(35, 5, safe(label) + ":")
        pdf.set_font(family, "", 9)
        pdf.cell(0, 5, safe(value), new_x="LMARGIN", new_y="NEXT")

    pdf.ln(3)

    # Phase Gates table header
    pdf.set_fill_color(240, 240, 245)
    pdf.set_font(family, "B", 8)
    pdf.cell(25, 6, safe("Phase"), border=1, fill=True)
    pdf.cell(30, 6, safe("RACI Role"), border=1, fill=True)
    pdf.cell(20, 6, safe("Status"), border=1, fill=True)
    pdf.cell(35, 6, safe("Approver"), border=1, fill=True)
    pdf.cell(25, 6, safe("Date"), border=1, fill=True)
    pdf.cell(0, 6, safe("Checklist"), border=1, fill=True, new_x="LMARGIN", new_y="NEXT")

    # Phase Gates rows
    for gate in phase_gates:
        # Find matching approval
        approver_name = "-"
        decided_at = "-"
        for ar in approval_requests:
            if ar.target_phase == gate["phase"]:
                steps = db.query(ApprovalStep).filter(ApprovalStep.request_id == ar.id).all()
                for s in steps:
                    if s.approver_id:
                        u = db.query(User).filter(User.id == s.approver_id).first()
                        if u:
                            approver_name = u.name
                    if s.decided_at:
                        decided_at = str(s.decided_at)[:10]

        gate_status = "Signed Off" if gate["reached"] else ("Pending" if gate["phase"] == release.status else "Upcoming")
        checked_count = sum(1 for item in gate["checklist"] if item["checked"])
        total = len(gate["checklist"])
        checklist_str = f"{checked_count}/{total} checked"

        pdf.set_font(family, "", 8)
        pdf.cell(25, 6, safe(gate["phase"]), border=1)
        pdf.cell(30, 6, safe(gate["role"]), border=1)
        pdf.cell(20, 6, safe(gate_status), border=1)
        pdf.cell(35, 6, safe(approver_name), border=1)
        pdf.cell(25, 6, safe(decided_at), border=1)
        pdf.cell(0, 6, safe(checklist_str), border=1, new_x="LMARGIN", new_y="NEXT")

    pdf.ln(3)

    # Detailed checklist per gate
    pdf.set_font(family, "B", 10)
    pdf.set_text_color(30, 27, 75)
    pdf.cell(0, 6, safe("Phase Gate Checklists"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)

    for gate in phase_gates:
        gate_status = "Signed Off" if gate["reached"] else ("Pending" if gate["phase"] == release.status else "Upcoming")
        pdf.set_font(family, "B", 9)
        pdf.set_text_color(51, 51, 51)
        pdf.cell(0, 5, safe(f"{gate['phase']} Gate - {gate['role']} ({gate_status})"), new_x="LMARGIN", new_y="NEXT")

        pdf.set_font(family, "", 8)
        pdf.set_text_color(80, 80, 80)
        for item in gate["checklist"]:
            mark = "[x]" if item["checked"] else "[ ]"
            pdf.cell(5, 4, "")
            pdf.cell(0, 4, safe(f"{mark} {item['text']}"), new_x="LMARGIN", new_y="NEXT")

        pdf.ln(1)

    # Release items
    if items:
        pdf.ln(2)
        pdf.set_font(family, "B", 10)
        pdf.set_text_color(30, 27, 75)
        pdf.cell(0, 6, safe(f"Release Items ({len(items)})"), new_x="LMARGIN", new_y="NEXT")

        pdf.set_fill_color(240, 240, 245)
        pdf.set_font(family, "B", 8)
        pdf.cell(15, 5, safe("ID"), border=1, fill=True)
        pdf.cell(60, 5, safe("Title"), border=1, fill=True)
        pdf.cell(25, 5, safe("Type"), border=1, fill=True)
        pdf.cell(30, 5, safe("Phase"), border=1, fill=True)
        pdf.cell(0, 5, safe("Status"), border=1, fill=True, new_x="LMARGIN", new_y="NEXT")

        for item in items:
            pdf.set_font(family, "", 8)
            pdf.cell(15, 5, safe(f"#{item.id}"), border=1)
            pdf.cell(60, 5, safe(str(item.title)[:40]), border=1)
            pdf.cell(25, 5, safe(str(item.item_type)), border=1)
            pdf.cell(30, 5, safe(str(item.current_phase)), border=1)
            pdf.cell(0, 5, safe(str(item.status)), border=1, new_x="LMARGIN", new_y="NEXT")

    # Footer
    pdf.ln(5)
    pdf.set_font(family, "I", 7)
    pdf.set_text_color(150, 150, 150)
    pdf.cell(0, 4, safe(f"This document was auto-generated by the PMO System on {datetime.now().strftime('%Y-%m-%d at %H:%M')}."), new_x="LMARGIN", new_y="NEXT")
    pdf.cell(0, 4, safe("Sign-offs are captured automatically as the release advances through V-cycle approval gates per the RACI matrix."), new_x="LMARGIN", new_y="NEXT")

    output = BytesIO()
    pdf.output(output)
    output.seek(0)
    return output


def _signoff_fallback_pdf(release):
    """A minimal one-page PDF for a build that failed — the download must
    never 500 on a text-encoding problem; the page says so and carries the
    release identity."""
    from io import BytesIO

    from fpdf import FPDF

    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    path = _unicode_font_path()
    supported = _unicode_supported_chars()
    family = _register_unicode_font(pdf) or "Helvetica"
    if not path:
        # No Unicode font available — the fallback text must stay cp1252-safe.
        supported = frozenset(range(0, 256))

    def safe(value):
        return _pdf_safe_text(value, supported)

    pdf.set_font(family, "B", 16)
    pdf.set_text_color(30, 27, 75)
    pdf.cell(0, 10, safe("Release Sign-off Document"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_font(family, "", 11)
    pdf.set_text_color(51, 51, 51)
    pdf.cell(0, 6, safe(f"Release: {release.name} (v{release.version})"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.set_font(family, "", 10)
    pdf.multi_cell(0, 6, safe(
        "The full sign-off layout could not be rendered for this release "
        "(a text value in the release data could not be drawn). No sign-off "
        "data was lost — please retry or contact support."
    ))
    output = BytesIO()
    pdf.output(output)
    output.seek(0)
    return output


@router.get("/releases/{release_id}/signoff-pdf")
def download_signoff_pdf(
    request: Request,
    release_id: int,
    token: str = None,
    db: Session = Depends(get_db),
):
    """Generate a PDF document with all phase sign-offs for this release."""
    from fastapi.responses import StreamingResponse

    # Authenticate via query param token (for window.open downloads)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    current_user = get_current_user(token, db)
    # window.open requests carry no Authorization header, so the tenant comes
    # from the token-derived user (same rules as the get_current_tenant
    # dependency, which would 401 before the route body ran).
    current_tenant = resolve_tenant_for_user(db, current_user)

    release = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == release.project_id).first()

    # Get items linked to this release — tenant-filtered (the release is
    # tenant-scoped, but the BacklogItem IN-query must be too).
    from app.models.release import ReleaseItem
    release_items = db.query(ReleaseItem).filter(ReleaseItem.release_id == release.id).all()
    item_ids = [ri.backlog_item_id for ri in release_items]
    items = tenant_scoped(db, BacklogItem, current_tenant.id).filter(
        BacklogItem.id.in_(item_ids),
    ).all() if item_ids else []

    # Compute the ladder index (the release's resolved stage list)
    project_type = getattr(project, "project_type", None)
    ladder = release_lifecycle(db, current_tenant.id, project_type)
    eff = get_effective_lifecycle(db, current_tenant.id, project_type)
    v_cycle_index = ladder["stages"].index(release.status) if release.status in ladder["stages"] else -1

    # Get phase gates
    phase_gates = _compute_phase_gates(release, [{"current_phase": i.current_phase, "is_done": i.status == "Done"} for i in items], v_cycle_index, ladder, eff)

    # Get approvals
    approval_requests = db.query(ApprovalRequest).filter(
        ApprovalRequest.release_id == release.id
    ).order_by(ApprovalRequest.id).all()

    # Build PDF — a Unicode TTF carries Arabic/emoji titles and approver
    # names (core Helvetica is cp1252-only and 500s on them); any build
    # failure degrades to a fallback page, never a 500.
    try:
        output = _build_signoff_pdf(db, release, project, items, phase_gates, approval_requests)
    except Exception:
        logging.getLogger("app.releases").exception(
            "Sign-off PDF build failed for release %s — serving the fallback page", release.id
        )
        output = _signoff_fallback_pdf(release)

    filename = f"signoff_{release.version}_{datetime.now().strftime('%Y%m%d')}.pdf"

    # Check if this is a view (inline) or download (attachment)
    view_mode = request.query_params.get("view", "0") == "1"
    disposition = "inline" if view_mode else "attachment"

    return StreamingResponse(
        output,
        media_type="application/pdf",
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"'},
    )
