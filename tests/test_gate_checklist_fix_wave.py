"""Gate checklist evidence wave — the verifiable gate checklist (P1 fix).

The 5-lens review P1: gate approvals carried an advisory checklist rendered
as STATIC TEXT into the approval description — the approver could not record
per-item verification or attach evidence, and nothing on the advance path
consulted computed readiness, so a release gate could be approved with zero
evidence. These tests pin the fix: seeding (lifecycle + readiness items),
the verified toggle (approver OK, others 403), approve blocked while
readiness items are unverified (422), approve OK once verified, and tenant
isolation. Hermetic: in-memory sqlite, no live DB, no LLM.
"""
from sqlalchemy import text

import app.models  # noqa: F401 — register all models with Base
from app.models.approval import ApprovalChecklistItem, ApprovalRequest
from app.models.backlog_item import BacklogItem
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.auth import create_access_token, hash_password
from app.services.lifecycle import SOFTWARE_RELEASE_GATES
from app.services.release_machine import advance_release_phase


def _project(db, auth_user, name, project_type=None):
    project = Project(name=name, client_id=1, tenant_id=auth_user["tenant"].id)
    if project_type:
        project.project_type = project_type
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def _gate_approval(db, auth_user, release):
    """The gate approval the advance machine created for this release."""
    return db.query(ApprovalRequest).filter(
        ApprovalRequest.release_id == release.id,
    ).first()


# ── Model: defaults + cascade ────────────────────────────────────────────


def test_checklist_item_defaults(db):
    """verified defaults False, source defaults 'lifecycle' (advisory)."""
    request = ApprovalRequest(project_id=1, title="T", request_type="release")
    db.add(request)
    db.commit()
    db.refresh(request)
    item = ApprovalChecklistItem(request_id=request.id, text="Requirements signed off")
    db.add(item)
    db.commit()
    db.refresh(item)
    assert item.verified is False
    assert item.source == "lifecycle"
    assert item.verified_by is None
    assert item.verified_at is None
    assert item.evidence_url is None


def test_checklist_items_cascade_on_approval_delete(db, auth_user):
    """Deleting the approval cascades to its checklist items (FK ondelete).

    SQLite enforces FKs per connection; the suite shares one connection
    (StaticPool), so the enforcement is scoped to this test and restored
    (the test_data_model_fix_wave pattern)."""
    tenant = auth_user["tenant"]
    project = _project(db, auth_user, "Cascade P")
    request = ApprovalRequest(
        project_id=project.id, title="T", request_type="release",
        tenant_id=tenant.id,
    )
    db.add(request)
    db.commit()
    db.refresh(request)
    db.add(ApprovalChecklistItem(
        request_id=request.id, text="item", source="readiness",
        tenant_id=tenant.id,
    ))
    db.add(ApprovalChecklistItem(
        request_id=request.id, text="advisory", source="lifecycle",
        tenant_id=tenant.id,
    ))
    db.commit()
    rid = request.id

    db.execute(text("PRAGMA foreign_keys=ON"))
    try:
        db.delete(request)
        db.commit()
        assert db.query(ApprovalChecklistItem).filter(
            ApprovalChecklistItem.request_id == rid,
        ).count() == 0
    finally:
        db.rollback()
        db.execute(text("PRAGMA foreign_keys=OFF"))
        db.commit()


# ── Seeding: lifecycle + readiness items ────────────────────────────────


def test_gate_seeds_lifecycle_checklist(db, auth_user):
    """The advance machine's gate approval seeds the lifecycle template's
    checklist for the phase (source='lifecycle', all unverified)."""
    tenant, user = auth_user["tenant"], auth_user["user"]
    project = _project(db, auth_user, "Seed P")
    release = Release(tenant_id=tenant.id, project_id=project.id, version="1.0.0", name="Seed", status="Planning")
    db.add(release)
    db.commit()
    db.refresh(release)

    result = advance_release_phase(db, tenant, user, release)
    assert result["approval_status"] == "created"

    approval = _gate_approval(db, auth_user, release)
    items = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
    ).all()
    lifecycle = [i for i in items if i.source == "lifecycle"]
    expected = SOFTWARE_RELEASE_GATES["Planning"][2]
    assert sorted(i.text for i in lifecycle) == sorted(expected)
    assert all(i.verified is False for i in lifecycle)
    assert all(i.tenant_id == tenant.id for i in lifecycle)


