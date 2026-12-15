"""Phase 4 Revision D — decision links (release + affected items).

The handoff's Record-decision modal carries a Release select and an
"Items it affects" multi-pick. Revision D adds:

- decisions.release_id  → the release the decision lands in (SET NULL)
- decision_items        → m2m: which backlog items the decision affects
                          (the single item_id stays for backward compat)

Chain: e5a9c3f1d7b4 ← d3f7b1c5e9a2 (Revision C, requirement checks).
"""
from alembic import op
from sqlalchemy import inspect
import sqlalchemy as sa

revision = "e5a9c3f1d7b4"
down_revision = "d3f7b1c5e9a2"
branch_labels = None
depends_on = None


def _has_table(conn, table):
    return inspect(conn).has_table(table)


def _has_column(conn, table, column):
    """Dialect-agnostic column guard (idempotent, both dialects)."""
    if not inspect(conn).has_table(table):
        return False
    return column in [c["name"] for c in inspect(conn).get_columns(table)]


def upgrade() -> None:
    conn = op.get_bind()

    if not _has_column(conn, "decision_records", "release_id"):
        if conn.dialect.name == "sqlite":
            conn.execute(sa.text("ALTER TABLE decision_records ADD COLUMN release_id INTEGER"))
        else:
            op.add_column(
                "decision_records",
                sa.Column("release_id", sa.Integer(),
                          sa.ForeignKey("releases.id", ondelete="SET NULL"),
                          nullable=True),
            )

    if not _has_table(conn, "decision_items"):
        op.create_table(
            "decision_items",
            sa.Column("decision_id", sa.Integer(),
                      sa.ForeignKey("decision_records.id", ondelete="CASCADE"),
                      primary_key=True),
            sa.Column("item_id", sa.Integer(),
                      sa.ForeignKey("backlog_items.id", ondelete="CASCADE"),
                      primary_key=True),
        )


def downgrade() -> None:
    pass
