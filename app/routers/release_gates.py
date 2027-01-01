"""Release gate & approval-chain helpers — the gate subdomain of the releases family.

Extracted from app/routers/releases.py (the bodies are a VERBATIM move):
- _compute_phase_gates / _is_checklist_item_satisfied — the phase-gate
  checklist display, consumed by the release detail route (release_crud.py)
  and the sign-off PDF (release_signoff.py).
- _release_readiness_signals / _seed_gate_checklist / _create_phase_approval —
  gate auto-assignment + verifiable checklist seeding, consumed by the advance
  machine (services/release_machine.py) and the approvals/guest_links routers.

No routes here — the release CRUD lives in release_crud.py. Every helper is
re-exported from app/routers/releases.py so import paths stay valid.
"""
from sqlalchemy.orm import Session

from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.user import User
from app.services.lifecycle import get_effective_lifecycle, release_gate
from app.services.scope import tenant_scoped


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
                f"{len(outstanding)} bundled release item{'' if len(outstanding) == 1 else 's'} not complete: {shown}{more}"
            )

    # 3. Plan-vs-target drift — the release_drift section (schedule.py CPM).
    project = db.query(Project).filter(Project.id == release.project_id).first()
    gantt = project_schedule(db, release.project_id, tenant_id, getattr(project, "project_type", None))
    for row in gantt.get("releases", []):
        if row.get("id") == release.id and row.get("drift_days"):
            signals.append(f"Release is drifting {row['drift_days']} day{'' if row['drift_days'] == 1 else 's'} past plan")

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

    # Client acceptance: while in UAT, a client with portal users decides first.
    from app.services.client_gate import ensure_client_step
    if ensure_client_step(db, release):
        db.commit()

    return {"id": approval.id, "role": gate_role, "approver_id": approver_id}
