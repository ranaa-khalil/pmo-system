"""Approval workflow API router — RACI gate approval chains."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalChecklistItem, ApprovalRequest, ApprovalStep
from app.models.project import Project
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.approval import (
    ApprovalChecklistItemResponse,
    ApprovalChecklistVerify,
    ApprovalDecision,
    ApprovalRequestCreate,
    ApprovalRequestWithStepsResponse,
)
from app.services.notifications import (
    create_notification,
    log_activity,
    notify_approval_created,
    notify_approval_result,
)
from app.services.plan_enforcement import require_feature
from app.services.scope import tenant_scoped
from app.services.settings_service import get_ai_config
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api", tags=["approvals"])


def _sorted_steps(db: Session, tenant_id: int, approval_id: int) -> list[ApprovalStep]:
    """All chain steps sorted by step_order — the chain's source of truth.

    The sorted-pending drive (next step / completion) derives from THIS list:
    next = the lowest-order Pending step, complete = none Pending. The stored
    current_step is advisory, so legacy rows with gapped or duplicated step
    orders self-heal instead of dead-ending or completing-with-pending.
    """
    return tenant_scoped(db, ApprovalStep, tenant_id).filter(
        ApprovalStep.request_id == approval_id,
    ).order_by(ApprovalStep.step_order).all()


def _pending_steps(steps: list[ApprovalStep]) -> list[ApprovalStep]:
    """The steps still awaiting a decision, in chain order."""
    return [s for s in steps if s.status == "Pending"]


def _release_name(db: Session, tenant_id: int, release_id: int | None) -> str:
    if not release_id:
        return ""
    from app.models.release import Release

    rel = tenant_scoped(db, Release, tenant_id).filter(Release.id == release_id).first()
    return f"{rel.version} — {rel.name}" if rel else ""


def _notify_current_step(db: Session, tenant_id: int, request: ApprovalRequest, step: ApprovalStep):
    """Send the newly-current step's approver the same notice they get at creation."""
    if step.approver_id:
        notify_approval_created(
            db, request.id, step.role_name, step.approver_id,
            request.project_id, _release_name(db, tenant_id, request.release_id),
        )


def _enrich_steps(db: Session, request: ApprovalRequest, tenant_id: int):
    """Add approver_name to each step by resolving the FK."""
    steps = _sorted_steps(db, tenant_id, request.id)
    for s in steps:
        s.approver_name = None
        if s.approver_id:
            user = db.query(User).filter(User.id == s.approver_id).first()
            s.approver_name = user.name if user else None
    request.steps = steps
    _attach_checklist(db, request, tenant_id)
    return request


def _attach_checklist(db: Session, request: ApprovalRequest, tenant_id: int):
    """Attach the verifiable gate checklist with resolved verifier names
    (gate-evidence P1) — every response that carries the steps carries the
    checklist, so the approver surface stays fresh after each toggle."""
    items = tenant_scoped(db, ApprovalChecklistItem, tenant_id).filter(
        ApprovalChecklistItem.request_id == request.id,
    ).order_by(ApprovalChecklistItem.id).all()
    for item in items:
        item.verified_by_name = None
        if item.verified_by:
            user = db.query(User).filter(User.id == item.verified_by).first()
            item.verified_by_name = user.name if user else None
    request.checklist = items
    return request


def _can_verify_checklist(db: Session, user: User, request: ApprovalRequest, tenant_id: int) -> bool:
    """The step's approver or a project manager can record verification.

    The step's approver: a user designated on any step of this chain
    (unassigned steps are claimable — the designated check covers assigned
    ones; project managers cover the rest via can_manage_project).
    """
    from app.permissions import can_manage_project

    steps = _sorted_steps(db, tenant_id, request.id)
    if any(s.approver_id == user.id for s in steps):
        return True
    project = tenant_scoped(db, Project, tenant_id).filter(Project.id == request.project_id).first()
    return bool(project and can_manage_project(user, project, db))


