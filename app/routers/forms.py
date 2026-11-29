"""Forms API router — automated form generation from release process templates."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.form_template import FormInstance, FormTemplate
from app.models.project import Project
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.tenant import Tenant
from app.models.user import User
from app.permissions import can_manage_project
from app.schemas.forms import (
    FormInstanceCreate,
    FormInstanceResponse,
    FormInstanceUpdate,
    FormInstanceWithTemplateResponse,
    FormTemplateResponse,
)
from app.services.lifecycle import get_effective_lifecycle
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api", tags=["forms"])


# ── Form sign-off → RACI chain (form_signoff) ────────────────────────────
#
# The lifecycle gates name form deliverables (design review sign-off, test
# summary report, UAT plan). When a form IS one, its sign-off must land in
# the gate chain, the artifact chain, and the audit — not as a free-form
# status flip any authenticated user could perform.


def _form_marker(form_instance_id: int) -> str:
    """The machine-readable link between an approval and its FormInstance.

    approval_requests has no form_id column — the marker in the description
    IS the link. The closing bracket makes ids prefix-collision-free
    ('[form_instance:12]' never matches '[form_instance:123]').
    """
    return f"[form_instance:{form_instance_id}]"


def _form_signoff_request(db: Session, instance: FormInstance) -> ApprovalRequest | None:
    """The form_signoff approval linked to this form instance (marker query)."""
    return (
        db.query(ApprovalRequest)
        .filter(
            ApprovalRequest.request_type == "form_signoff",
            ApprovalRequest.project_id == instance.project_id,
            ApprovalRequest.description.contains(_form_marker(instance.id)),
        )
        .first()
    )


def _form_gate(db: Session, instance: FormInstance, tenant_id: int | None):
    """(phase, gate_role, deliverable) when this form IS a gate deliverable.

    The form's template name must match (case-insensitive) one of the
    project's effective-lifecycle gate deliverables; the gate role comes from
    the same template's gate_roles for that phase.
    """
    project = db.query(Project).filter(Project.id == instance.project_id).first()
    template = db.query(FormTemplate).filter(FormTemplate.id == instance.template_id).first()
    if not project or not template:
        return None
    eff = get_effective_lifecycle(db, tenant_id, getattr(project, "project_type", None))
    name = (template.name or "").strip().lower()
    for phase, deliverables in (eff.get("gate_deliverables") or {}).items():
        for deliverable in deliverables or []:
            if name == (deliverable or "").strip().lower():
                return phase, (eff.get("gate_roles") or {}).get(phase), deliverable
    return None


def _link_form_signoff(db: Session, instance: FormInstance, current_user: User, tenant_id: int | None):
    """Route a gate-deliverable form into the RACI chain (form_signoff).

    Mirrors _create_phase_approval (releases.py): the ApprovalRequest carries
    the phase in target_phase and the form marker in the description; the
    step is auto-assigned to the holder of the phase's gate role on this
    project (unassigned when nobody holds it, so it can be claimed later).
    Returns the created request, or None when the form is not a gate
    deliverable or is already linked.
    """
    if _form_signoff_request(db, instance):
        return None  # one chain per form
    gate = _form_gate(db, instance, tenant_id)
    if not gate or not gate[1]:
        return None
    phase, gate_role, deliverable = gate
    template = db.query(FormTemplate).filter(FormTemplate.id == instance.template_id).first()

    approval = ApprovalRequest(
        tenant_id=tenant_id,
        project_id=instance.project_id,
        title=f"Form sign-off: {template.name} — {phase} gate",
        description=(
            f"Sign-off for the {phase} gate deliverable \"{deliverable}\" "
            f"({template.name}).\n\nForm instance #{instance.id} "
            f"{_form_marker(instance.id)}"
        ),
        request_type="form_signoff",
        requested_by=current_user.id,
        target_phase=phase,
    )
    db.add(approval)
    db.commit()
    db.refresh(approval)

    # Auto-assign the gate-role holder on this project (the _create_phase_approval
    # pattern; tenant-scoped — same-named roles exist per tenant).
    approver_id = None
    role = tenant_scoped(db, Role, tenant_id or instance.tenant_id).filter(
        Role.name == gate_role
    ).first()
    if role:
        assignment = db.query(RoleAssignment).filter(
            RoleAssignment.role_id == role.id,
            RoleAssignment.project_id == instance.project_id,
        ).first()
        if assignment:
            approver_id = assignment.user_id

    db.add(ApprovalStep(
        tenant_id=tenant_id,
        request_id=approval.id,
        step_order=1,
        role_name=gate_role,
        approver_id=approver_id,  # auto-assigned to the gate-role holder
    ))
    db.commit()
    return approval


def _require_signoff_permission(db: Session, instance: FormInstance, current_user: User) -> None:
    """Approve/reject is a SIGN-OFF — manager-level or the designated approver.

    Form sign-offs gate lifecycle phases; leaving them open to ANY
    authenticated user let a plain member bypass the RACI chain entirely.
    """
    project = db.query(Project).filter(Project.id == instance.project_id).first()
    if can_manage_project(current_user, project, db):
        return
    request = _form_signoff_request(db, instance)
    if request:
        designated = (
            db.query(ApprovalStep)
            .filter(
                ApprovalStep.request_id == request.id,
                ApprovalStep.status == "Pending",
                ApprovalStep.approver_id == current_user.id,
            )
            .first()
        )
        if designated:
            return
    raise HTTPException(
        status_code=403,
        detail="Only the project manager/tenant admin or the designated form approver can sign off this form",
    )


def _decide_form_signoff(db: Session, instance: FormInstance, current_user: User, approved: bool) -> None:
    """Run the sign-off through the linked form_signoff chain.

    The FormInstance status update stays, but the decision flows through the
    gate chain: the pending step flips, the artifact chain records it (gate
    event), and the request closes Approved/Rejected when no pending steps
    remain. A chain that is not Pending (already closed) is left alone.
    """
    from sqlalchemy.sql import func

    from app.services.artifact_chain import append_artifact
    from app.services.notifications import log_activity

    request = _form_signoff_request(db, instance)
    if not request or request.status != "Pending":
        return
    step = (
        db.query(ApprovalStep)
        .filter(ApprovalStep.request_id == request.id, ApprovalStep.status == "Pending")
        .order_by(ApprovalStep.step_order)
        .first()
    )
    if not step:
        return

    action = "approved" if approved else "rejected"
    step.status = "Approved" if approved else "Rejected"
    step.approver_id = current_user.id
    step.decided_at = func.now()

    tid = request.tenant_id or instance.tenant_id
    append_artifact(
        db, tid, "approval_request", request.id, action,
        actor_id=current_user.id, actor_name=current_user.name,
        payload={
            "step_id": step.id, "step_order": step.step_order,
            "role": step.role_name, "form_instance_id": instance.id,
            "title": request.title, "target_phase": request.target_phase,
        },
        artifact_type="gate_event",
    )
    append_artifact(
        db, tid, "form_instance", instance.id, action,
        actor_id=current_user.id, actor_name=current_user.name,
        payload={"approval_id": request.id, "role": step.role_name, "status": instance.status},
    )

    remaining = (
        db.query(ApprovalStep)
        .filter(ApprovalStep.request_id == request.id, ApprovalStep.status == "Pending")
        .order_by(ApprovalStep.step_order)
        .all()
    )
    if remaining:
        request.current_step = remaining[0].step_order
    else:
        request.status = "Approved" if approved else "Rejected"
        log_activity(db, current_user.id, current_user.name, request.project_id,
                     "approval", request.id, action,
                     f"{'Approved' if approved else 'Rejected'}: {request.title} ({step.role_name})")
    db.commit()


@router.get("/forms/templates", response_model=list[FormTemplateResponse])
def list_templates(db: Session = Depends(get_db), current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    """List all available form templates."""
    templates = tenant_scoped(db, FormTemplate, current_tenant.id).all()
    # If no templates exist yet, seed them
    if not templates:
        from app.services.form_seeds import seed_form_templates
        seed_form_templates(db)
        # Set tenant_id on seeded templates
        db.query(FormTemplate).filter(FormTemplate.tenant_id.is_(None)).update({FormTemplate.tenant_id: current_tenant.id})
        db.commit()
        templates = tenant_scoped(db, FormTemplate, current_tenant.id).all()
    return templates


@router.post("/projects/{project_id}/forms", response_model=FormInstanceResponse, status_code=201)
def create_form_instance(
    project_id: int,
    form: FormInstanceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create a new form instance from a template."""
    if not tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first():
        raise HTTPException(status_code=404, detail="Project not found")
    if form.project_id != project_id:
        raise HTTPException(status_code=400, detail="project_id mismatch")

    template = tenant_scoped(db, FormTemplate, current_tenant.id).filter(FormTemplate.id == form.template_id).first()
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")

    instance = FormInstance(
        template_id=form.template_id,
        project_id=project_id,
        backlog_item_id=form.backlog_item_id,
        data={},
        created_by=current_user.id,
        tenant_id=current_tenant.id,
    )
    db.add(instance)
    db.commit()
    db.refresh(instance)
    return instance


