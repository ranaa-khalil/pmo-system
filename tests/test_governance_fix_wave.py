"""Governance fix wave — TDD (P1 fixes).

P1. Four drifting role vocabularies; AI/marketing/operations gate roles
  didn't exist → gates silently degraded to claim-by-anyone:
  - app/seed.py's registry carries the three lifecycle gate leads
    ('Data/ML Lead', 'Content Lead', 'Operations Lead') and the alembic data
    revision backfills them for every existing tenant (idempotent, NOT
    EXISTS) — so a gate role resolves to a Role row and auto-assignment
    finds the holder instead of leaving the step claimable by anyone.
  - agents._KNOWN_ROLES IS the seeded registry (imported, one vocabulary) —
    an NL rule can never notify a role the gates can't resolve.
  - the approval docstring lists the seeded registry, not the stale V2.0 set.
P1. Form sign-offs bypassed the RACI chain; approve_form had no permission
  check: approve/reject now requires can_manage_project or a form-designated
  approver, and a gate-deliverable form routes its sign-off through an
  ApprovalRequest (request_type='form_signoff') linked to the FormInstance —
  gate chain, artifact chain, audit.
"""
import importlib.util
from pathlib import Path

from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

import app.models  # noqa: F401
from alembic import command
from app.database import Base
from app.main import app
from app.models.activity_log import ActivityLog
from app.models.approval import ApprovalRequest, ApprovalStep
from app.models.form_template import FormTemplate
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.artifact_chain import verify_chain
from app.services.auth import create_access_token, hash_password

REPO_ROOT = Path(__file__).resolve().parent.parent
ALEMBIC_INI = REPO_ROOT / "alembic.ini"
NEW_HEAD = "k7a9c1e3f5b8"  # Revision J (app_docs: the design frontend's saved data) — chains after Revision H
BACKFILL_FILE = "a3c7e9f1b5d2_gate_role_registry_backfill_ai_marketing_ops.py"
PRE_WAVE_HEAD = "a9b3d5f7c1e8"
GATE_ROLES = ("Data/ML Lead", "Content Lead", "Operations Lead")