@router.post("/projects/{project_id}/approvals", response_model=ApprovalRequestWithStepsResponse, status_code=201)
def create_approval_request(
    project_id: int,
    req: ApprovalRequestCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create an approval request with a chain of RACI steps."""
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    project = tenant_scoped(db, Project, tid).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if req.project_id != project_id:
        raise HTTPException(status_code=400, detail="project_id mismatch")
    if not req.steps:
        raise HTTPException(status_code=400, detail="At least one approval step is required")

    request = ApprovalRequest(
        project_id=project_id,
        title=req.title,
        description=req.description,
        request_type=req.request_type,
        requested_by=current_user.id,
        release_id=req.release_id,
        target_phase=req.target_phase,
        tenant_id=tid,
    )
    db.add(request)
    db.commit()
    db.refresh(request)

    for step_data in req.steps:
        step = ApprovalStep(
            request_id=request.id,
            step_order=step_data.step_order,
            role_name=step_data.role_name,
            approver_id=step_data.approver_id,
            tenant_id=tid,
        )
        db.add(step)
    db.commit()
    db.refresh(request)

    # Load steps for response (with approver names)
    result = _enrich_steps(db, request, tid)

    # Artifact Chain: the gate's creation is an immutable, hash-linked entry
    from app.services.artifact_chain import append_artifact
    append_artifact(
        db, tid, "approval_request", request.id, "created",
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "title": request.title, "request_type": request.request_type,
            "target_phase": request.target_phase, "release_id": request.release_id,
        },
        artifact_type="gate_event",
    )

    # Notify the first approver
    first_step = result.steps[0] if result.steps else None
    if first_step and first_step.approver_id:
        notify_approval_created(
            db, request.id, first_step.role_name,
            first_step.approver_id, project_id,
            _release_name(db, tid, request.release_id),
        )
        log_activity(db, current_user.id, current_user.name, project_id,
                     "approval", request.id, "created",
                     f"Created approval request: {request.title}")

    db.commit()

    # Gate evidence pack (Rethink §3 #2): the gate's creation fires the
    # approver_gate digest — the AI drafts the evidence pack for the awaiting
    # approver (AiInteraction + hash-linked chain entry). Wrapped: a digest
    # failure (LLM down, over quota) can never fail the approval — the gate
    # is committed; the draft is best-effort.
    try:
        from app.services.digest import fire_gate_digest

        fire_gate_digest(
            db, current_tenant, project, request,
            tenant_config=get_ai_config(db, tid),
        )
    except Exception:  # noqa: BLE001 — the approval must never fail on the digest
        db.rollback()
        # rollback expires the response rows — re-enrich before returning
        _enrich_steps(db, request, tid)
    return result


@router.get("/projects/{project_id}/approvals", response_model=list[ApprovalRequestWithStepsResponse])
def list_project_approvals(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all approval requests for a project."""
    tid = current_tenant.id
    requests = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.project_id == project_id).all()
    for r in requests:
        _enrich_steps(db, r, tid)
    return requests


