"""Phase 4 Revision A — backlog_items.source + kpis.direction

Redesign Phase 4 (project workspace rebuild) data-model plan §3:

  1. `backlog_items.source VARCHAR NOT NULL DEFAULT 'Internal'` — where an
     item came from: Internal | Client request | Copilot. The handoff list
     rows show '· client request' badges; the Work · List table renders a
     source note on each row. Existing rows are Internal.
  2. `kpis.direction VARCHAR(10) NOT NULL DEFAULT 'higher'` — whether a
     higher current value is good ('higher') or a lower one is
     ('lower': downtime, cost, response time). The Strategy tab's KPI
     bullet bars read it to decide which side of target is progress.

Idempotent like the rest of the chain: every step checks before altering
(has_column guards), so re-running or a partially-applied state is safe.
SQLite test databases build the columns from the models; the revision is
a no-op there when the columns already exist.

Revision ID: a1b3c5d7e9f1
Revises: f7a3e9c1d5b8
Create Date: 2026-12-14
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "a1b3c5d7e9f1"
down_revision = "f7a3e9c1d5b8"
branch_labels = None
depends_on = None


def _add_column_if_missing(conn, table: str, ddl: str, column: str) -> None:
    """Add a column guarded by has_column (idempotent, both dialects)."""
    if not inspect(conn).has_table(table):
        return
    if column in [c["name"] for c in inspect(conn).get_columns(table)]:
        return
    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {ddl}"))


def upgrade() -> None:
    conn = op.get_bind()
    # 1. backlog_items.source — Internal for every existing row (server
    #    default seeds it; a NOT NULL backfill guard keeps older states safe).
    _add_column_if_missing(
        conn,
        "backlog_items",
        "source VARCHAR(20) NOT NULL DEFAULT 'Internal'",
        "source",
    )
    if inspect(conn).has_table("backlog_items") and "source" in [
        c["name"] for c in inspect(conn).get_columns("backlog_items")
    ]:
        conn.execute(text(
            "UPDATE backlog_items SET source = 'Internal' WHERE source IS NULL"
        ))
    # 2. kpis.direction — higher-is-better for every existing row.
    _add_column_if_missing(
        conn,
        "kpis",
        "direction VARCHAR(10) NOT NULL DEFAULT 'higher'",
        "direction",
    )
    if inspect(conn).has_table("kpis") and "direction" in [
        c["name"] for c in inspect(conn).get_columns("kpis")
    ]:
        conn.execute(text(
            "UPDATE kpis SET direction = 'higher' WHERE direction IS NULL"
        ))


def downgrade() -> None:
    conn = op.get_bind()
    for table, column in (("backlog_items", "source"), ("kpis", "direction")):
        if inspect(conn).has_table(table) and column in [
            c["name"] for c in inspect(conn).get_columns(table)
        ]:
            conn.execute(text(f"ALTER TABLE {table} DROP COLUMN {column}"))
