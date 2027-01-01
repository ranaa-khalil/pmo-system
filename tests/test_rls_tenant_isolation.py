"""RLS tenant-isolation proof tests — Postgres row-level security BEHIND the seam.

Two layers:

STATIC (always run): the migration's policy list is pinned against the
models — every Base.metadata table carrying a tenant_id column gets a
tenant_isolation_<table> policy, and the single documented exclusion
(tenant_memberships — the super-admin dashboards hand-write per-tenant
membership counts BETWEEN seam calls for different tenants) is explicit.

ENFORCEMENT PROOFS (Postgres only, against a REAL throwaway database —
sqlite has no RLS, so they cannot run there): set PMO_RLS_TEST_DB_URL to a
throwaway Postgres URL whose role OWNS the schema and is NOT a superuser
(superusers bypass RLS even with FORCE — the rehearsal lesson) and they run;
without the variable they skip cleanly. The proofs:

  a. with the GUC set, a hand-written query that FORGETS the tenant filter
     returns 0 cross-tenant rows (the defense the seam exists to back);
  b. with the GUC unset/'' the behavior is unchanged (open — the pre-auth
     login path, background jobs, backups, migrations);
  c. an INSERT with a wrong tenant_id is rejected (WITH CHECK);
  d. the seam sets the GUC ONCE (check-first skips the redundant write) and
     subsequent seam queries on the same session enforce;
  e. the stale-GUC-on-pooled-connection hazard is repaired (the checkout
     ''-normalization) — and the NEGATIVE control shows the stale GUC
     without the hook, plus the compare-and-set repair through the seam;
  f. the dashboards pattern (hand-written membership counts between seam
     calls for different tenants) is unaffected by the exclusion.
"""
import importlib.util
import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401 — register every model with Base.metadata
from app.database import Base
from app.database import engine as app_engine
from app.services import scope as seam

REPO_ROOT = Path(__file__).resolve().parent.parent
MIGRATION_FILE = (
    REPO_ROOT / "alembic" / "versions" / "f7a3e9c1d5b8_tenant_rls_isolation.py"
)
RLS_DB_URL = os.getenv("PMO_RLS_TEST_DB_URL", "")
EXCLUDED_TABLE = "tenant_memberships"