@router.get("/approvals/{approval_id}", response_model=ApprovalRequestWithStepsResponse)
def get_approval_request(
    approval_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Get an approval request with its steps."""
    request = tenant_scoped(db, ApprovalRequest, current_tenant.id).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")
    return _enrich_steps(db, request, current_tenant.id)


@router.post("/approvals/{approval_id}/steps/{step_id}/approve", response_model=ApprovalRequestWithStepsResponse)
def approve_step(
    approval_id: int,
    step_id: int,
    decision: ApprovalDecision = ApprovalDecision(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Approve a step in the approval chain. Advances to next step or completes."""
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    request = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if request.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Cannot approve: request is '{request.status}'")

    step = tenant_scoped(db, ApprovalStep, tid).filter(ApprovalStep.id == step_id, ApprovalStep.request_id == approval_id).first()
    if not step:
        raise HTTPException(status_code=404, detail="Approval step not found")
    if step.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Step is already '{step.status}'")

    # Sorted-pending drive: a step is decidable when it is the LOWEST-ORDER
    # pending step — the stored current_step is advisory, so legacy rows with
    # gapped or duplicated step orders self-heal instead of dead-ending.
    all_steps = _sorted_steps(db, tid, approval_id)
    pending = _pending_steps(all_steps)
    if not pending:
        raise HTTPException(status_code=400, detail="No pending steps remain in this chain")
    if pending[0].id != step.id:
        raise HTTPException(status_code=400, detail=f"This step is not the current step (current: step {pending[0].step_order})")

    from app.services.client_gate import CLIENT_STEP_ROLE
    if step.role_name == CLIENT_STEP_ROLE:
        raise HTTPException(status_code=403, detail="The client decides this step in the client portal.")

    # Permission check: only the designated approver can approve this step.
    # If approver_id is set, the current user must be that user.
    # If approver_id is None (unassigned), allow any user in the tenant to claim it.
    if step.approver_id is not None and step.approver_id != current_user.id:
        approver = db.query(User).filter(User.id == step.approver_id).first()
        approver_name = approver.name if approver else f"user #{step.approver_id}"
        raise HTTPException(
            status_code=403,
            detail=f"Only the designated approver ({approver_name}, role: {step.role_name}) can approve this step"
        )

    # Gate-evidence P1: the gate decision consults computed readiness —
    # the approve is rejected (422) while any readiness checklist item is
    # unverified; advisory items (lifecycle/manual) stay optional. The
    # outstanding items are listed so the approver knows what to verify.
    outstanding = tenant_scoped(db, ApprovalChecklistItem, tid).filter(
        ApprovalChecklistItem.request_id == approval_id,
        ApprovalChecklistItem.source == "readiness",
        ApprovalChecklistItem.verified.is_(False),
    ).all()
    if outstanding:
        listed = "; ".join(f"'{item.text}'" for item in outstanding)
        raise HTTPException(
            status_code=422,
            detail=(
                f"Cannot approve: {len(outstanding)} readiness checklist item{'' if len(outstanding) == 1 else 's'} "
                f"still unverified: {listed}"
            ),
        )

    # The last approval on a release chain moves the release: not past a client still to accept.
    if len(pending) == 1 and request.request_type == "release" and request.release_id and request.target_phase:
        from app.models.release import Release
        from app.services.client_gate import require_client_acceptance

        moving = tenant_scoped(db, Release, tid).filter(Release.id == request.release_id).first()
        if moving:
            require_client_acceptance(db, moving, request.target_phase)

    # Approve the step
    step.status = "Approved"
    step.comment = decision.comment
    step.approver_id = current_user.id
    from sqlalchemy.sql import func
    step.decided_at = func.now()

    # Artifact Chain: the gate decision is an immutable, hash-linked entry
    from app.services.artifact_chain import append_artifact
    append_artifact(
        db, tid, "approval_request", approval_id, "approved",
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "step_id": step.id, "step_order": step.step_order,
            "role": step.role_name, "comment": decision.comment,
            "title": request.title, "target_phase": request.target_phase,
        },
        artifact_type="gate_event",
    )
    remaining = _pending_steps(all_steps)
    if remaining:
        # Advance to the LOWEST-ORDER pending step and notify its approver
        # (the same notice the step's approver gets at creation)
        request.current_step = remaining[0].step_order
        _notify_current_step(db, tid, request, remaining[0])
    else:
        # No pending steps remain — request is fully approved
        request.status = "Approved"

        # AUTO-ADVANCE RELEASE
        if request.request_type == "release" and request.release_id and request.target_phase:
            from datetime import date as _date

            from app.models.release import Release
            from app.routers.releases import _create_phase_approval

            release = tenant_scoped(db, Release, tid).filter(Release.id == request.release_id).first()
            if release and release.status != request.target_phase:
                # release_date stamps at the release's RESOLVED ladder live
                # stage — literally "Released" only for the software family
                # (§3.4: the ladder, not the handler, owns the semantics)
                from app.services.lifecycle import release_lifecycle

                project = db.query(Project).filter(Project.id == release.project_id).first()
                ladder = release_lifecycle(db, tid, getattr(project, "project_type", None))
                release.status = request.target_phase
                if request.target_phase == ladder["live_stage"]:
                    release.release_date = _date.today().isoformat()
                db.commit()
                db.refresh(release)

                # Auto-create the next phase's approval
                _create_phase_approval(db, release, current_user, tid)

        # Notify the PM (requested_by) that the approval was approved
        if request.requested_by:
            notify_approval_result(
                db, True, current_user.name, _release_name(db, tid, request.release_id),
                step.role_name, request.requested_by, request.project_id,
            )
        log_activity(db, current_user.id, current_user.name, request.project_id,
                     "approval", request.id, "approved",
                     f"Approved: {request.title} ({step.role_name})")

    db.commit()
    db.refresh(request)
    return _enrich_steps(db, request, tid)


