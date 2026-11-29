"""Gates / evidence / reporting fix wave — TDD (P1 + P2 fixes).

P1. Gate evidence pack is dead code:
  - create_approval_request FIRES the gate digest (AI evidence draft) right
    after the approval commits; a digest failure can never fail the approval.
  - the Draft Desk audience picker lists all five audiences (the backend
    already accepted all five) and the approval detail exposes a contextual
    'Gate evidence' entry that drafts the evidence pack for that project.
P2. Degraded fallback is audience-aware: client gets progress/upcoming-only
  (no internal jargon), approver_gate gets the deterministic evidence
  summary, others keep the plain snapshot.
P2. The decisions grounding bundle exists — open + recently-decided decision
  records per project, routed by fast-path + reasoned selection, rendered in
  digests, summarized for report prompts, citable in the drawer.
P2. team_daily digests also reach non-PM members with live task assignments.
"""

import json
from datetime import date
from pathlib import Path

import pytest

import app.models  # noqa: F401
from app.models.ai_interaction import AiInteraction
from app.models.approval import ApprovalRequest
from app.models.artifact_chain import ArtifactChain
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.decision_record import DecisionRecord
from app.models.milestone import Milestone
from app.models.notification import NotificationPreference
from app.models.project import Project
from app.models.roadmap import Roadmap
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.models.user_task import UserTask
from app.services import brief, copilot, digest, evidence, grounding


def _client_row(tenant, name):
    """A Client row — Project.client_id is NOT nullable."""
    return Client(tenant_id=tenant.id, name=name)


# ── P1 #1: the approval-creation flow fires the gate digest ─────────────


class TestGateDigestWiring:
    """create_approval_request → fire_gate_digest (best-effort)."""

    def _project(self, client):
        cid = client.post("/api/clients", json={"name": "Digest Client"}).json()["id"]
        return client.post("/api/projects", json={"name": "Digest Project", "client_id": cid}).json()["id"]

    def _approval_payload(self, pid, uid):
        return {
            "project_id": pid,
            "title": "v1.0 gate",
            "request_type": "release",
            "target_phase": "Ready for UAT",
            "steps": [
                {"role_name": "Product Owner", "step_order": 1, "approver_id": uid},
                {"role_name": "Tech Lead", "step_order": 2},
            ],
        }

    def test_approval_creation_fires_gate_digest(self, client, db, monkeypatch):
        """POST /approvals 201 → the AI evidence draft exists for the gate."""
        pid = self._project(client)
        uid = client.get("/api/auth/me").json()["id"]

        def fake_llm(*a, **k):
            return json.dumps({
                "release_notes": "What v1.0 delivers",
                "open_items": ["SSO login"],
                "test_evidence": "All suites green",
            })

        monkeypatch.setattr(evidence, "_call_llm", fake_llm)
        resp = client.post(f"/api/projects/{pid}/approvals", json=self._approval_payload(pid, uid))
        assert resp.status_code == 201, resp.text
        approval_id = resp.json()["id"]

        interactions = db.query(AiInteraction).filter(
            AiInteraction.project_id == pid, AiInteraction.kind == "evidence",
        ).all()
        assert len(interactions) == 1
        chain = db.query(ArtifactChain).filter(
            ArtifactChain.entity_type == "approval_request",
            ArtifactChain.entity_id == approval_id,
        ).order_by(ArtifactChain.seq).all()
        actions = [c.action for c in chain]
        assert "created" in actions
        assert "drafted" in actions
        assert any(c.artifact_type == "ai_draft" for c in chain)

    def test_digest_failure_never_fails_the_approval(self, client, monkeypatch):
        """The gate is committed first; a digest crash can't fail the POST."""

        def boom(*a, **k):
            raise RuntimeError("LLM quota exhausted")

        monkeypatch.setattr(digest, "fire_gate_digest", boom)
        pid = self._project(client)
        uid = client.get("/api/auth/me").json()["id"]
        resp = client.post(f"/api/projects/{pid}/approvals", json=self._approval_payload(pid, uid))
        assert resp.status_code == 201, resp.text
        data = resp.json()
        assert data["title"] == "v1.0 gate"
        assert data["target_phase"] == "Ready for UAT"
        steps = sorted(data["steps"], key=lambda s: s["step_order"])
        assert steps[0]["step_order"] == 1
        assert steps[0]["approver_name"] == "Test User"  # re-enriched after rollback

    def test_fire_receives_the_committed_row(self, client, monkeypatch):
        """The wiring passes the persisted ApprovalRequest row, its project,
        the tenant and the tenant's AI config."""
        pid = self._project(client)
        me = client.get("/api/auth/me").json()
        uid, tenant_id = me["id"], me["active_tenant_id"]

        captured = {}

        def fake_fire(db, tenant, project, approval, tenant_config=None):
            captured.update(tenant=tenant, project=project, approval=approval,
                            tenant_config=tenant_config)
            return {"digest_fired": True}

        monkeypatch.setattr(digest, "fire_gate_digest", fake_fire)
        client.post(f"/api/projects/{pid}/approvals", json=self._approval_payload(pid, uid))

        assert isinstance(captured["approval"], ApprovalRequest)
        assert captured["approval"].title == "v1.0 gate"
        assert captured["approval"].target_phase == "Ready for UAT"
        assert captured["project"].id == pid
        assert captured["tenant"].id == tenant_id
        assert captured["tenant_config"]["tenant_id"] == tenant_id