def _migration():
    """Load the RLS revision module by path (alembic revisions are not packages)."""
    spec = importlib.util.spec_from_file_location("pmo_rls_migration", MIGRATION_FILE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# Later revisions that add tenant tables carry their own TENANT_TABLES list and
# enable the same policy; together they must cover every tenant table.
LATER_RLS_FILES = [
    REPO_ROOT / "alembic" / "versions" / "b4e8c2d6f1a3_client_portal_accounts.py",
]


def _later_tables() -> set:
    out = set()
    for path in LATER_RLS_FILES:
        spec = importlib.util.spec_from_file_location(path.stem, path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        out |= set(mod.TENANT_TABLES)
    return out


def _model_tenant_tables() -> set:
    """Base.metadata tables carrying a tenant_id column (the migration input)."""
    return {
        name
        for name, table in Base.metadata.tables.items()
        if "tenant_id" in table.columns
    }


class TestRlsPolicyEnumeration:
    """Static pins — the migration's policy list stays locked to the models."""

    def test_policy_count_equals_tenant_scoped_table_count(self):
        mod = _migration()
        model_tables = _model_tenant_tables()
        covered = set(mod.TENANT_TABLES) | _later_tables()
        assert covered == model_tables - {EXCLUDED_TABLE}
        assert not set(mod.TENANT_TABLES) & _later_tables()

    def test_every_listed_table_carries_tenant_id(self):
        mod = _migration()
        for table in mod.TENANT_TABLES:
            assert table in Base.metadata.tables, table
            assert "tenant_id" in Base.metadata.tables[table].columns, table

    def test_membership_exclusion_is_deliberate_and_documented(self):
        mod = _migration()
        assert EXCLUDED_TABLE in _model_tenant_tables()
        assert EXCLUDED_TABLE not in mod.TENANT_TABLES
        assert EXCLUDED_TABLE in (mod.__doc__ or ""), (
            "the tenant_memberships exclusion must stay documented in the "
            "migration (the super-admin dashboards hand-write per-tenant "
            "membership counts between seam calls)"
        )

    def test_checkout_hook_registered_on_the_app_engine(self):
        if app_engine.dialect.name != "postgresql":
            pytest.skip("app engine is sqlite — the hook registers for Postgres only")
        assert event.contains(
            app_engine, "checkout", seam._normalize_tenant_guc_on_checkout
        )


@pytest.fixture(scope="module")
def rls_engine():
    """A throwaway Postgres with the model schema + the migration's RLS applied."""
    if not RLS_DB_URL:
        pytest.skip(
            "PMO_RLS_TEST_DB_URL not set — no throwaway Postgres to prove RLS "
            "against (sqlite has no row-level security)"
        )
    engine = create_engine(RLS_DB_URL, pool_pre_ping=True)
    # The rehearsal lesson: RLS never applies to a superuser, even with FORCE.
    with engine.connect() as conn:
        rolsuper = conn.execute(
            text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")
        ).scalar()
    if rolsuper:
        engine.dispose()
        pytest.skip(
            "the test role is a superuser — RLS silently no-ops for it; point "
            "PMO_RLS_TEST_DB_URL at a non-superuser owner role"
        )
    # The SAME pool-checkout hook the app registers (the ''-normalization).
    event.listens_for(engine, "checkout")(seam._normalize_tenant_guc_on_checkout)
    mod = _migration()
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        inspector = inspect(engine)
        for table in mod.TENANT_TABLES:
            if inspector.has_table(table):
                mod._enable_rls(conn, table)
    yield engine
    Base.metadata.drop_all(engine)
    engine.dispose()


@pytest.fixture(scope="module")
def seeded(rls_engine):
    """Two tenants with owner, client, project, backlog item each; ids as ints."""
    SessionLocal = sessionmaker(bind=rls_engine)
    from app.models.backlog_item import BacklogItem
    from app.models.client import Client
    from app.models.project import Project
    from app.models.tenant import Tenant, TenantMembership
    from app.models.user import User

    db = SessionLocal()
    ids = {}
    try:
        for n in (1, 2):
            tenant = Tenant(name=f"RLS Tenant {n}", slug=f"rls-tenant-{n}")
            db.add(tenant)
            db.flush()
            user = User(
                email=f"owner{n}@rls-rehearsal.example",
                name=f"Owner {n}",
                hashed_password="not-a-real-hash",
            )
            db.add(user)
            db.flush()
            db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role="owner"))
            client = Client(name=f"Client {n}", tenant_id=tenant.id)
            db.add(client)
            db.flush()
            project = Project(
                name=f"Project T{n}", tenant_id=tenant.id, client_id=client.id
            )
            db.add(project)
            db.flush()
            db.add(
                BacklogItem(
                    project_id=project.id, tenant_id=tenant.id, title=f"Item T{n}"
                )
            )
            ids[f"t{n}"] = tenant.id
            ids[f"u{n}"] = user.id
            ids[f"c{n}"] = client.id
            ids[f"p{n}"] = project.id
        db.commit()
        yield ids
    finally:
        db.close()


def _expected_totals(rls_engine, table: str) -> int:
    """Row count on a fresh checkout ('' = open) — the pre-RLS behavior."""
    db = sessionmaker(bind=rls_engine)()
    try:
        return db.execute(text(f"SELECT count(*) FROM {table}")).scalar()
    finally:
        db.close()


