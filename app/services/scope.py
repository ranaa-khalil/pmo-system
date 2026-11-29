"""The ONE tenant-scoping seam (ADR-01) — every tenant-scoped read starts here.

Rule: every tenant-scoped READ of a tenant-owned table goes through
``tenant_scoped`` instead of a hand-written
``Model.tenant_id == current_tenant.id`` fragment. One seam means one place to
tighten (row-level security, ``with_loader_criteria``, audit) and one place a
new route cannot forget — the quiet leak vector was the ~392 inline filter
fragments scattered across the routers.

Scope: entity reads on models that carry a ``tenant_id`` column (Project,
BacklogItem, Client, Release, Tag, UserTask, …). NOT in seam scope, and still
hand-written:
  - join-table filters (e.g. ``TenantMembership.tenant_id`` inside a User join)
  - membership/access-control checks (``TenantMembership`` lookups)
  - association-table selects (``backlog_item_tags`` and friends)
  - column/aggregate queries that build tuple rows (``db.query(Model.id)``)

Row-level security BEHIND the seam (the open-when-unset contract):

Every call sets the Postgres GUC ``app.tenant_id`` on the session's
connection (idempotent: it is only written when the current value differs).
Once set for the request's tenant, a hand-written query on the SAME session
that forgets the ``tenant_id`` filter returns 0 cross-tenant rows — the
database enforces what the seam used to enforce alone. The contract:

  - GUC unset (NULL) or ''  ->  RLS open; the app-layer filters apply. This is
    the state of pre-auth login queries, guest flows, background jobs,
    pg_dump backups and alembic migrations — they must keep working.
  - GUC = a tenant id       ->  RLS ENFORCES (see the
    tenant_isolation_<table> policies; sqlite has no RLS and skips).

'' is the "not scoped" sentinel the pool-checkout hook below normalizes every
checkout to. The precise mechanics (rehearsed on a throwaway Postgres 16): a
session-level GUC set inside a COMMITTED transaction SURVIVES the pool's
rollback-on-return, so a connection reused by the next request would carry
the PREVIOUS request's tenant and RLS would filter that request's pre-seam
queries (guest flows, membership lookups) to the wrong tenant; an
UNCOMMITTED one is reset by that rollback — but only to '' (never back to
NULL: RESET, DISCARD ALL and set_config(..., NULL) all leave ''). Both paths
end at '' and the hook forces '' at every checkout, so no request ever
inherits another request's tenant. set_config uses session-level scope
(is_local=false, not SET LOCAL) so the GUC survives the autocommit boundary:
routes commit mid-request and the later seam queries of the same request
stay enforced without re-setting.
"""

from sqlalchemy import event
from sqlalchemy.orm import Query, Session

from app.database import engine as _app_engine

_GUC_NAME = "app.tenant_id"


def _ensure_tenant_guc(db: Session, tenant_id: int) -> None:
    """Point ``app.tenant_id`` at ``tenant_id`` on the session connection.

    Idempotent and cheap: the current value is read first (one round trip)
    and set_config only runs when it differs — so the common same-tenant
    repeat calls inside one request skip the write. Postgres-only; sqlite
    (the test suite and the scratch E2E) has no GUCs and skips.
    """
    if tenant_id is None:
        return
    conn = db.connection()
    if conn.dialect.name != "postgresql":
        return
    current = conn.exec_driver_sql(
        f"SELECT current_setting('{_GUC_NAME}', true)"
    ).scalar()
    if current != str(tenant_id):
        # session-level (is_local=false, NOT SET LOCAL): survives the
        # autocommit boundary, so later seam queries of the same request
        # stay enforced across the route's mid-request commits.
        conn.exec_driver_sql(
            f"SELECT set_config('{_GUC_NAME}', %s, false)", (str(tenant_id),)
        )


# Row-level security hook: registered ONLY when the app engine is Postgres
# (sqlite has no GUCs — the test suite and the scratch E2E skip). Tests attach
# the same handler to their own throwaway Postgres engines.
if _app_engine.dialect.name == "postgresql":

    @event.listens_for(_app_engine, "checkout")
    def _normalize_tenant_guc_on_checkout(dbapi_conn, connection_record, proxy) -> None:
        """Normalize ``app.tenant_id`` to '' on every pool checkout.

        A session-level GUC SURVIVES the pool's rollback-on-return, so without
        this hook a connection reused by the next request would carry the
        PREVIOUS request's tenant and RLS would filter that request's pre-seam
        queries (guest flows, membership lookups) to the wrong tenant. '' is
        the "not scoped" sentinel — the policies treat '' and unset identically
        (open), and no code path may interpret '' as a tenant.
        """
        cursor = dbapi_conn.cursor()
        try:
            cursor.execute(f"SELECT set_config('{_GUC_NAME}', '', false)")
        finally:
            cursor.close()


def tenant_scoped(db: Session, model: type, tenant_id: int) -> Query:
    """Return a query on ``model`` pre-filtered to ``tenant_id``.

    Equivalent to ``db.query(model).filter(model.tenant_id == tenant_id)``:
    chain ``.filter(...)`` / ``.order_by(...)`` / ``.first()`` / ``.all()`` /
    ``.count()`` on it exactly as on a plain query. Same filter, same 404/[]
    behavior — the seam is a refactor, not a behavior change.

    Also sets the Postgres ``app.tenant_id`` GUC (row-level security behind
    the seam) — see the module docstring.
    """
    _ensure_tenant_guc(db, tenant_id)
    return db.query(model).filter(model.tenant_id == tenant_id)
