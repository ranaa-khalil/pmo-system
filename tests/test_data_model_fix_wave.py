"""Data-model fix wave acceptance tests.

[1] RACI roles are a PER-TENANT registry: tenant 2 can define a role with
    the same name as tenant 1's (the global unique made the first tenant own
    the registry for everyone — tenant #2+ saw an empty registry and got an
    unhandled 500 from the global unique when creating a standard name);
    a duplicate name WITHIN one tenant is a 400; every new tenant is seeded
    with the 12 standard RACI roles; the backfill revision is idempotent.
[2] Project deletion cascades: a project with risks + role assignments +
    backlog items + stakeholders deletes with 204 and the children are gone
    (FKs declare ondelete=CASCADE on the models; the test enables SQLite FK
    enforcement for its own window and restores it — the suite shares one
    connection via StaticPool).
[3] risks.release_id is a validated FK (SET NULL) + index: 422 on a
    cross-project or non-existent release; escalations carry release_id and
    the source mitigation; the model declares the FK.
[5] The hot-path indexes are declared on the models and created by the
    revision chain (single head, idempotent).
"""
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import app.models  # noqa: F401 — register all models with Base.metadata
from alembic import command
from app.database import Base
from app.models.backlog_item import BacklogItem
from app.models.project import Project
from app.models.release import Release
from app.models.risk import Risk
from app.models.role import Role
from app.models.role_assignment import RoleAssignment
from app.models.stakeholder import Stakeholder
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User

REPO_ROOT = Path(__file__).resolve().parent.parent
ALEMBIC_INI = REPO_ROOT / "alembic.ini"
NEW_HEAD = "k7a9c1e3f5b8"  # Revision J (app_docs: the design frontend's saved data) — chains after Revision H
PREVIOUS_HEAD = "c9d4e8f2a6b1"