class TestRlsEnforcement:
    """The proofs — run only against a real throwaway Postgres."""

    def test_guc_set_forgotten_filter_returns_zero_cross_tenant_rows(
        self, rls_engine, seeded
    ):
        SessionLocal = sessionmaker(bind=rls_engine)
        from app.models.project import Project

        db = SessionLocal()
        try:
            # The seam sets the GUC for tenant 1 …
            rows = seam.tenant_scoped(db, Project, seeded["t1"]).all()
            assert rows and {p.tenant_id for p in rows} == {seeded["t1"]}
            # … then the SAME session runs a hand-written query that FORGETS
            # the filter: RLS returns 0 cross-tenant rows, not the total.
            total = db.execute(text("SELECT count(*) FROM projects")).scalar()
            assert total == len(rows)
            other = db.execute(
                text("SELECT count(*) FROM projects WHERE tenant_id = :t"),
                {"t": seeded["t2"]},
            ).scalar()
            assert other == 0
        finally:
            db.close()

    def test_guc_unset_behavior_unchanged(self, rls_engine, seeded):
        # A fresh checkout is normalized to '' — open: every tenant visible.
        expected = _expected_totals(rls_engine, "projects")
        assert expected >= 2  # actually cross-tenant
        SessionLocal = sessionmaker(bind=rls_engine)
        db = SessionLocal()
        try:
            assert db.execute(text("SELECT count(*) FROM projects")).scalar() == expected
            # the GUC was never set — '' sentinel, not a tenant
            val = db.execute(
                text("SELECT current_setting('app.tenant_id', true)")
            ).scalar()
            assert val == ""
        finally:
            db.close()

    def test_insert_wrong_tenant_rejected_by_with_check(self, rls_engine, seeded):
        SessionLocal = sessionmaker(bind=rls_engine)
        from app.models.project import Project

        db = SessionLocal()
        try:
            seam.tenant_scoped(db, Project, seeded["t1"]).first()  # sets the GUC
            db.add(
                Project(
                    name="evil",
                    tenant_id=seeded["t2"],  # the WRONG tenant for this GUC
                    client_id=seeded["c2"],
                )
            )
            with pytest.raises(
                (IntegrityError, ProgrammingError), match="row-level security"
            ):
                db.flush()
            db.rollback()
            # the same session CAN write its own tenant (WITH CHECK passes)
            db.add(
                Project(
                    name="legit", tenant_id=seeded["t1"], client_id=seeded["c1"]
                )
            )
            db.flush()
            db.rollback()
        finally:
            db.close()

    def test_seam_sets_guc_once_and_subsequent_seam_queries_enforce(
        self, rls_engine, seeded
    ):
        from app.models.project import Project

        db = sessionmaker(bind=rls_engine)()
        set_configs = []

        def _count(conn, cursor, statement, parameters, context, executemany):
            # count SEAM-level writes only — the checkout hook's ''-sentinel
            # statement is the normalization, not a tenant scoping.
            if "set_config" in statement and "'', false" not in statement:
                set_configs.append(statement)

        event.listen(rls_engine, "before_cursor_execute", _count)
        try:
            seam.tenant_scoped(db, Project, seeded["t1"]).all()
            assert len(set_configs) == 1  # exactly one write on the first call
            # the check-first design skips the redundant second write …
            seam.tenant_scoped(db, Project, seeded["t1"]).count()
            assert len(set_configs) == 1
            # … and the GUC stays live: a forgotten-filter query on the same
            # session is caught by RLS, and the seam's own reads stay correct.
            leaked = db.execute(
                text("SELECT count(*) FROM projects WHERE tenant_id = :t"),
                {"t": seeded["t2"]},
            ).scalar()
            assert leaked == 0
            assert (
                seam.tenant_scoped(db, Project, seeded["t1"]).count() == 1
            )
        finally:
            event.remove(rls_engine, "before_cursor_execute", _count)
            db.close()

    def test_pre_auth_login_path_open(self, rls_engine, seeded):
        """The login/tenant-resolution flow with the GUC unset: unchanged."""
        db = sessionmaker(bind=rls_engine)()
        try:
            user_id = db.execute(
                text("SELECT id FROM users WHERE email = :e"),
                {"e": "owner1@rls-rehearsal.example"},
            ).scalar()
            assert user_id == seeded["u1"]
            memberships = db.execute(
                text("SELECT count(*) FROM tenant_memberships WHERE user_id = :u"),
                {"u": user_id},
            ).scalar()
            assert memberships == 1  # tenant_memberships is open (excluded + unset)
            expected = _expected_totals(rls_engine, "projects")
            assert (
                db.execute(text("SELECT count(*) FROM projects")).scalar()
                == expected
            )
        finally:
            db.close()

    def test_stale_guc_on_pooled_connection_repaired(self, rls_engine, seeded):
        """The pool hands the next request the PREVIOUS request's connection:
        a COMMITTED session-level GUC survives the rollback-on-return, so
        without the checkout ''-normalization the next request's pre-seam
        reads are filtered to the PREVIOUS tenant. (An UNCOMMITTED GUC is
        reset to '' by that rollback — which the policy treats as open, so
        only the committed case is hazardous.) The NEGATIVE control proves
        the stale GUC; the compare-and-set repair and the hook prove the fix."""
        from app.models.project import Project

        expected = _expected_totals(rls_engine, "projects")

        # NEGATIVE control — an engine WITHOUT the checkout hook:
        raw = create_engine(
            RLS_DB_URL, pool_size=1, max_overflow=0, pool_pre_ping=True
        )
        try:
            s1 = sessionmaker(bind=raw)()
            try:
                seam.tenant_scoped(s1, Project, seeded["t1"]).all()
                s1.commit()  # FINALIZES the session-level GUC for the pool
            finally:
                s1.close()  # rollback-on-return cannot undo a committed GUC
            s2 = sessionmaker(bind=raw)()
            try:
                stale = s2.execute(text("SELECT count(*) FROM projects")).scalar()
                assert stale == 1  # the committed stale GUC filters tenant 2
                # the seam's compare-and-set repairs it for seam-driven requests
                rows = seam.tenant_scoped(s2, Project, seeded["t2"]).all()
                assert {p.tenant_id for p in rows} == {seeded["t2"]}
                leaked = s2.execute(
                    text("SELECT count(*) FROM projects WHERE tenant_id = :t"),
                    {"t": seeded["t1"]},
                ).scalar()
                assert leaked == 0
            finally:
                s2.close()
        finally:
            raw.dispose()

        # WITH the hook (what the app registers): the checkout normalizes the
        # committed stale GUC to '' before any statement runs.
        hooked = create_engine(
            RLS_DB_URL, pool_size=1, max_overflow=0, pool_pre_ping=True
        )
        event.listens_for(hooked, "checkout")(seam._normalize_tenant_guc_on_checkout)
        try:
            s1 = sessionmaker(bind=hooked)()
            try:
                seam.tenant_scoped(s1, Project, seeded["t1"]).all()
                s1.commit()
            finally:
                s1.close()
            s2 = sessionmaker(bind=hooked)()
            try:
                total = s2.execute(text("SELECT count(*) FROM projects")).scalar()
                assert total == expected  # open — the stale GUC was cleared
                rows = seam.tenant_scoped(s2, Project, seeded["t2"]).all()
                assert {p.tenant_id for p in rows} == {seeded["t2"]}
            finally:
                s2.close()
        finally:
            hooked.dispose()

    def test_checkout_normalization_clears_the_guc(self, rls_engine, seeded):
        from app.models.project import Project

        s1 = sessionmaker(bind=rls_engine)()
        try:
            seam.tenant_scoped(s1, Project, seeded["t1"]).all()
            s1.commit()  # finalize the GUC — it would survive the return
        finally:
            s1.close()
        s2 = sessionmaker(bind=rls_engine)()
        try:
            val = s2.execute(
                text("SELECT current_setting('app.tenant_id', true)")
            ).scalar()
            assert val == ""  # normalized at checkout, not a stale tenant id
        finally:
            s2.close()

    def test_admin_dashboard_membership_counts_unaffected(self, rls_engine, seeded):
        """list_all_tenants / get_admin_insights hand-write per-tenant
        membership counts BETWEEN seam calls for DIFFERENT tenants — the
        tenant_memberships exclusion keeps those counts correct."""
        from app.models.project import Project

        db = sessionmaker(bind=rls_engine)()
        try:
            counts = {}
            for tid in (seeded["t1"], seeded["t2"]):
                # the hand-written query runs BEFORE this iteration's seam call,
                # i.e. under the PREVIOUS iteration's GUC — it must still see
                # its own tenant's rows (no RLS on tenant_memberships).
                counts[tid] = db.execute(
                    text(
                        "SELECT count(*) FROM tenant_memberships "
                        "WHERE tenant_id = :t"
                    ),
                    {"t": tid},
                ).scalar()
                seam.tenant_scoped(db, Project, tid).count()  # flips the GUC
            assert counts[seeded["t1"]] == 1
            assert counts[seeded["t2"]] == 1
        finally:
            db.close()
