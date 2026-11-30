"""Regression tests for POST /api/releases/{id}/share (release_docs).

Pre-existing latent bug found during the releases-router split: the handler
read ``s.role`` but the Stakeholder model's column is ``role_name`` — every
call 500'd with an AttributeError (the suite never exercised this endpoint).
These tests exercise the endpoint against a real release with stakeholders
and pin the 200.
"""
import app.models  # noqa: F401 — register all models with Base
from app.models.project import Project
from app.models.release import Release
from app.models.stakeholder import Stakeholder


def _project(db, auth_user, name):
    project = Project(name=name, client_id=1, tenant_id=auth_user["tenant"].id)
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def _release(db, auth_user, project, **overrides):
    release = Release(
        tenant_id=auth_user["tenant"].id,
        project_id=project.id,
        version="1.0.0",
        name="Share",
        status="Planning",
        release_notes="## What v1.0 delivers\n\n- Notes body",
    )
    for k, v in overrides.items():
        setattr(release, k, v)
    db.add(release)
    db.commit()
    db.refresh(release)
    return release


class TestShareReleaseNotes:
    def test_share_with_stakeholders_returns_200(self, client, db, auth_user):
        """The s.role → s.role_name fix: stakeholders no longer 500 the call."""
        project = _project(db, auth_user, "Share Project")
        release = _release(db, auth_user, project)
        db.add(Stakeholder(
            tenant_id=auth_user["tenant"].id, project_id=project.id,
            name="Sponsor", role_name="Product Owner", email="po@ex.com",
        ))
        db.add(Stakeholder(
            tenant_id=auth_user["tenant"].id, project_id=project.id,
            name="QA Lead", role_name="QA Lead", raci_type="R",
        ))
        db.commit()

        resp = client.post(f"/api/releases/{release.id}/share")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        names = {s["name"] for s in body.get("shared_with", [])}
        assert names == {"Sponsor", "QA Lead"}
        roles = {s["name"]: s["role"] for s in body["shared_with"]}
        assert roles["Sponsor"] == "Product Owner"
        assert roles["QA Lead"] == "QA Lead"

    def test_share_without_stakeholders_returns_200(self, client, db, auth_user):
        """No stakeholders/assignments on the project → still 200 (empty list)."""
        project = _project(db, auth_user, "Empty Share Project")
        release = _release(db, auth_user, project)
        resp = client.post(f"/api/releases/{release.id}/share")
        assert resp.status_code == 200, resp.text

    def test_share_before_notes_generated_is_400(self, client, db, auth_user):
        release = _release(db, auth_user, _project(db, auth_user, "No Notes"), release_notes=None)
        resp = client.post(f"/api/releases/{release.id}/share")
        assert resp.status_code == 400, resp.text

    def test_share_unknown_release_is_404(self, client, db):
        resp = client.post("/api/releases/999999/share")
        assert resp.status_code == 404, resp.text