def test_gate_seeds_readiness_items_from_computed_signals(db, auth_user):
    """A release past its target date with an incomplete bundled item seeds
    BLOCKING readiness items (source='readiness') alongside the advisory
    lifecycle items — the readiness bundle's at-risk/incomplete signals."""
    from datetime import date, timedelta

    tenant, user = auth_user["tenant"], auth_user["user"]
    project = _project(db, auth_user, "Readiness P")
    release = Release(
        tenant_id=tenant.id, project_id=project.id, version="2.0.0", name="Late",
        status="Planning", target_date=(date.today() - timedelta(days=3)).isoformat(),
    )
    db.add(release)
    db.commit()
    db.refresh(release)
    item = BacklogItem(tenant_id=tenant.id, project_id=project.id, title="Unfinished feature")
    db.add(item)
    db.commit()
    db.refresh(item)
    db.add(ReleaseItem(release_id=release.id, backlog_item_id=item.id, tenant_id=tenant.id))
    db.commit()

    advance_release_phase(db, tenant, user, release)

    approval = _gate_approval(db, auth_user, release)
    readiness = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
        ApprovalChecklistItem.source == "readiness",
    ).all()
    texts = [i.text for i in readiness]
    assert any("target date" in t and "has passed" in t for t in texts)
    assert any("not complete" in t and "Unfinished feature" in t for t in texts)
    assert all(i.verified is False for i in readiness)
    # Lifecycle items are still seeded alongside
    lifecycle = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
        ApprovalChecklistItem.source == "lifecycle",
    ).count()
    assert lifecycle == len(SOFTWARE_RELEASE_GATES["Planning"][2])


def test_clean_release_seeds_no_readiness_items(db, auth_user):
    """A release with no computed signals seeds zero readiness items — the
    advisory lifecycle checklist alone (nothing blocking, nothing invented)."""
    tenant, user = auth_user["tenant"], auth_user["user"]
    project = _project(db, auth_user, "Clean P")
    release = Release(tenant_id=tenant.id, project_id=project.id, version="3.0.0", name="Clean", status="Planning")
    db.add(release)
    db.commit()
    db.refresh(release)

    advance_release_phase(db, tenant, user, release)

    approval = _gate_approval(db, auth_user, release)
    readiness = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
        ApprovalChecklistItem.source == "readiness",
    ).count()
    assert readiness == 0


def test_next_phase_approval_also_seeds(db, auth_user):
    """The _create_phase_approval path (the NEXT gate after an approve)
    seeds the same checklist — every gate creation seeds, not just the first."""
    from app.services.lifecycle import SOFTWARE_RELEASE_GATES

    tenant, user = auth_user["tenant"], auth_user["user"]
    project = _project(db, auth_user, "Next P")
    release = Release(tenant_id=tenant.id, project_id=project.id, version="4.0.0", name="Next", status="Planning")
    db.add(release)
    db.commit()
    db.refresh(release)

    from app.routers.releases import _create_phase_approval

    created = _create_phase_approval(db, release, user, tenant.id)
    approval = db.query(ApprovalRequest).filter(ApprovalRequest.id == created["id"]).first()
    items = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
    ).all()
    lifecycle = sorted(i.text for i in items if i.source == "lifecycle")
    assert lifecycle == sorted(SOFTWARE_RELEASE_GATES["Planning"][2])


# ── API: GET carries the checklist, PATCH toggles, approve blocks ───────


def _gate_via_api(db, auth_user, client, target_date=None, incomplete_item=False):
    """Create a release + advance via the API — the gate approval with its
    seeded checklist, addressed through the router surface."""
    tenant = auth_user["tenant"]
    project = _project(db, auth_user, "API Gate P")
    release = Release(
        tenant_id=tenant.id, project_id=project.id, version="5.0.0", name="API",
        status="Planning", target_date=target_date,
    )
    db.add(release)
    db.commit()
    db.refresh(release)
    if incomplete_item:
        item = BacklogItem(tenant_id=tenant.id, project_id=project.id, title="Outstanding item")
        db.add(item)
        db.commit()
        db.refresh(item)
        db.add(ReleaseItem(release_id=release.id, backlog_item_id=item.id, tenant_id=tenant.id))
        db.commit()

    resp = client.post(f"/api/releases/{release.id}/advance")
    assert resp.status_code == 200, resp.text
    return release, resp.json()