@router.patch("/approvals/{approval_id}/checklist/{item_id}", response_model=ApprovalChecklistItemResponse)
def verify_checklist_item(
    approval_id: int,
    item_id: int,
    req: ApprovalChecklistVerify,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Toggle a gate checklist item's verification (gate-evidence P1).

    Only the step's approver or a project manager can record verification;
    the response carries the resolved verified_by_name for the UI. An
    evidence link (ItemProof/FormInstance/guest artifact) may ride along.
    """
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    request = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")

    item = tenant_scoped(db, ApprovalChecklistItem, tid).filter(
        ApprovalChecklistItem.id == item_id,
        ApprovalChecklistItem.request_id == approval_id,
    ).first()
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    if not _can_verify_checklist(db, current_user, request, tid):
        raise HTTPException(
            status_code=403,
            detail="Only the step's approver or a project manager can verify checklist items",
        )

    item.verified = req.verified
    if req.evidence_url is not None:
        item.evidence_url = req.evidence_url
    if req.verified:
        from sqlalchemy.sql import func

        item.verified_by = current_user.id
        item.verified_at = func.now()
    else:
        item.verified_by = None
        item.verified_at = None

    db.commit()
    db.refresh(item)

    from app.services.notifications import log_activity

    action = "checklist_verified" if req.verified else "checklist_unverified"
    log_activity(db, current_user.id, current_user.name, request.project_id,
                 "approval", request.id, action,
                 f"{'Verified' if req.verified else 'Un-verified'}: {item.text[:120]}")
    db.commit()

    verifier = db.query(User).filter(User.id == item.verified_by).first()
    item.verified_by_name = verifier.name if verifier else None
    return item


@router.post("/approvals/{approval_id}/steps/{step_id}/reject", response_model=ApprovalRequestWithStepsResponse)
def reject_step(
    approval_id: int,
    step_id: int,
    decision: ApprovalDecision = ApprovalDecision(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Reject a step. This rejects the entire approval request."""
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    request = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if request.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Cannot reject: request is '{request.status}'")

    step = tenant_scoped(db, ApprovalStep, tid).filter(ApprovalStep.id == step_id, ApprovalStep.request_id == approval_id).first()
    if not step:
        raise HTTPException(status_code=404, detail="Approval step not found")
    if step.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Step is already '{step.status}'")

    # Sorted-pending drive (same as approve): only the LOWEST-ORDER pending
    # step is decidable — current_step is advisory, so legacy gapped/duplicated
    # chains self-heal here too.
    pending = _pending_steps(_sorted_steps(db, tid, approval_id))
    if not pending:
        raise HTTPException(status_code=400, detail="No pending steps remain in this chain")
    if pending[0].id != step.id:
        raise HTTPException(status_code=400, detail=f"This step is not the current step (current: step {pending[0].step_order})")

    from app.services.client_gate import CLIENT_STEP_ROLE
    if step.role_name == CLIENT_STEP_ROLE:
        raise HTTPException(status_code=403, detail="The client decides this step in the client portal.")

    # Permission check: only the designated approver can reject this step.
    if step.approver_id is not None and step.approver_id != current_user.id:
        approver = db.query(User).filter(User.id == step.approver_id).first()
        approver_name = approver.name if approver else f"user #{step.approver_id}"
        raise HTTPException(
            status_code=403,
            detail=f"Only the designated approver ({approver_name}, role: {step.role_name}) can reject this step"
        )

    step.status = "Rejected"
    step.comment = decision.comment
    step.approver_id = current_user.id
    from sqlalchemy.sql import func
    step.decided_at = func.now()

    request.status = "Rejected"

    # Artifact Chain: rejection is an immutable, hash-linked entry
    from app.services.artifact_chain import append_artifact
    append_artifact(
        db, tid, "approval_request", approval_id, "rejected",
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "step_id": step.id, "step_order": step.step_order,
            "role": step.role_name, "comment": decision.comment,
            "title": request.title, "target_phase": request.target_phase,
        },
        artifact_type="gate_event",
    )

    # Notify the PM
    if request.requested_by:
        notify_approval_result(
            db, False, current_user.name, _release_name(db, tid, request.release_id),
            step.role_name, request.requested_by, request.project_id,
        )

    log_activity(db, current_user.id, current_user.name, request.project_id,
                 "approval", request.id, "rejected",
                 f"Rejected: {request.title} ({step.role_name})")

    db.commit()
    db.refresh(request)
    return _enrich_steps(db, request, tid)