# ── P1 #2: the Draft Desk exposes all five audiences + a gate entry ─────


class TestGateEvidenceDraftDesk:
    """approver_gate is draftable like every other audience."""

    @pytest.fixture()
    def no_llm(self, monkeypatch):
        monkeypatch.setattr(
            "app.routers.reports.get_ai_config",
            lambda db, tid: {"ai_api_key": "", "ai_base_url": "", "ai_model": ""},
        )

    def test_draft_endpoint_accepts_approver_gate(self, client, no_llm):
        """POST /reports/draft {audience: approver_gate} renders the pack."""
        cid = client.post("/api/clients", json={"name": "Desk Client"}).json()["id"]
        pid = client.post("/api/projects", json={"name": "Desk Project", "client_id": cid}).json()["id"]

        resp = client.post(f"/api/projects/{pid}/reports/draft", json={"audience": "approver_gate"})
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["degraded"] is True  # computed without narrative
        assert data["markdown"].startswith("#")
        assert "Desk Project" in data["markdown"]
        assert "Gate evidence" in data["markdown"]

    def test_draft_endpoint_accepts_team_daily(self, client, no_llm):
        cid = client.post("/api/clients", json={"name": "Desk Client 2"}).json()["id"]
        pid = client.post("/api/projects", json={"name": "Desk Project 2", "client_id": cid}).json()["id"]
        resp = client.post(f"/api/projects/{pid}/reports/draft", json={"audience": "team_daily"})
        assert resp.status_code == 200, resp.text

    def test_statics_list_all_five_audiences(self):
        """workflows.js ships all 5 audiences; the approval detail has the
        contextual gate-evidence entry."""
        root = Path(__file__).resolve().parents[1]
        js = (root / "app/static/js/app/domains/workflows.js").read_text()
        for key in ("exec_weekly", "pm_weekly", "client", "approver_gate", "team_daily"):
            assert key in js, f"missing audience {key}"
        assert js.count("{ key: '") == 5
        assert "openApprovalEvidenceDesk" in js
        assert "'approver_gate'" in js

        tpl = (root / "app/templates/components/approval_modals.html").read_text()
        assert "Gate evidence" in tpl
        assert "openApprovalEvidenceDesk()" in tpl


# ── P2 #3: the degraded fallback is audience-aware ───────────────────────


