"""Tenant isolation — Postgres row-level security BEHIND the tenant_scoped() seam

The 5-lens review: the tenant_scoped() seam (ADR-01) alone is solid, but one
hand-written query that forgets the ``tenant_id`` filter leaks cross-tenant
rows. This revision adds Postgres RLS as defense-in-depth BEHIND the seam:

  For every tenant-scoped table (Base.metadata tables carrying a tenant_id
  column — the list below is pinned against the models by
  tests/test_rls_tenant_isolation.py):

      ENABLE  ROW LEVEL SECURITY
      FORCE   ROW LEVEL SECURITY   (the app connects as the table owner —
                                   without FORCE the owner bypasses RLS)
      CREATE POLICY tenant_isolation_<table>
          USING   (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int
                   OR NULLIF(current_setting('app.tenant_id', true), '') IS NULL)
          WITH CHECK (same)

The open-when-unset-or-empty contract (DELIBERATE):

  - GUC unset (NULL) or set to ''  ->  RLS open; the app-layer filters apply.
    This is the state of every pre-auth login query, guest flow, background
    job, pg_dump backup and alembic migration — they must keep working.
  - GUC set to a tenant id         ->  RLS ENFORCES. app/services/scope.py's
    tenant_scoped() sets it on the session connection before the query runs
    (compare-and-set, session-level set_config), so a hand-written query in
    the same request that forgets the filter returns 0 cross-tenant rows
    instead of leaking.

Why the second branch is wrapped in NULLIF (DEVIATION from the review's
literal ``... OR current_setting('app.tenant_id', true) IS NULL`` — rehearsed
on a throwaway Postgres 16 before finalizing):

  Once a custom GUC has been set, RESET / DISCARD ALL / set_config(..., NULL)
  all leave it as '' — it never returns to the truly-unset NULL state, and
  under the literal policy '' evaluates CLOSED (every pre-seam query would
  see zero rows: an empty app). scope.py's pool-checkout hook therefore
  normalizes every checkout to '' as the "not scoped" sentinel, so the
  policy treats NULL and '' identically: open. A set tenant id is the only
  enforcing state.

DEPLOYMENT PREREQUISITE (rehearsal-caught): RLS never applies to a
superuser — even with FORCE. In the live container the app role ``pmo`` is
the bootstrap superuser (POSTGRES_USER), which cannot be demoted
(ALTER ROLE errors: "The bootstrap user must have the SUPERUSER attribute").
Until the app connects as a NON-superuser owner (new role + ownership
transfer + PMO_DATABASE_URL change — a deployment decision), the policies
below are dormant no-ops for the app and every existing behavior is
unchanged.

tenant_memberships is intentionally EXCLUDED: the super-admin dashboards
(tenant.py list_all_tenants / get_admin_insights) hand-write per-tenant
TenantMembership counts BETWEEN tenant_scoped() calls for DIFFERENT tenants
in one request — under RLS those counts would be filtered to the previous
iteration's tenant (member_count 0). Membership lookups are access-control
queries, hand-written by design (out of seam scope per scope.py's
docstring), and pre-auth flows read them with the GUC unset anyway.

Migrations and backfills run with the GUC unset (or set to the specific
tenant): alembic uses its own engine, never sets app.tenant_id, and RLS
stays open for it. Postgres-only — SQLite test databases have no RLS and
skip entirely.

Revision ID: f7a3e9c1d5b8
Revises: c1d5e9f3a7b2 (migration convergence)
Create Date: 2026-11-29
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "f7a3e9c1d5b8"
down_revision = "c1d5e9f3a7b2"
branch_labels = None
depends_on = None

# Every Base.metadata table carrying a tenant_id column, EXCEPT
# tenant_memberships (see the docstring for why it is excluded).
# tests/test_rls_tenant_isolation.py pins this list against the models.
TENANT_TABLES = [
    "activity_logs",
    "ai_interactions",
    "api_keys",
    "approval_checklist_items",
    "approval_guest_decisions",
    "approval_guest_links",
    "approval_requests",
    "approval_steps",
    "artifact_chain",
    "automation_rules",
    "backlog_items",
    "beat_runs",
    "clients",
    "comments",
    "decision_records",
    "engagements",
    "form_instances",
    "form_templates",
    "github_board_configs",
    "infra_assets",
    "infra_databases",
    "infra_environments",
    "infra_secrets",
    "infra_services",
    "invitations",
    "item_proofs",
    "item_types",
    "kpi_history",
    "kpis",
    "lifecycle_templates",
    "llm_usage",
    "milestones",
    "notification_preferences",
    "notifications",
    "permissions",
    "project_test_accounts",
    "project_views",
    "project_visions",
    "projects",
    "release_items",
    "releases",
    "risks",
    "roadmaps",
    "role_assignments",
    "role_permissions",
    "roles",
    "share_links",
    "slack_configs",
    "stakeholders",
    "tags",
    "tenant_settings",
    "time_entries",
    "timesheet_locks",
    "usage_records",
    "user_personas",
    "user_tasks",
]

# Open (NULL or '') vs enforced (a tenant id) — identical for USING and
# WITH CHECK. NULLIF in the OPEN branch makes '' behave like unset.
_POLICY_PREDICATE = (
    "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int "
    "OR NULLIF(current_setting('app.tenant_id', true), '') IS NULL"
)


def _enable_rls(conn, table: str) -> None:
    """ENABLE + FORCE RLS and (re)create the isolation policy — idempotent."""
    conn.execute(text(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY'))
    conn.execute(text(f'ALTER TABLE {table} FORCE ROW LEVEL SECURITY'))
    conn.execute(text(
        f'DROP POLICY IF EXISTS tenant_isolation_{table} ON {table}'
    ))
    conn.execute(text(
        f'CREATE POLICY tenant_isolation_{table} ON {table} '
        f'USING ({_POLICY_PREDICATE}) WITH CHECK ({_POLICY_PREDICATE})'
    ))


def upgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return  # sqlite test DBs have no RLS
    inspector = inspect(conn)
    for table in TENANT_TABLES:
        if not inspector.has_table(table):
            continue  # defensive: a database mid-way through the tree
        _enable_rls(conn, table)


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return
    inspector = inspect(conn)
    for table in TENANT_TABLES:
        if not inspector.has_table(table):
            continue
        conn.execute(text(
            f'DROP POLICY IF EXISTS tenant_isolation_{table} ON {table}'
        ))
        conn.execute(text(f'ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY'))
        conn.execute(text(f'ALTER TABLE {table} DISABLE ROW LEVEL SECURITY'))