@router.post("/approvals/{approval_id}/steps/{step_id}/skip", response_model=ApprovalRequestWithStepsResponse)
def skip_step(
    approval_id: int,
    step_id: int,
    decision: ApprovalDecision = ApprovalDecision(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Skip a step — its designated approver marks this gate N/A.

    Advances the chain via the sorted-pending drive and notifies the next
    approver. When no pending steps remain the chain is complete (every gate
    was either approved or explicitly skipped), so the request is Approved —
    without a release auto-advance (no actual sign-off happened).
    """
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    request = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if request.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Cannot skip: request is '{request.status}'")

    step = tenant_scoped(db, ApprovalStep, tid).filter(ApprovalStep.id == step_id, ApprovalStep.request_id == approval_id).first()
    if not step:
        raise HTTPException(status_code=404, detail="Approval step not found")
    if step.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Step is already '{step.status}'")

    # Same sorted-pending guard as approve/reject: only the lowest-order
    # pending step can be skipped.
    all_steps = _sorted_steps(db, tid, approval_id)
    pending = _pending_steps(all_steps)
    if not pending:
        raise HTTPException(status_code=400, detail="No pending steps remain in this chain")
    if pending[0].id != step.id:
        raise HTTPException(status_code=400, detail=f"This step is not the current step (current: step {pending[0].step_order})")

    # The client's step has no approver, so the rule below would let anyone skip it.
    from app.services.client_gate import CLIENT_STEP_ROLE, can_skip_client_step
    if step.role_name == CLIENT_STEP_ROLE and not can_skip_client_step(db, current_user, request.project_id):
        raise HTTPException(status_code=403, detail="Only a Company Admin or the project's PM can skip the client's step.")

    # Permission check: only the designated approver can skip this step
    # (unassigned steps are claimable by any user in the tenant).
    if step.approver_id is not None and step.approver_id != current_user.id:
        approver = db.query(User).filter(User.id == step.approver_id).first()
        approver_name = approver.name if approver else f"user #{step.approver_id}"
        raise HTTPException(
            status_code=403,
            detail=f"Only the designated approver ({approver_name}, role: {step.role_name}) can skip this step"
        )

    step.status = "Skipped"
    step.comment = decision.comment
    step.approver_id = current_user.id
    from sqlalchemy.sql import func
    step.decided_at = func.now()

    # Artifact Chain: the skip is an immutable, hash-linked entry (like approve/reject)
    from app.services.artifact_chain import append_artifact
    append_artifact(
        db, tid, "approval_request", approval_id, "skipped",
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "step_id": step.id, "step_order": step.step_order,
            "role": step.role_name, "comment": decision.comment,
            "title": request.title, "target_phase": request.target_phase,
        },
        artifact_type="gate_event",
    )

    # Sorted-pending drive: advance to the lowest-order pending step; complete
    # when none remain (every gate approved or explicitly skipped).
    remaining = _pending_steps(all_steps)
    if remaining:
        request.current_step = remaining[0].step_order
        _notify_current_step(db, tid, request, remaining[0])
        log_activity(db, current_user.id, current_user.name, request.project_id,
                     "approval", request.id, "skipped",
                     f"Skipped: {request.title} ({step.role_name})")
    else:
        request.status = "Approved"
        log_activity(db, current_user.id, current_user.name, request.project_id,
                     "approval", request.id, "skipped",
                     f"Skipped: {request.title} ({step.role_name}) — no pending steps remain")

    db.commit()
    db.refresh(request)
    return _enrich_steps(db, request, tid)


@router.post("/approvals/{approval_id}/withdraw", response_model=ApprovalRequestWithStepsResponse)
def withdraw_approval(
    approval_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Withdraw a pending approval request — the requester, before any step decided."""
    require_feature(current_tenant.plan, "approvals")

    tid = current_tenant.id
    request = tenant_scoped(db, ApprovalRequest, tid).filter(ApprovalRequest.id == approval_id).first()
    if not request:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if request.status != "Pending":
        raise HTTPException(status_code=400, detail=f"Cannot withdraw: request is '{request.status}'")
    if request.requested_by != current_user.id:
        raise HTTPException(status_code=403, detail="Only the requester can withdraw this approval request")

    all_steps = _sorted_steps(db, tid, approval_id)
    decided = [s for s in all_steps if s.status != "Pending"]
    if decided:
        raise HTTPException(status_code=400, detail="Cannot withdraw: a step has already been decided")

    request.status = "Cancelled"

    # Artifact Chain: the withdrawal is an immutable, hash-linked entry
    from app.services.artifact_chain import append_artifact
    append_artifact(
        db, tid, "approval_request", approval_id, "cancelled",
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "title": request.title, "request_type": request.request_type,
            "target_phase": request.target_phase, "release_id": request.release_id,
        },
        artifact_type="gate_event",
    )

    # Notify the awaiting (current) step's approver
    pending = _pending_steps(all_steps)
    if pending and pending[0].approver_id:
        create_notification(
            db, pending[0].approver_id, "approval_request",
            f"Approval withdrawn: {request.title}",
            f"{current_user.name} withdrew the approval request before "
            f"the {pending[0].role_name} gate decided.",
            link=f"/projects/{request.project_id}/approvals",
            project_id=request.project_id,
        )
    log_activity(db, current_user.id, current_user.name, request.project_id,
                 "approval", request.id, "cancelled",
                 f"Withdrawn: {request.title}")

    db.commit()
    db.refresh(request)
    return _enrich_steps(db, request, tid)
