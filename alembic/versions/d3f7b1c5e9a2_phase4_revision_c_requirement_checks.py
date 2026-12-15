"""Phase 4 Revision C — requirement-check fields on backlog_items.

Handoff 21/22 (item drawer): the drawer's requirement checks need
- requirement_ready_override: 'ready' | 'not_ready' | NULL (NULL = derived
  from has-description + criteria + owner — the handoff's 'Follow the rule')
- requirement validation + acceptance-criteria validation, each with a
  Product Owner and a client sign-off (who + when).

Idempotent: has_column guards. Revises b1c3d5e7f9a1 (scope freeze).
NOTE: id c1d5e9f3a7b2 is taken (migration convergence) — this revision is
d3f7b1c5e9a2 to avoid the collision.
"""
from alembic import op
from sqlalchemy import inspect
import sqlalchemy as sa

revision = "d3f7b1c5e9a2"
down_revision = "b1c3d5e7f9a1"
branch_labels = None
depends_on = None


def _has_column(conn, table, column):
    """Dialect-agnostic column guard (idempotent, both dialects)."""
    if not inspect(conn).has_table(table):
        return False
    return column in [c["name"] for c in inspect(conn).get_columns(table)]


def upgrade() -> None:
    conn = op.get_bind()

    def _fk():
        return sa.ForeignKey("users.id", ondelete="SET NULL")

    cols = [
        ("requirement_ready_override",
         sa.Column("requirement_ready_override", sa.String(20), nullable=True),
         "requirement_ready_override VARCHAR(20)"),
        ("req_validated_by",
         sa.Column("req_validated_by", sa.Integer(), _fk(), nullable=True),
         "req_validated_by INTEGER"),
        ("req_validated_at",
         sa.Column("req_validated_at", sa.String(50), nullable=True),
         "req_validated_at VARCHAR(50)"),
        ("req_client_by",
         sa.Column("req_client_by", sa.Integer(), _fk(), nullable=True),
         "req_client_by INTEGER"),
        ("req_client_at",
         sa.Column("req_client_at", sa.String(50), nullable=True),
         "req_client_at VARCHAR(50)"),
        ("criteria_validated_by",
         sa.Column("criteria_validated_by", sa.Integer(), _fk(), nullable=True),
         "criteria_validated_by INTEGER"),
        ("criteria_validated_at",
         sa.Column("criteria_validated_at", sa.String(50), nullable=True),
         "criteria_validated_at VARCHAR(50)"),
        ("criteria_client_by",
         sa.Column("criteria_client_by", sa.Integer(), _fk(), nullable=True),
         "criteria_client_by INTEGER"),
        ("criteria_client_at",
         sa.Column("criteria_client_at", sa.String(50), nullable=True),
         "criteria_client_at VARCHAR(50)"),
    ]
    for name, col, ddl in cols:
        if _has_column(conn, "backlog_items", name):
            continue
        if conn.dialect.name == "sqlite":
            # SQLite cannot ALTER constraints — raw ADD COLUMN (NULL default).
            conn.execute(sa.text(f"ALTER TABLE backlog_items ADD COLUMN {ddl}"))
        else:
            op.add_column("backlog_items", col)


def downgrade() -> None:
    pass
