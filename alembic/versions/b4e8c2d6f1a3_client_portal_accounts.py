"""Client portal: client accounts, request conversations, release decisions, demos

Adds:
  client_users              — portal sign-in per person (email + password)
  portal_messages           — client ↔ team conversation on a request
  portal_release_decisions  — a client's UAT decision on a release
  demo_requests             — demo requests with scope and preferred times
  backlog_items.requested_by_client_user_id — marks items clients raised

Every new table carries tenant_id and gets the same row-level security policy
as the tables in f7a3e9c1d5b8 (Postgres only). Idempotent.

Revision ID: b4e8c2d6f1a3
Revises: a7b3c9d1e5f2
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect, text

revision = "b4e8c2d6f1a3"
down_revision = "a7b3c9d1e5f2"
branch_labels = None
depends_on = None

TENANT_TABLES = ["client_users", "portal_messages", "portal_release_decisions", "demo_requests"]

_POLICY_PREDICATE = (
    "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int "
    "OR NULLIF(current_setting('app.tenant_id', true), '') IS NULL"
)


def _enable_rls(conn, table: str) -> None:
    conn.execute(text(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
    conn.execute(text(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY"))
    conn.execute(text(f"DROP POLICY IF EXISTS tenant_isolation_{table} ON {table}"))
    conn.execute(text(
        f"CREATE POLICY tenant_isolation_{table} ON {table} "
        f"USING ({_POLICY_PREDICATE}) WITH CHECK ({_POLICY_PREDICATE})"
    ))


def upgrade() -> None:
    conn = op.get_bind()
    insp = inspect(conn)
    tables = set(insp.get_table_names())
    ts = sa.DateTime(timezone=True)

    if "client_users" not in tables:
        op.create_table(
            "client_users",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("tenant_id", sa.Integer(), nullable=True),
            sa.Column("client_id", sa.Integer(), sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(255), nullable=False),
            sa.Column("email", sa.String(255), nullable=False),
            sa.Column("hashed_password", sa.String(255), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_login_at", ts, nullable=True),
            sa.Column("created_at", ts, server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_client_users_id", "client_users", ["id"])
        op.create_index("ix_client_users_tenant_id", "client_users", ["tenant_id"])
        op.create_index("ix_client_users_client_id", "client_users", ["client_id"])
        op.create_index("ix_client_users_email", "client_users", ["email"], unique=True)

    if "portal_messages" not in tables:
        op.create_table(
            "portal_messages",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("tenant_id", sa.Integer(), nullable=True),
            sa.Column("item_id", sa.Integer(), sa.ForeignKey("backlog_items.id", ondelete="CASCADE"), nullable=False),
            sa.Column("client_user_id", sa.Integer(), sa.ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("author_name", sa.String(255), nullable=False),
            sa.Column("body", sa.Text(), nullable=False),
            sa.Column("created_at", ts, server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_portal_messages_id", "portal_messages", ["id"])
        op.create_index("ix_portal_messages_tenant_id", "portal_messages", ["tenant_id"])
        op.create_index("ix_portal_messages_item_id", "portal_messages", ["item_id"])

    if "portal_release_decisions" not in tables:
        op.create_table(
            "portal_release_decisions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("tenant_id", sa.Integer(), nullable=True),
            sa.Column("release_id", sa.Integer(), sa.ForeignKey("releases.id", ondelete="CASCADE"), nullable=False),
            sa.Column("client_user_id", sa.Integer(), sa.ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("author_name", sa.String(255), nullable=False),
            sa.Column("decision", sa.String(50), nullable=False),
            sa.Column("comment", sa.Text(), nullable=True),
            sa.Column("created_at", ts, server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_portal_release_decisions_id", "portal_release_decisions", ["id"])
        op.create_index("ix_portal_release_decisions_tenant_id", "portal_release_decisions", ["tenant_id"])
        op.create_index("ix_portal_release_decisions_release_id", "portal_release_decisions", ["release_id"])

    if "demo_requests" not in tables:
        op.create_table(
            "demo_requests",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("tenant_id", sa.Integer(), nullable=True),
            sa.Column("project_id", sa.Integer(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
            sa.Column("client_user_id", sa.Integer(), sa.ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("requested_by_name", sa.String(255), nullable=False),
            sa.Column("scope", sa.Text(), nullable=False),
            sa.Column("preferred_times", sa.Text(), nullable=True),
            sa.Column("status", sa.String(50), nullable=False, server_default="Requested"),
            sa.Column("scheduled_at", sa.String(40), nullable=True),
            sa.Column("proposed_at", sa.String(40), nullable=True),
            sa.Column("team_note", sa.Text(), nullable=True),
            sa.Column("created_at", ts, server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", ts, nullable=True),
        )
        op.create_index("ix_demo_requests_id", "demo_requests", ["id"])
        op.create_index("ix_demo_requests_tenant_id", "demo_requests", ["tenant_id"])
        op.create_index("ix_demo_requests_project_id", "demo_requests", ["project_id"])

    cols = {c["name"] for c in insp.get_columns("backlog_items")} if "backlog_items" in tables else set()
    if "backlog_items" in tables and "requested_by_client_user_id" not in cols:
        with op.batch_alter_table("backlog_items") as batch:
            batch.add_column(sa.Column("requested_by_client_user_id", sa.Integer(), nullable=True))
            batch.create_index("ix_backlog_items_requested_by_client_user_id", ["requested_by_client_user_id"])
            if conn.dialect.name == "postgresql":
                batch.create_foreign_key(
                    "fk_backlog_items_requested_by_client_user", "client_users",
                    ["requested_by_client_user_id"], ["id"], ondelete="SET NULL",
                )

    if conn.dialect.name == "postgresql":
        for table in TENANT_TABLES:
            _enable_rls(conn, table)


def downgrade() -> None:
    conn = op.get_bind()
    insp = inspect(conn)
    if "backlog_items" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("backlog_items")}
        if "requested_by_client_user_id" in cols:
            with op.batch_alter_table("backlog_items") as batch:
                if conn.dialect.name == "postgresql":
                    batch.drop_constraint("fk_backlog_items_requested_by_client_user", type_="foreignkey")
                batch.drop_index("ix_backlog_items_requested_by_client_user_id")
                batch.drop_column("requested_by_client_user_id")
    for table in ["demo_requests", "portal_release_decisions", "portal_messages", "client_users"]:
        if table in insp.get_table_names():
            op.drop_table(table)