class TestAudienceAwareDegradedFallback:
    """LLM down → client gets progress-only, gate gets evidence, rest snapshot."""

    @pytest.fixture()
    def no_llm(self, monkeypatch):
        monkeypatch.setattr(
            "app.routers.reports.get_ai_config",
            lambda db, tid: {"ai_api_key": "", "ai_base_url": "", "ai_model": ""},
        )

    @pytest.fixture()
    def fb_world(self, db):
        tenant = Tenant(name="Fallback Co", slug="fallback-co", plan="enterprise")
        db.add(tenant)
        db.flush()
        pm = User(email="fb-pm@copilot.test", name="Fallback PM", hashed_password="x")
        db.add(pm)
        db.flush()
        db.add(TenantMembership(user_id=pm.id, tenant_id=tenant.id, role="owner"))
        client_row = _client_row(tenant, "Fallback Client")
        db.add(client_row)
        db.flush()
        project = Project(tenant_id=tenant.id, name="Fallback Project",
                          client_id=client_row.id, status="Active")
        db.add(project)
        db.flush()
        db.add(BacklogItem(project_id=project.id, tenant_id=tenant.id, title="SSO login",
                           status="Done", current_phase="Requirements"))
        db.add(BacklogItem(project_id=project.id, tenant_id=tenant.id, title="Audit log",
                           status="In Progress", current_phase="Development"))
        db.add(BacklogItem(project_id=project.id, tenant_id=tenant.id, title="Billing export",
                           status="Blocked", current_phase="Testing"))
        db.add(ApprovalRequest(project_id=project.id, tenant_id=tenant.id, title="Fallback Gate",
                               request_type="release", target_phase="Ready for UAT",
                               status="Pending"))
        roadmap = Roadmap(tenant_id=tenant.id, project_id=project.id, title="2027 Roadmap")
        db.add(roadmap)
        db.flush()
        db.add(Milestone(tenant_id=tenant.id, roadmap_id=roadmap.id,
                         title="GA Launch", status="On Track",
                         target_date=date(2027, 1, 15)))
        db.commit()
        return {"tenant": tenant, "pm": pm, "project": project}

    def _degraded(self, db, world, audience):
        def boom(*a, **k):
            raise RuntimeError("LLM down")

        orig = brief._call_llm
        brief._call_llm = boom
        try:
            report = brief.draft_report(db, world["tenant"], world["project"], audience)
        finally:
            brief._call_llm = orig
        assert report["degraded"] is True
        return report["markdown"]

    def test_client_fallback_is_progress_only(self, db, fb_world):
        """No 'By phase', no internal statuses — what shipped + what's next."""
        md = self._degraded(db, fb_world, "client")
        assert "# Client update — Fallback Project" in md
        assert "By phase" not in md
        for jargon in ("In Progress", "Blocked", "Draft"):
            assert jargon not in md, f"internal jargon '{jargon}' leaked to the client fallback"
        assert "complete (" in md
        assert "What shipped" in md
        assert "In the works" in md
        assert "GA Launch, target 2027-01-15" in md
        assert "What's next" in md

    def test_gate_fallback_is_the_evidence_summary(self, db, fb_world):
        md = self._degraded(db, fb_world, "approver_gate")
        assert "# Gate evidence" in md
        assert "Awaiting sign-off" in md
        assert "Fallback Gate" in md
        assert "Release notes draft" in md  # gate_deliverables("software")["Ready for UAT"]
        assert "Rollback plan" in md
        assert "SSO login" in md  # the shipped item
        assert "backlog state" in md

    def test_other_audiences_keep_the_snapshot(self, db, fb_world):
        md = self._degraded(db, fb_world, "exec_weekly")
        # The generic snapshot (rendered skeleton) — internal eyes only.
        assert md.startswith("# Executive weekly")
        # NOT the client fallback, NOT the gate fallback.
        assert "What shipped" not in md
        assert "Gate evidence" not in md

    def test_client_fallback_via_draft_endpoint(self, client, no_llm):
        """The degraded fallback override wins over the router's generic
        fallback_markdown for client audiences."""
        cid = client.post("/api/clients", json={"name": "Fallback Client"}).json()["id"]
        pid = client.post("/api/projects", json={"name": "Fallback API Project", "client_id": cid}).json()["id"]
        resp = client.post(f"/api/projects/{pid}/reports/draft", json={"audience": "client"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["degraded"] is True
        # The audience-aware override beat the router's generic fallback:
        assert data["markdown"].startswith("# Client update")
        assert "By phase" not in data["markdown"]
        assert "complete (" in data["markdown"]


# ── P2 #4: the decisions grounding bundle ────────────────────────────────


class TestDecisionsBundle:
    """Open + recently-decided decision records per project — deterministic."""

    @pytest.fixture()
    def dec_world(self, db):
        tenant_a = Tenant(name="Dec Co A", slug="dec-co-a", plan="enterprise")
        tenant_b = Tenant(name="Dec Co B", slug="dec-co-b", plan="enterprise")
        db.add_all([tenant_a, tenant_b])
        db.flush()
        pm = User(email="dec-pm@copilot.test", name="Dec PM", hashed_password="x")
        db.add(pm)
        db.flush()
        db.add(TenantMembership(user_id=pm.id, tenant_id=tenant_a.id, role="owner"))
        client_a = _client_row(tenant_a, "Dec Client A")
        client_b = _client_row(tenant_b, "Dec Client B")
        db.add_all([client_a, client_b])
        db.flush()
        p_a = Project(tenant_id=tenant_a.id, name="Dec Project A", client_id=client_a.id,
                      status="Active")
        p_b = Project(tenant_id=tenant_b.id, name="Dec Project B", client_id=client_b.id,
                      status="Active")
        db.add_all([p_a, p_b])
        db.flush()
        db.add(DecisionRecord(tenant_id=tenant_a.id, project_id=p_a.id, title="Ship SSO first",
                              decision="SSO ships before billing", status="active",
                              source="standup"))
        db.add(DecisionRecord(tenant_id=tenant_a.id, project_id=p_a.id, title="Ship billing first",
                              decision="Billing ships before SSO", status="superseded",
                              source="standup"))
        db.add(DecisionRecord(tenant_id=tenant_b.id, project_id=p_b.id, title="B-tenant call",
                              decision="Other tenant", status="active", source="standup"))
        db.commit()
        return {"tenant": tenant_a, "pm": pm, "project": p_a, "other_project": p_b}

    def test_bundle_shape(self, db, dec_world):
        b = grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"],
                                 [dec_world["project"].id])
        assert b["bundle"] == "decisions"
        assert b["counts"] == {"decisions": 2, "open": 1, "superseded": 1}
        recs = b["records"]
        assert len(recs) == 2
        first = recs[0]
        assert first["entity_type"] == "decision"
        assert first["record_type"] == "Decision"
        assert first["status"] == "active"  # open first
        assert first["date"]
        for r in recs:
            assert {"entity_type", "entity_id", "title", "status", "date"} <= set(r)

    def test_bundle_is_tenant_scoped(self, db, dec_world):
        b = grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"],
                                 [dec_world["project"].id])
        titles = [r["title"] for r in b["records"]]
        assert "B-tenant call" not in titles

    def test_fast_route_sends_decisions_to_the_bundle(self):
        assert copilot._fast_route("how many decisions are open?") == ["decisions"]
        assert copilot._fast_route("what decisions were made?") == ["decisions"]
        assert copilot._fast_route("decision records for this project?") == ["decisions"]

    def test_selection_rules_route_decisions(self):
        bundles = copilot._select_bundles("what decisions were made this week?")
        assert "decisions" in bundles

    def test_render_digest_lines(self, db, dec_world):
        b = grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"],
                                 [dec_world["project"].id])
        text = copilot._digest_for_bundle(b)
        assert "2 decision records: 1 open, 1 superseded" in text
        assert "Ship SSO first" in text
        assert "Ship billing first" in text
        assert "(active" in text and "(superseded" in text

    def test_build_context_summarizes_decisions(self, db, dec_world):
        bundles = [
            grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"],
                                 [dec_world["project"].id]),
        ]
        ctx = grounding.assemble(bundles)
        assert "decisions" in ctx
        summary = copilot.summarize_context(ctx)
        assert "DECISION RECORDS" in summary
        assert "Ship SSO first" in summary

    def test_decision_citations_validate(self, db, dec_world):
        b = grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"],
                                 [dec_world["project"].id])
        ctx = grounding.assemble([b])
        rec = b["records"][0]
        labels, refs = copilot._validate_references(
            f"Decision {rec['entity_id']} was the call", [], ctx)
        assert f"Decision {rec['entity_id']}" in labels
        assert refs and refs[0]["url"] == "/decisions"

    def test_empty_projects_returns_zeroed_bundle(self, db, dec_world):
        b = grounding.get_bundle(db, "decisions", dec_world["pm"], dec_world["tenant"], [])
        assert b["counts"] == {"decisions": 0, "open": 0, "superseded": 0}
        assert "no assigned projects" in " ".join(b["notes"])