def _member_user(db, auth_user, email, role="member"):
    """A second user in the SAME tenant with no manage rights."""
    tenant = auth_user["tenant"]
    user = User(
        email=email, name=f"Member {email}",
        hashed_password=hash_password("MemberPass123!"),
        active_tenant_id=tenant.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role=role))
    db.commit()
    return user


def _client_for(user):
    from fastapi.testclient import TestClient

    from app.main import app

    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"})
    return tc


def test_get_returns_checklist_with_approval(db, auth_user, client):
    """GET /api/approvals/{id} carries the seeded checklist items."""
    release, _ = _gate_via_api(db, auth_user, client)
    approval = _gate_approval(db, auth_user, release)

    resp = client.get(f"/api/approvals/{approval.id}")
    assert resp.status_code == 200
    checklist = resp.json()["checklist"]
    assert len(checklist) > 0
    sources = {i["source"] for i in checklist}
    assert "lifecycle" in sources
    assert all(i["verified"] is False for i in checklist)


def test_verify_toggle_by_approver(db, auth_user, client):
    """The approver records verification: PATCH toggles verified, stamps
    verified_by/verified_at, and accepts an evidence link."""
    release, _ = _gate_via_api(db, auth_user, client)
    approval = _gate_approval(db, auth_user, release)
    item = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
    ).first()

    resp = client.patch(
        f"/api/approvals/{approval.id}/checklist/{item.id}",
        json={"verified": True, "evidence_url": "/proofs/42"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["verified"] is True
    assert data["verified_by"] == auth_user["user"].id
    assert data["verified_by_name"] == auth_user["user"].name
    assert data["verified_at"] is not None
    assert data["evidence_url"] == "/proofs/42"

    db.refresh(item)
    assert item.verified is True

    # Toggle back off clears the verification stamp
    resp = client.patch(f"/api/approvals/{approval.id}/checklist/{item.id}", json={"verified": False})
    assert resp.status_code == 200
    assert resp.json()["verified"] is False
    assert resp.json()["verified_by"] is None
    assert resp.json()["verified_at"] is None


def test_verify_toggle_blocked_for_non_approver(db, auth_user, client):
    """A same-tenant user who is neither the step's approver nor a project
    manager gets 403 — verification is not claimable by anyone."""
    release, _ = _gate_via_api(db, auth_user, client)
    approval = _gate_approval(db, auth_user, release)
    item = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
    ).first()

    member = _member_user(db, auth_user, "member1@pmo.test")
    member_client = _client_for(member)

    resp = member_client.patch(
        f"/api/approvals/{approval.id}/checklist/{item.id}", json={"verified": True},
    )
    assert resp.status_code == 403
    db.refresh(item)
    assert item.verified is False


def test_approve_blocked_while_readiness_items_unverified(db, auth_user, client):
    """approve_step 422s while any readiness item is unverified — the
    outstanding items are listed in the detail."""
    from datetime import date, timedelta

    release, _ = _gate_via_api(
        db, auth_user, client,
        target_date=(date.today() - timedelta(days=1)).isoformat(),
        incomplete_item=True,
    )
    approval = _gate_approval(db, auth_user, release)
    from app.models.approval import ApprovalStep

    approval_step = db.query(ApprovalStep).filter(
        ApprovalStep.request_id == approval.id, ApprovalStep.status == "Pending",
    ).first()

    resp = client.post(f"/api/approvals/{approval.id}/steps/{approval_step.id}/approve", json={})
    assert resp.status_code == 422
    assert "readiness checklist item" in resp.json()["detail"]
    assert "has passed" in resp.json()["detail"]  # the outstanding items are listed
    db.refresh(approval)
    assert approval.status == "Pending"  # the gate held


def test_approve_ok_once_verified(db, auth_user, client):
    """Once every readiness item is verified, the approve succeeds — the
    release advances (the gate decision consulted computed readiness)."""
    from datetime import date, timedelta

    from app.models.approval import ApprovalStep

    release, _ = _gate_via_api(
        db, auth_user, client,
        target_date=(date.today() - timedelta(days=1)).isoformat(),
        incomplete_item=True,
    )
    approval = _gate_approval(db, auth_user, release)
    approval_step = db.query(ApprovalStep).filter(
        ApprovalStep.request_id == approval.id, ApprovalStep.status == "Pending",
    ).first()

    for item in db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
        ApprovalChecklistItem.source == "readiness",
    ).all():
        resp = client.patch(f"/api/approvals/{approval.id}/checklist/{item.id}", json={"verified": True})
        assert resp.status_code == 200

    resp = client.post(f"/api/approvals/{approval.id}/steps/{approval_step.id}/approve", json={})
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "Approved"
    db.refresh(release)
    assert release.status == "In Progress"


