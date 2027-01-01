"""Status-vocabulary + migration-convergence wave tests (P1/P2/P3).

Covers the two 5-lens review items:

[P1/P2] Migration duality — app/migrate.py is SCHEMA-FROZEN (log-only drift
detector; alembic is the single schema writer):
  - run_migrations() executes nothing beyond create_all + reference data;
  - drift (a missing column) is LOGGED, never ALTERed;
  - the convergence revision c1d5e9f3a7b2 creates the three self-referencing
    parent FKs the live DB lacked (backlog_items.parent_item_id,
    risks.escalated_from_id, user_tasks.parent_task_id) + verifies the
    risks.project_id CASCADE with an inspector-guarded no-op; the current
    single head is the tenant-RLS isolation revision f7a3e9c1d5b8, chained
    on top of it.

[P3] Project status vocabulary + completion flow:
  - PROJECT_STATUSES = Active | On Hold | Completed | Cancelled — create/
    update 422 on anything else; health = On track | At risk | Breached;
  - setting status='Completed' 422s while any release is still in-flight
    (not Released/Cancelled), with the blockers listed in the detail.

The freeze tests patch app.migrate.engine/SessionLocal to a throwaway sqlite
engine — app.migrate's module-level engine resolves to the live Postgres
(never touched: run_migrations is only ever run here against sqlite).
"""
from pathlib import Path
from typing import get_args

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401 — register all models with Base.metadata
from alembic import command
from app.database import Base
from app.models.project import PROJECT_HEALTHS, PROJECT_STATUSES
from app.models.release import Release
from app.schemas.project import ProjectHealth, ProjectStatus

REPO_ROOT = Path(__file__).resolve().parent.parent
ALEMBIC_INI = REPO_ROOT / "alembic.ini"

NEW_HEAD = "k7a9c1e3f5b8"          # Revision J (app_docs) — chained after Revision H
CHAIN_PARENT = "j6f8a0c2e4b7"      # Revision I (platform console) — the head chains from it

# The three self-ref FKs the live DB lacked (model declarations).
SELF_REF_FKS = {
    "backlog_items.parent_item_id": "CASCADE",
    "risks.escalated_from_id": "SET NULL",
    "user_tasks.parent_task_id": "CASCADE",
}


