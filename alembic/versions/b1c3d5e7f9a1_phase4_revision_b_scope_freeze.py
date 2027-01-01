"""Phase 4 Revision B — releases scope freeze + release_items.added_at

Redesign Phase 4 Batch 2 (Releases tab, handoff 23) data-model plan:

  1. `releases.scope_frozen_at` / `releases.scope_frozen_by` — the Scope
     card's freeze: "Frozen 15 Oct 2026 by Fatima Al-Zahra with 2 items."
     Anything added or dropped after the freeze is flagged before UAT
     (BEHAVIOUR §2 Planning check "Scope frozen and agreed", UAT check
     "Delivered scope matches what was agreed").
  2. `release_items.added_at` — when the item was linked. The scope diff
     reads it: links newer than scope_frozen_at are the "unplanned" items
     the handoff flags. Existing links keep NULL (planned by definition).

Idempotent like the rest of the chain: has_column guards, so re-running or
a partially-applied state is safe. SQLite test databases build the columns
from the models; the revision is a no-op there when they already exist.

Revision ID: b1c3d5e7f9a1
Revises: a1b3c5d7e9f1
Create Date: 2026-12-15
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "b1c3d5e7f9a1"
down_revision = "a1b3c5d7e9f1"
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
    _add_column_if_missing(
        conn, "releases", "scope_frozen_at VARCHAR(50)", "scope_frozen_at"
    )
    _add_column_if_missing(
        conn, "releases", "scope_frozen_by INTEGER", "scope_frozen_by"
    )
    _add_column_if_missing(
        conn, "release_items", "added_at VARCHAR(50)", "added_at"
    )


def downgrade() -> None:
    conn = op.get_bind()
    for table, column in (
        ("releases", "scope_frozen_at"),
        ("releases", "scope_frozen_by"),
        ("release_items", "added_at"),
    ):
        if inspect(conn).has_table(table) and column in [
            c["name"] for c in inspect(conn).get_columns(table)
        ]:
            conn.execute(text(f"ALTER TABLE {table} DROP COLUMN {column}"))