@router.get("/projects/{project_id}/forms", response_model=list[FormInstanceWithTemplateResponse])
def list_project_forms(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """List all form instances for a project."""
    instances = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.project_id == project_id).all()
    for inst in instances:
        inst.template = tenant_scoped(db, FormTemplate, current_tenant.id).filter(FormTemplate.id == inst.template_id).first()
    return instances


@router.get("/forms/{form_id}", response_model=FormInstanceWithTemplateResponse)
def get_form_instance(
    form_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Get a form instance with its template."""
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    instance.template = tenant_scoped(db, FormTemplate, current_tenant.id).filter(FormTemplate.id == instance.template_id).first()
    return instance


@router.put("/forms/{form_id}", response_model=FormInstanceResponse)
def update_form_instance(
    form_id: int,
    form_update: FormInstanceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Update form field data."""
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    if form_update.data is not None:
        instance.data = form_update.data
    db.commit()
    db.refresh(instance)
    return instance


@router.post("/forms/{form_id}/submit", response_model=FormInstanceResponse)
def submit_form(
    form_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Submit a form (Draft → Submitted)."""
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    if instance.status != "Draft":
        raise HTTPException(status_code=400, detail=f"Cannot submit form in '{instance.status}' status")
    instance.status = "Submitted"
    db.commit()
    db.refresh(instance)
    # When this form IS a lifecycle gate deliverable, route its sign-off into
    # the RACI chain (form_signoff) — submit is the routing moment.
    _link_form_signoff(db, instance, current_user, current_tenant.id)
    return instance


@router.post("/forms/{form_id}/approve", response_model=FormInstanceResponse)
def approve_form(
    form_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Approve a submitted form (Submitted → Approved) — a RACI sign-off.

    Manager-level (can_manage_project) or the designated form approver only;
    the decision flows through the linked form_signoff chain (gate chain,
    artifact chain, audit).
    """
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    _require_signoff_permission(db, instance, current_user)
    if instance.status != "Submitted":
        raise HTTPException(status_code=400, detail=f"Cannot approve form in '{instance.status}' status")
    instance.status = "Approved"
    _decide_form_signoff(db, instance, current_user, approved=True)
    db.commit()
    db.refresh(instance)
    return instance


@router.post("/forms/{form_id}/reject", response_model=FormInstanceResponse)
def reject_form(
    form_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Reject a submitted form (Submitted → Rejected) — a RACI sign-off.

    Manager-level (can_manage_project) or the designated form approver only;
    the decision flows through the linked form_signoff chain (gate chain,
    artifact chain, audit).
    """
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    _require_signoff_permission(db, instance, current_user)
    if instance.status not in ("Submitted", "Approved"):
        raise HTTPException(status_code=400, detail=f"Cannot reject form in '{instance.status}' status")
    instance.status = "Rejected"
    _decide_form_signoff(db, instance, current_user, approved=False)
    db.commit()
    db.refresh(instance)
    return instance


@router.delete("/forms/{form_id}", status_code=204)
def delete_form_instance(
    form_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Delete a form instance."""
    instance = tenant_scoped(db, FormInstance, current_tenant.id).filter(FormInstance.id == form_id).first()
    if not instance:
        raise HTTPException(status_code=404, detail="Form instance not found")
    db.delete(instance)
    db.commit()