def _alembic_config(db_url: str) -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.set_main_option("script_location", str(REPO_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


# ══ [1] RACI roles — per-tenant registry ═══════════════════════════════


class TestPerTenantRoleRegistry:
    def test_same_name_across_tenants_allowed(self, db):
        """The registry is per-tenant: tenant 2 may define 'QA Lead' too."""
        db.add_all([
            Role(name="QA Lead", tenant_id=1),
            Role(name="QA Lead", tenant_id=2),
        ])
        db.commit()
        assert db.query(Role).filter(Role.name == "QA Lead").count() == 2

    def test_duplicate_name_within_one_tenant_rejected(self, db):
        """The composite unique (tenant_id, name) refuses a same-tenant dupe."""
        db.add_all([
            Role(name="QA Lead", tenant_id=1),
            Role(name="QA Lead", tenant_id=1),
        ])
        with pytest.raises(IntegrityError):
            db.commit()

    @pytest.fixture()
    def two_tenants(self, client, db, auth_user):
        """Tenant 1 (auth_user) holds 'Sponsor'; tenant 2's owner logs in."""
        from app.services.auth import create_access_token

        db.add(Role(name="Sponsor", tenant_id=auth_user["tenant"].id))
        t2 = Tenant(name="Registry Two", slug="registry-two", plan="team")
        db.add(t2)
        db.commit()
        db.refresh(t2)
        u2 = User(email="owner2@registry.test", name="Owner Two", hashed_password="x",
                  system_role="member", active_tenant_id=t2.id)
        db.add(u2)
        db.commit()
        db.refresh(u2)
        db.add(TenantMembership(user_id=u2.id, tenant_id=t2.id, role="owner"))
        db.commit()
        client.headers.update({"Authorization": f"Bearer {create_access_token(data={'sub': str(u2.id)})}"})
        return {"t1": auth_user["tenant"], "t2": t2}

    def test_tenant2_creates_role_with_same_name_as_tenant1(self, two_tenants, client):
        """Was the P0: the global unique 500'd this create."""
        resp = client.post("/api/roles", json={"name": "Sponsor", "description": "T2's own copy"})
        assert resp.status_code == 201
        rows = client.get("/api/roles").json()
        assert [r["name"] for r in rows] == ["Sponsor"]  # tenant 2 sees only its registry

    def test_duplicate_role_name_within_tenant_is_400(self, two_tenants, client):
        assert client.post("/api/roles", json={"name": "Sponsor"}).status_code == 201
        resp = client.post("/api/roles", json={"name": "Sponsor"})
        assert resp.status_code == 400
        assert "exists" in resp.json()["detail"]

    def test_new_tenant_is_seeded_with_the_full_raci_registry(self, client, db):
        """POST /api/admin/tenants gives every new tenant the full registry
        (12 core roles + the AI/marketing/operations gate leads)."""
        resp = client.post("/api/admin/tenants", json={
            "tenant_name": "Fresh Registry", "owner_name": "Fresh Owner",
            "owner_email": "fresh@registry.example.com", "owner_password": "FreshPass123!",
        })
        assert resp.status_code == 201
        tid = resp.json()["tenant_id"]
        names = {r.name for r in db.query(Role).filter(Role.tenant_id == tid).all()}
        assert len(names) == 15
        assert {"Product Owner", "Product Manager", "QA Lead", "PMO"} <= names
        assert {"Data/ML Lead", "Content Lead", "Operations Lead"} <= names

    def test_seed_helper_is_idempotent(self, db, auth_user):
        """A second pass seeds nothing — present names are never rewritten."""
        from app.seed import seed_raci_roles_for_tenant

        tid = auth_user["tenant"].id
        first = seed_raci_roles_for_tenant(db, tid)
        db.commit()
        second = seed_raci_roles_for_tenant(db, tid)
        db.commit()
        assert first == 15 and second == 0
        assert db.query(Role).filter(Role.tenant_id == tid).count() == 15


# ══ [2] Project deletion cascades ══════════════════════════════════════


class TestProjectDeleteCascades:
    def test_delete_project_cascades_children(self, client, db, auth_user):
        """Risks, role assignments, backlog items, stakeholders all go with
        the project — the FKs declare ondelete=CASCADE (was a live 500)."""
        tenant, user = auth_user["tenant"], auth_user["user"]
        project = Project(name="Cascade P", client_id=1, tenant_id=tenant.id)
        db.add(project)
        db.commit()
        db.refresh(project)
        role = Role(name="Cascade Role", tenant_id=tenant.id)
        db.add(role)
        db.commit()
        db.refresh(role)
        db.add(Risk(tenant_id=tenant.id, project_id=project.id, title="R1"))
        db.add(RoleAssignment(user_id=user.id, role_id=role.id,
                              project_id=project.id, tenant_id=tenant.id))
        db.add(BacklogItem(tenant_id=tenant.id, project_id=project.id, title="B1"))
        db.add(Stakeholder(project_id=project.id, name="S1", role_name="PM"))
        db.commit()
        pid = project.id

        # SQLite enforces FKs per connection; the suite shares one connection
        # (StaticPool), so the enforcement is scoped to this test and restored.
        db.commit()
        db.execute(text("PRAGMA foreign_keys=ON"))
        try:
            resp = client.delete(f"/api/projects/{pid}")
            assert resp.status_code == 204
            db.commit()
            assert db.query(Risk).filter(Risk.project_id == pid).count() == 0
            assert db.query(RoleAssignment).filter(RoleAssignment.project_id == pid).count() == 0
            assert db.query(BacklogItem).filter(BacklogItem.project_id == pid).count() == 0
            assert db.query(Stakeholder).filter(Stakeholder.project_id == pid).count() == 0
            assert db.query(Project).filter(Project.id == pid).count() == 0
        finally:
            db.rollback()  # clear any failure state so the pragma can run
            db.execute(text("PRAGMA foreign_keys=OFF"))
            db.commit()


# ══ [3] risks.release_id — validated FK ════════════════════════════════


@pytest.fixture()
def release_world(client, db):
    """Logged-in PM with a project, a release, and one open risk."""
    from app.services.auth import create_access_token

    tenant = Tenant(name="Rel FK Co", slug="rel-fk-co", plan="enterprise")
    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    pm = User(email="pm-relfk@copilot.test", name="PM", hashed_password="x",
              system_role="project_manager")
    db.add(pm)
    db.commit()
    db.refresh(pm)
    pm.active_tenant_id = tenant.id
    db.commit()
    db.add(TenantMembership(user_id=pm.id, tenant_id=tenant.id, role="owner"))
    project = Project(name="Rel P", client_id=1, tenant_id=tenant.id, project_manager_id=pm.id)
    other = Project(name="Other P", client_id=1, tenant_id=tenant.id, project_manager_id=pm.id)
    db.add_all([project, other])
    db.commit()
    db.refresh(project)
    db.refresh(other)
    release = Release(tenant_id=tenant.id, project_id=project.id,
                      version="1.0.0", name="R1", status="Planning")
    foreign = Release(tenant_id=tenant.id, project_id=other.id,
                      version="9.9.9", name="Other", status="Planning")
    db.add_all([release, foreign])
    db.commit()
    db.refresh(release)
    db.refresh(foreign)
    client.headers.update({"Authorization": f"Bearer {create_access_token(data={'sub': str(pm.id)})}"})
    return {"tenant": tenant, "pm": pm, "project": project,
            "other": other, "release": release, "foreign": foreign}


class TestRiskReleaseFK:
    def test_model_declares_fk_set_null_and_indexed(self):
        """release_id is a real FK to releases.id with SET NULL, indexed."""
        table = Base.metadata.tables["risks"]
        fk = next(f for f in table.foreign_keys
                  if f.column.table.name == "releases" and f.parent.name == "release_id")
        assert fk.ondelete == "SET NULL"
        indexed = any(
            "release_id" in [c.name for c in idx.columns] for idx in table.indexes
        )
        assert indexed

    def test_create_risk_with_own_release(self, release_world, client):
        project, release = release_world["project"], release_world["release"]
        resp = client.post(f"/api/projects/{project.id}/risks", json={
            "title": "Tied to R1", "release_id": release.id,
        })
        assert resp.status_code == 200
        assert resp.json()["release_id"] == release.id

    def test_create_risk_cross_project_release_422(self, release_world, client):
        project, foreign = release_world["project"], release_world["foreign"]
        resp = client.post(f"/api/projects/{project.id}/risks", json={
            "title": "Wrong project", "release_id": foreign.id,
        })
        assert resp.status_code == 422
        assert "different project" in resp.json()["detail"]

    def test_create_risk_nonexistent_release_422(self, release_world, client):
        project = release_world["project"]
        resp = client.post(f"/api/projects/{project.id}/risks", json={
            "title": "Ghost release", "release_id": 999999,
        })
        assert resp.status_code == 422

    def test_update_risk_sets_release(self, release_world, client, db):
        risk = Risk(tenant_id=release_world["tenant"].id,
                    project_id=release_world["project"].id, title="Open one")
        db.add(risk)
        db.commit()
        db.refresh(risk)
        resp = client.put(f"/api/risks/{risk.id}", json={"release_id": release_world["release"].id})
        assert resp.status_code == 200
        assert resp.json()["release_id"] == release_world["release"].id

    def test_update_risk_cross_project_release_422(self, release_world, client, db):
        risk = Risk(tenant_id=release_world["tenant"].id,
                    project_id=release_world["project"].id, title="Open two")
        db.add(risk)
        db.commit()
        db.refresh(risk)
        resp = client.put(f"/api/risks/{risk.id}", json={"release_id": release_world["foreign"].id})
        assert resp.status_code == 422

    def test_escalate_carries_release_id_and_mitigation(self, release_world, client):
        project, release = release_world["project"], release_world["release"]
        src = client.post(f"/api/projects/{project.id}/risks", json={
            "title": "Will materialize", "release_id": release.id,
        }).json()
        # The mitigation lands via the update endpoint (create has no field)
        client.put(f"/api/risks/{src['id']}", json={"mitigation": "Vendor escalation weekly"})
        resp = client.post(f"/api/risks/{src['id']}/escalate")
        assert resp.status_code == 200
        new = resp.json()
        assert new["kind"] == "Issue"
        assert new["release_id"] == release.id
        assert "Vendor escalation weekly" in new["description"]


# ══ [5] Hot-path indexes + single-head chain ═══════════════════════════


class TestHotPathIndexes:
    def test_hot_path_indexes_declared_on_models(self):
        """The 5 filtered-on-every-request FK columns carry model indexes."""
        for table, column in [
            ("releases", "project_id"),
            ("user_tasks", "project_id"),
            ("user_tasks", "due_date"),
            ("approval_requests", "project_id"),
            ("stakeholders", "project_id"),
        ]:
            indexes = Base.metadata.tables[table].indexes
            assert any(
                column in [c.name for c in idx.columns] for idx in indexes
            ), f"{table}.{column} has no index declared"

    def test_upgrade_head_single_chain_creates_the_indexes(self, tmp_path):
        """One head — the revision chain creates the hot-path indexes on a
        fresh database, idempotently."""
        db_url = f"sqlite:///{tmp_path / 'fresh.db'}"
        cfg = _alembic_config(db_url)
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        assert head == NEW_HEAD
        inspector = inspect(create_engine(db_url))
        expected = {
            "releases": ["ix_releases_project_id"],
            "user_tasks": ["ix_user_tasks_project_id", "ix_user_tasks_due_date"],
            "approval_requests": ["ix_approval_requests_project_id"],
            "stakeholders": ["ix_stakeholders_project_id"],
            "risks": ["ix_risks_release_id"],
        }
        for table, names in expected.items():
            found = {i["name"] for i in inspector.get_indexes(table)}
            for name in names:
                assert name in found, f"{name} missing from {table}"
        command.upgrade(cfg, "head")  # again — idempotent no-op
        assert ScriptDirectory.from_config(cfg).get_current_head() == NEW_HEAD


# ══ [1]+[2]+[3] the live-apply migration path ══════════════════════════


class TestMigrationBackfill:
    def test_role_backfill_seeds_every_tenant_and_is_idempotent(self, tmp_path):
        """The live-apply path: a bootstrap with the OLD global unique and
        one seeded registry backfills every existing tenant; the composite
        unique is enforced; a re-run seeds nothing."""
        db_url = f"sqlite:///{tmp_path / 'roles.db'}"
        engine = create_engine(db_url)
        # Bootstrap: current models EXCEPT roles, which keeps the old schema
        # (global unique on name — what the live DB carries today).
        tables = [t for t in Base.metadata.sorted_tables if t.name != "roles"]
        Base.metadata.create_all(bind=engine, tables=tables)
        with engine.begin() as conn:
            conn.execute(text(
                "CREATE TABLE roles ("
                "id INTEGER PRIMARY KEY, "
                "tenant_id INTEGER, "
                "name VARCHAR(100) NOT NULL, "
                "description TEXT, "
                "CONSTRAINT roles_name_key UNIQUE (name))"
            ))
        with Session(engine) as s:
            t1 = Tenant(name="One", slug="one")
            t2 = Tenant(name="Two", slug="two")
            s.add_all([t1, t2])
            s.commit()
            s.refresh(t1)
            s.refresh(t2)
            s.add(Role(name="QA Lead", tenant_id=t1.id))  # the first tenant's registry
            s.commit()
            t1_id, t2_id = t1.id, t2.id

        cfg = _alembic_config(db_url)
        command.stamp(cfg, PREVIOUS_HEAD)
        command.upgrade(cfg, "head")

        with Session(engine) as s:
            t1_roles = {r.name for r in s.query(Role).filter(Role.tenant_id == t1_id).all()}
            t2_roles = {r.name for r in s.query(Role).filter(Role.tenant_id == t2_id).all()}
            # 12 core roles (d4e8f2a6b1c3) + the 3 gate roles (a3c7e9f1b5d2)
            assert len(t1_roles) == 15 and "QA Lead" in t1_roles  # existing kept
            assert len(t2_roles) == 15 and "QA Lead" in t2_roles  # the empty registry filled
            assert {"Data/ML Lead", "Content Lead", "Operations Lead"} <= t2_roles
            # The per-tenant unique is live: same name + same tenant refused
            s.add(Role(name="QA Lead", tenant_id=t1_id))
            with pytest.raises(IntegrityError):
                s.commit()
            s.rollback()
            # ...while tenant 2 may still define its own copy
            s.add_all([Role(name="Custom X", tenant_id=t1_id), Role(name="Custom X", tenant_id=t2_id)])
            s.commit()

        # Idempotent: re-running the backfill seeds nothing (the revision
        # module is loaded by file path — alembic/versions is not a package)
        with engine.connect() as conn:
            before = conn.execute(text("SELECT count(*) FROM roles")).scalar()
            import importlib.util
            spec = importlib.util.spec_from_file_location(
                "roles_backfill_rev",
                REPO_ROOT / "alembic" / "versions"
                / "d4e8f2a6b1c3_raci_roles_per_tenant_backfill.py",
            )
            rev = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(rev)
            rev._backfill_roles(conn)
            after = conn.execute(text("SELECT count(*) FROM roles")).scalar()
        assert before == after
        engine.dispose()