def test_lifecycle_items_stay_optional(db, auth_user, client):
    """Advisory items (source='lifecycle') never block — an approval whose
    checklist has only lifecycle items approves with zero of them verified."""
    from app.models.approval import ApprovalStep

    release, _ = _gate_via_api(db, auth_user, client)
    approval = _gate_approval(db, auth_user, release)
    approval_step = db.query(ApprovalStep).filter(
        ApprovalStep.request_id == approval.id, ApprovalStep.status == "Pending",
    ).first()
    readiness = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
        ApprovalChecklistItem.source == "readiness",
    ).count()
    assert readiness == 0  # clean release — only the advisory checklist

    resp = client.post(f"/api/approvals/{approval.id}/steps/{approval_step.id}/approve", json={})
    assert resp.status_code == 200
    db.refresh(release)
    assert release.status == "In Progress"


def test_checklist_tenant_isolation(db, auth_user, client):
    """Another tenant's user sees neither the approval nor its checklist —
    GET 404s and the PATCH cannot reach the item."""
    release, _ = _gate_via_api(db, auth_user, client)
    approval = _gate_approval(db, auth_user, release)
    item = db.query(ApprovalChecklistItem).filter(
        ApprovalChecklistItem.request_id == approval.id,
    ).first()

    other_tenant = Tenant(name="Other Co", slug="other-co", plan="enterprise")
    db.add(other_tenant)
    db.commit()
    db.refresh(other_tenant)
    outsider = User(
        email="outsider@pmo.test", name="Outsider",
        hashed_password=hash_password("OutsiderPass123!"),
        active_tenant_id=other_tenant.id,
    )
    db.add(outsider)
    db.commit()
    db.refresh(outsider)
    db.add(TenantMembership(user_id=outsider.id, tenant_id=other_tenant.id, role="owner"))
    db.commit()

    outsider_client = _client_for(outsider)
    assert outsider_client.get(f"/api/approvals/{approval.id}").status_code == 404
    resp = outsider_client.patch(
        f"/api/approvals/{approval.id}/checklist/{item.id}", json={"verified": True},
    )
    assert resp.status_code == 404
    db.refresh(item)
    assert item.verified is False


def test_migration_creates_checklist_table_with_model_columns(tmp_path):
    """The revision chained from a3c7e9f1b5d2 creates the table the model
    registers (upgraded to THIS revision — a sibling wave may also chain
    from the same parent, so 'head' would be ambiguous mid-flight)."""
    from pathlib import Path

    from alembic.config import Config
    from sqlalchemy import create_engine, inspect

    from alembic import command
    from app.database import Base

    repo_root = Path(__file__).resolve().parent.parent
    cfg = Config(str(repo_root / "alembic.ini"))
    cfg.set_main_option("script_location", str(repo_root / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{tmp_path / 'gate.db'}")
    command.upgrade(cfg, "b8d2f4a6c1e3")

    engine = create_engine(f"sqlite:///{tmp_path / 'gate.db'}")
    columns = {c["name"] for c in inspect(engine).get_columns("approval_checklist_items")}
    model_columns = set(Base.metadata.tables["approval_checklist_items"].columns.keys())
    assert columns == model_columns