# ── P2 #5: team_daily reaches non-PM members with live tasks ────────────


class TestTeamDailyNonPMDigest:
    """Members with live assignments get the digest; members without don't."""

    @pytest.fixture()
    def team_world(self, db):
        tenant = Tenant(name="Team Co", slug="team-co", plan="enterprise")
        db.add(tenant)
        db.flush()
        pm = User(email="team-pm@copilot.test", name="Team PM", hashed_password="x")
        member = User(email="team-member@copilot.test", name="Team Member", hashed_password="x")
        db.add_all([pm, member])
        db.flush()
        db.add(TenantMembership(user_id=pm.id, tenant_id=tenant.id, role="owner"))
        db.add(TenantMembership(user_id=member.id, tenant_id=tenant.id, role="member"))
        client_row = _client_row(tenant, "Team Client")
        db.add(client_row)
        db.flush()
        project = Project(tenant_id=tenant.id, name="Team Project", client_id=client_row.id,
                          status="Active", project_manager_id=pm.id)
        db.add(project)
        db.flush()
        # Both have the daily digest ON; the member is NOT the PM.
        db.add(NotificationPreference(user_id=pm.id, daily_digest=True))
        db.add(NotificationPreference(user_id=member.id, daily_digest=True))
        db.add(UserTask(tenant_id=tenant.id, project_id=project.id, assigned_to=member.id,
                        title="Fix the login bug", status="In Progress"))
        db.add(UserTask(tenant_id=tenant.id, project_id=project.id, assigned_to=member.id,
                        title="Shipped long ago", status="Completed"))
        db.commit()
        return {"tenant": tenant, "pm": pm, "member": member, "project": project}

    def test_non_pm_member_with_assignments_gets_the_digest(self, db, team_world, monkeypatch):
        world = team_world
        sent = []

        def fake_gen(db, tenant, project, audience, user=None, tenant_config=None):
            return {"audience": audience, "markdown": "# Daily"}

        def fake_send(db, tenant, report, recipient, digest_preference=False):
            sent.append(recipient.email)
            return {"sent": True, "reason": ""}

        monkeypatch.setattr(digest, "_generate_report", fake_gen)
        monkeypatch.setattr(digest, "_send_report", fake_send)

        result = digest.run_daily_digests(db, world["tenant"])

        # The member (non-PM, live assignment + preference) got the digest.
        assert world["member"].email in sent
        # The PM (preference + owns the project) still got theirs.
        assert world["pm"].email in sent
        assert result["queued"] >= 2

    def test_member_without_assignments_gets_nothing(self, db, team_world, monkeypatch):
        world = team_world
        # A member with a digest preference but NO managed projects and NO live tasks.
        loner = User(email="loner@copilot.test", name="Loner", hashed_password="x")
        db.add(loner)
        db.flush()
        db.add(TenantMembership(user_id=loner.id, tenant_id=world["tenant"].id, role="member"))
        db.add(NotificationPreference(user_id=loner.id, daily_digest=True))
        db.commit()

        sent = []

        def fake_gen(db, tenant, project, audience, user=None, tenant_config=None):
            return {"audience": audience, "markdown": "# Daily"}

        def fake_send(db, tenant, report, recipient, digest_preference=False):
            sent.append(recipient.email)
            return {"sent": True, "reason": ""}

        monkeypatch.setattr(digest, "_generate_report", fake_gen)
        monkeypatch.setattr(digest, "_send_report", fake_send)

        digest.run_daily_digests(db, world["tenant"])
        assert "loner@copilot.test" not in sent

    def test_completed_tasks_are_not_live(self, db, team_world, monkeypatch):
        world = team_world
        done_only = User(email="done-only@copilot.test", name="Done Only", hashed_password="x")
        db.add(done_only)
        db.flush()
        db.add(TenantMembership(user_id=done_only.id, tenant_id=world["tenant"].id, role="member"))
        db.add(NotificationPreference(user_id=done_only.id, daily_digest=True))
        db.add(UserTask(tenant_id=world["tenant"].id, project_id=world["project"].id,
                        assigned_to=done_only.id, title="All wrapped up", status="Completed"))
        db.commit()

        sent = []

        def fake_gen(db, tenant, project, audience, user=None, tenant_config=None):
            return {"audience": audience, "markdown": "# Daily"}

        def fake_send(db, tenant, report, recipient, digest_preference=False):
            sent.append(recipient.email)
            return {"sent": True, "reason": ""}

        monkeypatch.setattr(digest, "_generate_report", fake_gen)
        monkeypatch.setattr(digest, "_send_report", fake_send)

        digest.run_daily_digests(db, world["tenant"])
        assert "done-only@copilot.test" not in sent

    def test_other_audiences_keep_the_pm_scope(self, db, team_world, monkeypatch):
        """exec_weekly still goes to owners/admins only — the member is not."""
        world = team_world
        sent = []

        def fake_gen(db, tenant, project, audience, user=None, tenant_config=None):
            return {"audience": audience, "markdown": "# Weekly"}

        def fake_send(db, tenant, report, recipient, digest_preference=False):
            sent.append(recipient.email)
            return {"sent": True, "reason": ""}

        monkeypatch.setattr(digest, "_generate_report", fake_gen)
        monkeypatch.setattr(digest, "_send_report", fake_send)
        digest.run_weekly_exec_digests(db, world["tenant"])
        assert sent == [world["pm"].email]
