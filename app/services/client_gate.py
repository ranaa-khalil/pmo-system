"""Client acceptance as a real step in a release's UAT gate.

While a release sits in UAT, its gate approval (UAT → next stage) starts with
a "Client acceptance" step whenever the project's client has an active
client-portal account. Only the client decides that step, from the portal:

- Approved → the step is approved and the chain moves on to the team's own
  gate-keeper (who still has to verify readiness and approve).
- Changes requested → the step stays pending with the client's note, so the
  release can't move forward until the client approves.

The team can't approve or reject the client's step, and it can't be handed to
a guest link. Only a Company Admin or the project's PM can skip it through the
normal skip path (logged in the artifact chain) if the client can't respond.

The step alone only holds back the chain it sits in, so every path that moves a
release also calls require_client_acceptance: nothing takes a release out of
UAT, or jumps it over UAT, until the client approves or that skip happens.
"""
from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.sql import func

from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.portal import ClientUser, PortalReleaseDecision
from app.models.project import Project
from app.models.release import Release
from app.models.user import User
from app.permissions import is_tenant_admin

CLIENT_STEP_ROLE = "Client acceptance"
UAT_STAGE = "UAT"


def can_skip_client_step(db: Session, user: User, project_id: int) -> bool:
    """Going ahead without the client is for a Company Admin or the project's PM."""
    if is_tenant_admin(user, db):
        return True
    project = db.query(Project).filter(Project.id == project_id).first()
    return bool(project and project.project_manager_id == user.id)


def client_has_portal_users(db: Session, client_id: int | None) -> bool:
    if not client_id:
        return False
    return db.query(ClientUser).filter(ClientUser.client_id == client_id, ClientUser.is_active.is_(True)).count() > 0


def uat_gate(db: Session, release: Release) -> ApprovalRequest | None:
    """The pending gate approval that takes this release out of UAT, if any.

    Anyone can raise another approval on a release, so the gate is the first one
    aimed at the stage after UAT (the one release advance uses), not the newest.
    """
    if release.status != UAT_STAGE:
        return None
    pending = (
        db.query(ApprovalRequest)
        .filter(
            ApprovalRequest.release_id == release.id,
            ApprovalRequest.project_id == release.project_id,
            ApprovalRequest.request_type != "form_signoff",
            ApprovalRequest.status == "Pending",
        )
        .order_by(ApprovalRequest.id)
        .all()
    )
    if not pending:
        return None
    stages = _stages(db, release)
    after = stages.index(UAT_STAGE) + 1 if UAT_STAGE in stages else len(stages)
    next_stage = stages[after] if after < len(stages) else None
    return next((r for r in pending if r.target_phase == next_stage), pending[-1])


def _stages(db: Session, release: Release) -> list[str]:
    from app.services.lifecycle import release_lifecycle

    project = db.query(Project).filter(Project.id == release.project_id).first()
    return release_lifecycle(db, release.tenant_id, getattr(project, "project_type", None))["stages"]


def _client_acceptance_applies(db: Session, release: Release) -> bool:
    """The client has a portal account, or this release was already waiting on them."""
    project = db.query(Project).filter(Project.id == release.project_id).first()
    if project and client_has_portal_users(db, project.client_id):
        return True
    return _release_client_steps(db, release).count() > 0


def _release_client_steps(db: Session, release: Release):
    return (
        db.query(ApprovalStep)
        .join(ApprovalRequest, ApprovalRequest.id == ApprovalStep.request_id)
        .filter(
            ApprovalRequest.release_id == release.id,
            # Who may skip is decided per project, so another project's approval doesn't count.
            ApprovalRequest.project_id == release.project_id,
            ApprovalStep.role_name == CLIENT_STEP_ROLE,
        )
    )


def _client_accepted(db: Session, release: Release) -> bool:
    """In UAT: has the client approved this round, or has the step been skipped?"""
    gate = uat_gate(db, release)
    step = client_step(db, gate) if gate else None
    if step:
        return step.status != "Pending"
    latest = (
        db.query(PortalReleaseDecision)
        .filter(PortalReleaseDecision.release_id == release.id)
        .order_by(PortalReleaseDecision.id.desc())
        .first()
    )
    if latest and latest.decision == "Approved":
        return True
    return _release_client_steps(db, release).filter(ApprovalStep.status == "Skipped").count() > 0


