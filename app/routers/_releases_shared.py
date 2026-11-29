"""Shared plumbing of the releases router family — the release-advance side effects.

Extracted from app/routers/releases.py (the bodies are a VERBATIM move):
- _sync_release_items_to_phase — the release-level item sync the advance
  machine (services/release_machine.py) runs when a gate approves.
- PHASE_FORM_MAP / _auto_generate_form_for_phase / _get_or_create_form_template —
  the phase-form auto-generation.

No routes here. Every helper is re-exported from app/routers/releases.py.
"""
from datetime import datetime

from sqlalchemy.orm import Session

from app.models.project import Project
from app.models.release import Release
from app.services.lifecycle import release_sync_done_phases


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