def _alembic_config(db_url: str) -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.set_main_option("script_location", str(REPO_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _member_user(db, tenant_id: int, email: str, name: str) -> User:
    """A plain tenant member (no manager rights, no assignments)."""
    user = User(
        email=email, name=name, hashed_password=hash_password("MemberPass123!"),
        system_role="member", is_active=True, active_tenant_id=tenant_id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(TenantMembership(user_id=user.id, tenant_id=tenant_id, role="member"))
    db.commit()
    return user


def _user_client(user: User) -> TestClient:
    """A second authenticated client (same overridden DB, own identity)."""
    tc = TestClient(app)
    tc.headers.update({"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"})
    return tc


# ══ P1 #1: the role vocabularies are ONE registry ═══════════════════════


class TestRoleRegistryUnification:
    def test_seed_registry_carries_the_gate_roles(self, db, auth_user):
        """The three lifecycle gate leads are in the seeded per-tenant registry."""
        from app.seed import RACI_ROLES, seed_raci_roles_for_tenant

        names = [name for name, _ in RACI_ROLES]
        for role in GATE_ROLES:
            assert role in names

        tid = auth_user["tenant"].id
        added = seed_raci_roles_for_tenant(db, tid)
        db.commit()
        assert added == 15
        rows = {r.name for r in db.query(Role).filter(Role.tenant_id == tid).all()}
        assert set(GATE_ROLES) <= rows
        # idempotent: a second pass seeds nothing
        assert seed_raci_roles_for_tenant(db, tid) == 0

    def test_agents_known_roles_is_the_seeded_registry(self):
        """The parser vocabulary IS the seeded registry (imported, not mirrored)."""
        from app.routers.agents import _KNOWN_ROLES
        from app.seed import RACI_ROLES

        assert _KNOWN_ROLES == [name.lower() for name, _ in RACI_ROLES]
        # the drifted V2.0 aliases are gone — they resolve to no Role row,
        # which is exactly the drift that degraded gates to claim-by-anyone
        for drifted in ("release manager", "security officer", "dev lead",
                        "stakeholder", "gate owner", "pm"):
            assert drifted not in _KNOWN_ROLES

    def test_parser_maps_gate_role_mentions_to_registry_names(self):
        """NL mentions of the gate leads map to their CANONICAL registry names."""
        from app.routers.agents import generate_rule_draft

        draft = generate_rule_draft(
            "When an approval has been sitting in a gate for 24 hours, notify the Data/ML Lead"
        )
        assert draft["actions"][0] == {"type": "notify", "role": "Data/ML Lead"}

        draft = generate_rule_draft(
            "When a campaign is stuck in a gate for 3 days, notify the Content Lead"
        )
        assert any(a.get("role") == "Content Lead" for a in draft["actions"])

        draft = generate_rule_draft(
            "If an ops approval is aging in a gate, notify the Operations Lead"
        )
        assert any(a.get("role") == "Operations Lead" for a in draft["actions"])

    def test_approval_docstring_lists_the_seeded_registry(self):
        """The model docstring carries the seeded registry, not the V2.0 set."""
        import app.models.approval as approval_module
        from app.seed import RACI_ROLES

        doc = approval_module.__doc__ or ""
        for name, _ in RACI_ROLES:
            assert name in doc, f"{name} missing from the approval docstring"
        for stale in ("Security Officer", "Release Manager", "Dev Lead",
                      "Developer", "Stakeholder"):
            assert stale not in doc

    def test_gate_roles_backfilled_for_every_tenant_and_idempotent(self, tmp_path):
        """The data revision backfills the three gate roles for EVERY existing
        tenant; a re-run seeds nothing (NOT EXISTS guard)."""
        db_url = f"sqlite:///{tmp_path / 'gate_roles.db'}"
        engine = create_engine(db_url)
        Base.metadata.create_all(bind=engine)  # the bootstrap schema
        with Session(engine) as s:
            t1, t2 = Tenant(name="One", slug="one"), Tenant(name="Two", slug="two")
            s.add_all([t1, t2])
            s.commit()
            s.refresh(t1)
            s.refresh(t2)
            t1_id, t2_id = t1.id, t2.id

        cfg = _alembic_config(db_url)
        command.stamp(cfg, PRE_WAVE_HEAD)  # everything before this wave
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == NEW_HEAD

        with Session(engine) as s:
            for tid in (t1_id, t2_id):
                names = {r.name for r in s.query(Role).filter(Role.tenant_id == tid).all()}
                assert set(GATE_ROLES) <= names

        # Idempotent: re-running the backfill seeds nothing (the revision
        # module is loaded by file path — alembic/versions is not a package)
        with engine.connect() as conn:
            before = conn.execute(text("SELECT count(*) FROM roles")).scalar()
            spec = importlib.util.spec_from_file_location(
                "gate_role_backfill_rev",
                REPO_ROOT / "alembic" / "versions" / BACKFILL_FILE,
            )
            rev = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(rev)
            rev._backfill_gate_roles(conn)
            after = conn.execute(text("SELECT count(*) FROM roles")).scalar()
        assert before == after
        engine.dispose()

    def test_ai_release_gate_auto_assigns_the_role_holder(self, client, db, auth_user):
        """An AI release's Data/ML Lead gate auto-assigns to the role holder —
        no claim-by-anyone."""
        from app.seed import seed_raci_roles_for_tenant

        tenant = auth_user["tenant"]
        assert seed_raci_roles_for_tenant(db, tenant.id) > 0
        db.commit()
        specialist = _member_user(db, tenant.id, "ml.lead@pmo.test", "ML Lead")

        cid = client.post("/api/clients", json={"name": "AI Gate Client"}).json()["id"]
        pid = client.post("/api/projects", json={
            "name": "AI Gate Project", "client_id": cid, "project_type": "ai",
        }).json()["id"]

        roles = client.get("/api/roles").json()
        ml_role = next(r for r in roles if r["name"] == "Data/ML Lead")
        assert client.post(f"/api/projects/{pid}/assignments", json={
            "user_id": specialist.id, "role_id": ml_role["id"], "project_id": pid,
        }).status_code == 201

        rid = client.post(f"/api/projects/{pid}/releases", json={
            "version": "1.0.0", "name": "AI Launch",
        }).json()["id"]

        # Gate 1: Business Understanding → Product Manager (unassigned — the
        # admin claims it, the pre-existing claim path for unassigned steps)
        r1 = client.post(f"/api/releases/{rid}/advance").json()
        assert r1["approval_status"] == "created"
        approval1 = client.get(f"/api/approvals/{r1['approval_id']}").json()
        step1 = approval1["steps"][0]
        assert step1["role_name"] == "Product Manager"
        assert client.post(
            f"/api/approvals/{r1['approval_id']}/steps/{step1['id']}/approve", json={},
        ).status_code == 200

        # The approval ADVANCED the release and _create_phase_approval created
        # the next gate: leaving 'Data Readiness & Processing' → Data/ML Lead,
        # AUTO-ASSIGNED to the holder (the registry row now exists).
        approvals = client.get(f"/api/projects/{pid}/approvals").json()
        gate2 = next(a for a in approvals
                     if a["target_phase"] == "Model Development & Training")
        step2 = gate2["steps"][0]
        assert step2["role_name"] == "Data/ML Lead"
        assert step2["approver_id"] == specialist.id

        # A tenant user WITHOUT the role cannot claim the assigned gate
        outsider = _member_user(db, tenant.id, "outsider@pmo.test", "Outsider")
        resp = _user_client(outsider).post(
            f"/api/approvals/{gate2['id']}/steps/{step2['id']}/approve", json={},
        )
        assert resp.status_code == 403


# ══ P1 #2: form sign-offs go through the RACI chain ═════════════════════


class TestFormSignoffPermissions:
    def _project_with_gate_form(self, client, db, auth_user, template_name):
        """A project + a form instance from a template named after a gate
        deliverable (the lifecycle gate_deliverables name forms)."""
        tenant = auth_user["tenant"]
        cid = client.post("/api/clients", json={"name": "Form Gate Client"}).json()["id"]
        pid = client.post("/api/projects", json={
            "name": "Form Gate Project", "client_id": cid,
        }).json()["id"]
        template = FormTemplate(
            tenant_id=tenant.id, name=template_name, form_type="design_review",
            description="Gate deliverable form", field_schema=[],
        )
        db.add(template)
        db.commit()
        db.refresh(template)
        resp = client.post(f"/api/projects/{pid}/forms", json={
            "template_id": template.id, "project_id": pid,
        })
        assert resp.status_code == 201
        return pid, resp.json()["id"]

    def test_non_manager_cannot_approve_or_reject_a_form(self, client, db, auth_user):
        """A plain member (no manager rights, no assignment) gets 403 on both."""
        tenant = auth_user["tenant"]
        member = _member_user(db, tenant.id, "plain.member@pmo.test", "Plain Member")
        pid, fid = self._project_with_gate_form(client, db, auth_user, "Retrospective")
        client.post(f"/api/forms/{fid}/submit")

        tc = _user_client(member)
        resp = tc.post(f"/api/forms/{fid}/approve")
        assert resp.status_code == 403
        assert "sign off" in resp.json()["detail"]
        resp = tc.post(f"/api/forms/{fid}/reject")
        assert resp.status_code == 403
        # the form is untouched
        assert client.get(f"/api/forms/{fid}").json()["status"] == "Submitted"

        # managers still sign off
        resp = client.post(f"/api/forms/{fid}/approve")
        assert resp.status_code == 200
        assert resp.json()["status"] == "Approved"

    def test_form_gate_creates_the_linked_form_signoff_approval(self, client, db, auth_user):
        """Submitting a gate-deliverable form creates the form_signoff chain:
        request_type='form_signoff', the phase in target_phase, the form
        linked via the description marker, and the gate role on the step."""
        pid, fid = self._project_with_gate_form(client, db, auth_user, "Design review sign-off")

        client.post(f"/api/forms/{fid}/submit")

        req = db.query(ApprovalRequest).filter(
            ApprovalRequest.request_type == "form_signoff",
            ApprovalRequest.project_id == pid,
        ).first()
        assert req is not None
        assert req.target_phase == "Design"
        assert f"[form_instance:{fid}]" in (req.description or "")

        step = db.query(ApprovalStep).filter(ApprovalStep.request_id == req.id).first()
        assert step is not None
        assert step.role_name == "Product Owner"  # the Design gate role

    def test_form_gate_signoff_flows_through_the_chain(self, client, db, auth_user):
        """The gate-role holder signs off through the form; the decision lands
        in the gate chain, the artifact chain, and the audit."""
        from app.seed import seed_raci_roles_for_tenant

        tenant = auth_user["tenant"]
        seed_raci_roles_for_tenant(db, tenant.id)
        db.commit()
        holder = _member_user(db, tenant.id, "design.owner@pmo.test", "Design Owner")

        cid = client.post("/api/clients", json={"name": "Chain Client"}).json()["id"]
        pid = client.post("/api/projects", json={"name": "Chain Project", "client_id": cid}).json()["id"]
        po_role = next(r for r in client.get("/api/roles").json() if r["name"] == "Product Owner")
        assert client.post(f"/api/projects/{pid}/assignments", json={
            "user_id": holder.id, "role_id": po_role["id"], "project_id": pid,
        }).status_code == 201

        template = FormTemplate(
            tenant_id=tenant.id, name="Design review sign-off",
            form_type="design_review", field_schema=[],
        )
        db.add(template)
        db.commit()
        db.refresh(template)
        fid = client.post(f"/api/projects/{pid}/forms", json={
            "template_id": template.id, "project_id": pid,
        }).json()["id"]
        client.post(f"/api/forms/{fid}/submit")

        req = db.query(ApprovalRequest).filter(
            ApprovalRequest.request_type == "form_signoff",
            ApprovalRequest.project_id == pid,
        ).first()
        step = db.query(ApprovalStep).filter(ApprovalStep.request_id == req.id).first()
        assert step.approver_id == holder.id  # auto-assigned to the gate-role holder

        resp = _user_client(holder).post(f"/api/forms/{fid}/approve")
        assert resp.status_code == 200
        assert resp.json()["status"] == "Approved"

        db.refresh(req)
        db.refresh(step)
        assert req.status == "Approved"  # the chain closed with the decision
        assert step.status == "Approved" and step.approver_id == holder.id
        # artifact chain: the form's own hash-linked chain records the sign-off
        result = verify_chain(db, tenant.id, "form_instance", fid)
        assert result["valid"] and result["length"] >= 1
        result = verify_chain(db, tenant.id, "approval_request", req.id)
        assert result["valid"] and result["length"] >= 1
        # audit: the closed gate hit the activity feed
        log = db.query(ActivityLog).filter(
            ActivityLog.entity_type == "approval",
            ActivityLog.entity_id == req.id,
            ActivityLog.action == "approved",
        ).first()
        assert log is not None

    def test_designated_form_approver_can_sign_off_without_management_rights(self, client, db, auth_user):
        """The form-designated approver grant: the pending step's approver can
        sign off even without can_manage_project (no assignment left)."""
        from app.seed import seed_raci_roles_for_tenant

        tenant = auth_user["tenant"]
        seed_raci_roles_for_tenant(db, tenant.id)
        db.commit()
        holder = _member_user(db, tenant.id, "gate.owner@pmo.test", "Gate Owner")

        cid = client.post("/api/clients", json={"name": "Designate Client"}).json()["id"]
        pid = client.post("/api/projects", json={"name": "Designate Project", "client_id": cid}).json()["id"]
        po_role = next(r for r in client.get("/api/roles").json() if r["name"] == "Product Owner")
        assert client.post(f"/api/projects/{pid}/assignments", json={
            "user_id": holder.id, "role_id": po_role["id"], "project_id": pid,
        }).status_code == 201

        template = FormTemplate(
            tenant_id=tenant.id, name="Design review sign-off",
            form_type="design_review", field_schema=[],
        )
        db.add(template)
        db.commit()
        db.refresh(template)
        fid = client.post(f"/api/projects/{pid}/forms", json={
            "template_id": template.id, "project_id": pid,
        }).json()["id"]
        client.post(f"/api/forms/{fid}/submit")

        # strip the assignment — the holder is no longer a project manager;
        # the chain still designates them (pending step approver_id)
        db.query(RoleAssignment).filter(
            RoleAssignment.user_id == holder.id,
            RoleAssignment.project_id == pid,
        ).delete()
        db.commit()

        resp = _user_client(holder).post(f"/api/forms/{fid}/approve")
        assert resp.status_code == 200
        assert resp.json()["status"] == "Approved"

    def test_non_gate_form_submit_creates_no_approval(self, client, db, auth_user):
        """A form that is not a gate deliverable stays approval-free."""
        pid, fid = self._project_with_gate_form(client, db, auth_user, "Retrospective")
        client.post(f"/api/forms/{fid}/submit")
        assert db.query(ApprovalRequest).filter(
            ApprovalRequest.request_type == "form_signoff",
            ApprovalRequest.project_id == pid,
        ).count() == 0