def _alembic_config(db_url: str) -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.set_main_option("script_location", str(REPO_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _schema_snapshot(engine) -> dict:
    """{table: (sorted columns, sorted indexes)} — the frozen-startup proof."""
    inspector = inspect(engine)
    snapshot = {}
    for table in inspector.get_table_names():
        columns = tuple(sorted(c["name"] for c in inspector.get_columns(table)))
        indexes = tuple(sorted(i["name"] for i in inspector.get_indexes(table)))
        snapshot[table] = (columns, indexes)
    return snapshot


# ══════════════ [P3] Project status vocabulary + completion flow ══════════════


class TestProjectStatusVocabulary:
    """status/health are validated enums; Completed is a guarded transition."""

    def _create_project(self, client, name: str = "Status Wave Project") -> dict:
        client_id = client.post("/api/clients", json={
            "name": f"{name} Client",
            "contact_email": "statuswave@test.com",
        }).json()["id"]
        return client.post("/api/projects", json={
            "name": name,
            "client_id": client_id,
        }).json()

    def _create_release(self, client, project_id: int, version: str = "1.0") -> dict:
        return client.post(f"/api/projects/{project_id}/releases", json={
            "version": version,
            "name": f"Release {version}",
        }).json()

    def test_create_with_invalid_status_is_422(self, client):
        """Anything outside the vocabulary is rejected at the schema."""
        client_id = client.post("/api/clients", json={
            "name": "Bad Status Client", "contact_email": "badstatus@test.com",
        }).json()["id"]
        resp = client.post("/api/projects", json={
            "name": "Bad Status", "client_id": client_id, "status": "Archived",
        })
        assert resp.status_code == 422

    def test_update_with_invalid_status_is_422(self, client):
        project = self._create_project(client)
        resp = client.put(f"/api/projects/{project['id']}", json={"status": "Paused"})
        assert resp.status_code == 422

    def test_valid_status_transitions_ok(self, client):
        """Every vocabulary value is accepted, terminal states included."""
        project = self._create_project(client)
        assert project["status"] == "Active"
        for status in ("On Hold", "Active", "Completed", "Cancelled", "Active"):
            resp = client.put(f"/api/projects/{project['id']}", json={"status": status})
            assert resp.status_code == 200, f"{status} rejected"
            assert resp.json()["status"] == status

    def test_completed_with_in_flight_release_is_422(self, client):
        """A release still on the ladder (not Released/Cancelled) blocks."""
        project = self._create_project(client)
        release = self._create_release(client, project["id"])
        assert release["status"] == "Planning"

        resp = client.put(f"/api/projects/{project['id']}", json={"status": "Completed"})
        assert resp.status_code == 422
        detail = resp.json()["detail"]
        assert "in flight" in detail
        assert release["version"] in detail, "the blockers must be listed"
        assert "Planning" in detail, "the blocking stage must be listed"

    def test_completed_with_a_cancelled_release_ok(self, client):
        """Terminal releases no longer block completion — Cancelled is the
        terminal state the direct PUT allows (Released needs the gate path)."""
        project = self._create_project(client)
        release = self._create_release(client, project["id"])
        cancelled = client.put(f"/api/releases/{release['id']}", json={"status": "Cancelled"})
        assert cancelled.status_code == 200

        resp = client.put(f"/api/projects/{project['id']}", json={"status": "Completed"})
        assert resp.status_code == 200
        assert resp.json()["status"] == "Completed"

    def test_completed_with_an_in_progress_release_is_422(self, client, db):
        """The literal in-flight stage (In Progress) blocks completion too."""
        project = self._create_project(client)
        release = self._create_release(client, project["id"])
        # The direct PUT refuses forward ladder moves (the gate path owns
        # them) — stamp the in-flight stage on the model row directly.
        db.query(Release).filter(Release.id == release["id"]).update(
            {"status": "In Progress"}, synchronize_session=False
        )
        db.commit()

        resp = client.put(f"/api/projects/{project['id']}", json={"status": "Completed"})
        assert resp.status_code == 422
        detail = resp.json()["detail"]
        assert release["version"] in detail and "In Progress" in detail

    def test_create_with_invalid_health_is_422(self, client):
        client_id = client.post("/api/clients", json={
            "name": "Bad Health Client", "contact_email": "badhealth@test.com",
        }).json()["id"]
        resp = client.post("/api/projects", json={
            "name": "Bad Health", "client_id": client_id, "health": "critical",
        })
        assert resp.status_code == 422

    def test_update_with_invalid_health_is_422(self, client):
        project = self._create_project(client)
        resp = client.put(f"/api/projects/{project['id']}", json={"health": "blocking"})
        assert resp.status_code == 422

    def test_valid_health_transitions_ok(self, client):
        project = self._create_project(client)
        for health in ("At risk", "Breached", "On track"):
            resp = client.put(f"/api/projects/{project['id']}", json={"health": health})
            assert resp.status_code == 200
            assert resp.json()["health"] == health

    def test_vocabularies_are_single_sourced(self):
        """The schema Literals mirror the model lists — they cannot drift."""
        assert get_args(ProjectStatus) == tuple(PROJECT_STATUSES)
        assert get_args(ProjectHealth) == tuple(PROJECT_HEALTHS)
        assert PROJECT_STATUSES == ["Active", "On Hold", "Completed", "Cancelled"]
        assert PROJECT_HEALTHS == ["On track", "At risk", "Breached"]

    def test_legacy_off_track_is_stored_as_breached(self, client):
        project = self._create_project(client)
        resp = client.put(f"/api/projects/{project['id']}", json={"health": "Off track"})
        assert resp.status_code == 200
        assert resp.json()["health"] == "Breached"


# ══════════════ [P1/P2] migrate.py is frozen — alembic is the writer ══════════════


class TestMigrateFrozen:
    """run_migrations executes nothing beyond create_all + reference data."""

    @pytest.fixture()
    def tmp_db(self, tmp_path, monkeypatch):
        """A throwaway sqlite DB wired INTO app.migrate (never the live PG)."""
        engine = create_engine(f"sqlite:///{tmp_path / 'frozen.db'}")
        monkeypatch.setattr("app.migrate.engine", engine)
        monkeypatch.setattr("app.migrate.SessionLocal", sessionmaker(bind=engine))
        yield engine
        engine.dispose()

    def test_startup_on_empty_db_creates_every_model_table(self, tmp_db):
        """create_all still runs (models in sync) — and nothing else."""
        from app.migrate import run_migrations

        run_migrations()
        created = set(inspect(tmp_db).get_table_names())
        assert created == set(Base.metadata.tables.keys())

    def test_startup_executes_no_ddl_beyond_create_all(self, tmp_db):
        """On an in-sync schema the frozen startup changes NOTHING — the
        full schema snapshot is byte-identical before/after."""
        from app.migrate import run_migrations

        Base.metadata.create_all(bind=tmp_db)
        before = _schema_snapshot(tmp_db)

        run_migrations()

        assert _schema_snapshot(tmp_db) == before

    def test_drift_is_logged_not_executed(self, tmp_db, monkeypatch):
        """A missing model column (schema drift) is a WARNING pointing at
        alembic — the frozen startup never ALTERs it back. The logger call is
        captured directly (caplog is unreliable across the 1400-test suite's
        logging state)."""
        from app.migrate import run_migrations

        Base.metadata.create_all(bind=tmp_db)
        # Simulate a pre-revision database: drop a model column that no
        # index/constraint references (sqlite DROP COLUMN, 3.35+).
        with tmp_db.begin() as conn:
            conn.execute(text("ALTER TABLE projects DROP COLUMN health"))
        assert "health" not in {c["name"] for c in inspect(tmp_db).get_columns("projects")}

        logged = []
        monkeypatch.setattr(
            "app.migrate.logger.warning",
            lambda msg, *args: logged.append(msg % args if args else msg),
        )
        run_migrations()

        assert any("projects.health" in w and "alembic" in w.lower() for w in logged), (
            f"the drift must be logged as an alembic pointer, got: {logged}"
        )
        # Executed nothing — the column is still missing.
        assert "health" not in {c["name"] for c in inspect(tmp_db).get_columns("projects")}


class TestMigrationConvergenceRevision:
    """c1d5e9f3a7b2 reconciles the recorded drift; f7a3e9c1d5b8 (tenant-RLS
    isolation) chained on top of it; a1b3c5d7e9f1 (Phase 4 Revision A) is
    the current single head chained on top of that."""

    def test_single_head_chained_from_the_governance_wave(self):
        cfg = _alembic_config("sqlite://")  # offline — script tree only
        script = ScriptDirectory.from_config(cfg)
        assert script.get_current_head() == NEW_HEAD
        assert NEW_HEAD in {r.revision for r in script.walk_revisions()}
        revision = script.get_revision(NEW_HEAD)
        assert revision.down_revision == CHAIN_PARENT

    def test_upgrade_head_on_fresh_db_lands_the_revision(self, tmp_path):
        """The full chain applies cleanly on a fresh database."""
        db_url = f"sqlite:///{tmp_path / 'fresh.db'}"
        command.upgrade(_alembic_config(db_url), "head")
        engine = create_engine(db_url)
        with engine.connect() as conn:
            version = conn.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar()
        assert version == NEW_HEAD
        # acceptance_checks is NOT created — no ORM model to converge on.
        created = set(inspect(engine).get_table_names()) - {"alembic_version"}
        assert created == set(Base.metadata.tables.keys())
        assert "acceptance_checks" not in created

    def test_revision_carries_the_self_ref_fks_and_cascade_guard(self):
        """Static: the revision converges exactly the audited drift."""
        source = (REPO_ROOT / "alembic/versions" /
                  "c1d5e9f3a7b2_migration_convergence_self_ref_fks.py").read_text(encoding="utf-8")
        for fk, ondelete in SELF_REF_FKS.items():
            table, column = fk.split(".")
            assert f'("{table}", "{column}", "{ondelete}")' in source, f"{fk} missing"
        # The DDL is data-driven from SELF_REF_FKS — pin the template line.
        assert "FOREIGN KEY ({column}) REFERENCES {table}(id) ON DELETE {ondelete}" in source
        assert "ON DELETE CASCADE" in source and "risks_project_id_fkey" in source, (
            "the risks.project_id CASCADE verification guard is missing"
        )
        # Orphan cleanup before the FK (the f1a3c5e7b9d2 pattern).
        assert "SET {column} = NULL" in source

    def test_acceptance_checks_has_no_model_and_no_table(self):
        """The audited acceptance_checks stays OUT: no ORM model declares it
        and the revision does not create it (documented skip)."""
        assert "acceptance_checks" not in Base.metadata.tables
        source = (REPO_ROOT / "alembic/versions" /
                  "c1d5e9f3a7b2_migration_convergence_self_ref_fks.py").read_text(encoding="utf-8")
        assert "CREATE TABLE acceptance_checks" not in source