def require_client_acceptance(db: Session, release: Release, target: str) -> None:
    """Refuse (409) a move that would get a release past UAT without its client.

    Call it before changing anything: when it refuses, it may commit the
    client's step onto the gate so there is something to approve or skip.
    """
    in_uat = release.status == UAT_STAGE
    if in_uat:
        if target == UAT_STAGE:
            return
    else:
        stages = _stages(db, release)

        def past_uat(stage: str) -> bool:
            return UAT_STAGE in stages and stage in stages and stages.index(stage) > stages.index(UAT_STAGE)

        if past_uat(release.status) or not past_uat(target):
            return
    if not _client_acceptance_applies(db, release):
        return
    if in_uat:
        if _client_accepted(db, release):
            return
        step = ensure_client_step(db, release)
        if step:
            db.commit()
        detail = "The client hasn't approved this release. It stays in UAT until they do" + (
            ", or a Company Admin or the project's PM skips their step." if step else " in the client portal.")
    else:
        detail = "The client hasn't approved this release. It has to go through UAT first."
    raise HTTPException(status_code=409, detail=detail)


def _steps(db: Session, approval_id: int) -> list[ApprovalStep]:
    return (
        db.query(ApprovalStep)
        .filter(ApprovalStep.request_id == approval_id)
        .order_by(ApprovalStep.step_order, ApprovalStep.id)
        .all()
    )


def client_step(db: Session, approval: ApprovalRequest) -> ApprovalStep | None:
    return next((s for s in _steps(db, approval.id) if s.role_name == CLIENT_STEP_ROLE), None)


def ensure_client_step(db: Session, release: Release) -> ApprovalStep | None:
    """Add the client's step to the UAT gate if it should be there.

    It goes ahead of every step still pending, including on a chain the team has
    already started, so there is always a step to approve or skip.
    """
    gate = uat_gate(db, release)
    if not gate:
        return None
    existing = client_step(db, gate)
    if existing:
        return existing
    project = db.query(Project).filter(Project.id == release.project_id).first()
    if not project or not client_has_portal_users(db, project.client_id):
        return None
    pending = [s for s in _steps(db, gate.id) if s.status == "Pending"]
    if not pending:
        return None
    first_order = pending[0].step_order
    step = ApprovalStep(
        tenant_id=gate.tenant_id, request_id=gate.id, step_order=first_order - 1,
        role_name=CLIENT_STEP_ROLE, approver_id=None,
    )
    db.add(step)
    gate.current_step = step.step_order
    db.flush()
    return step


def record_client_decision(db: Session, release: Release, decision: str, author: str, comment: str | None) -> dict:
    """Apply a client decision to the gate. Returns {"gate": bool, "advanced_to_team": bool}."""
    step = ensure_client_step(db, release)
    if not step or step.status != "Pending":
        return {"gate": False, "advanced_to_team": False}
    gate = db.query(ApprovalRequest).filter(ApprovalRequest.id == step.request_id).first()
    from app.services.artifact_chain import append_artifact

    if decision == "Approved":
        step.status = "Approved"
        step.comment = f"Approved by {author}" + (f": {comment}" if comment else "")
        step.decided_at = func.now()
        event = "approved"
    else:
        # Stays pending: the release can't move on until the client approves.
        step.comment = f"Changes requested by {author}: {comment}"
        event = "client_changes_requested"
    append_artifact(
        db, gate.tenant_id, "approval_request", gate.id, event,
        actor_id=None, actor_name=f"{author} (client)",
        payload={"step_id": step.id, "step_order": step.step_order, "role": CLIENT_STEP_ROLE,
                 "comment": comment, "title": gate.title, "target_phase": gate.target_phase},
        artifact_type="gate_event",
    )
    advanced = False
    if decision == "Approved":
        remaining = [s for s in _steps(db, gate.id) if s.status == "Pending"]
        if remaining:
            gate.current_step = remaining[0].step_order
            from app.routers.approvals import _notify_current_step
            _notify_current_step(db, gate.tenant_id, gate, remaining[0])
            advanced = True
    db.flush()
    return {"gate": True, "advanced_to_team": advanced}
