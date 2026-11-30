"""Migration convergence — reconcile the recorded schema drift (self-ref FKs)

The migration-duality review: three copies of schema truth existed —
app/migrate.py's static ALTER lists (executed at every process start), the
alembic tree, and the live database. app/migrate.py is now SCHEMA-FROZEN
(log-only drift detector; alembic is the single schema writer) and this
revision reconciles the drift the 5-lens audit recorded:

  [1] The three self-referencing parent FKs declared in the baseline + ORM
      but absent from the live DB (the columns had been added as bare
      INTEGERs before the models declared the FKs):
        backlog_items.parent_item_id  → ON DELETE CASCADE   (model decl)
        risks.escalated_from_id       → ON DELETE SET NULL  (model decl)
        user_tasks.parent_task_id     → ON DELETE CASCADE   (model decl)
      Orphaned parent links (ids pointing at a deleted or never-existing
      parent) are NULLed first: the declared ondelete semantics say a deleted
      parent drops the link, so an unresolvable id drops too (the
      f1a3c5e7b9d2 pattern). The ADD CONSTRAINT then validates cleanly.

  [2] risks.project_id CASCADE mismatch (audit: live CASCADE vs NO ACTION in
      migrate.py's list) — verified with an INSPECTOR-GUARDED NO-OP: the
      constraint already carries ON DELETE CASCADE live and in e5f9a1b3c7d4,
      so this revision only re-creates it if a database still lacks it.

  [3] acceptance_checks: the audit noted it has no ORM model AND no
      migration. It intentionally stays OUT — there is no app/models/
      declaration to converge on, and the baseline acceptance test pins
      alembic-created tables == Base.metadata.tables. Noted, skipped.

Idempotent: an FK already carrying the right ondelete is skipped; each
recreate drops the old constraint by its conventional name first. Postgres-
only — SQLite test databases build the FKs from the models and don't enforce
the names. Every future schema change goes through an alembic revision:
app/migrate.py logs drift, it never executes DDL.

Revision ID: c1d5e9f3a7b2
Revises: b8d2f4a6c1e3 (the gate-checklist wave's revision, itself chained
from the governance a3c7e9f1b5d2 — both waves branched from a3c7 mid-flight;
this revision re-chains onto the landed head so the tree stays single-head
and no merge revision is needed at deploy)
Create Date: 2026-11-29
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "c1d5e9f3a7b2"
down_revision = "b8d2f4a6c1e3"
branch_labels = None
depends_on = None

# (table, column, ondelete) — the model declarations these converge on.
SELF_REF_FKS = [
    ("backlog_items", "parent_item_id", "CASCADE"),
    ("risks", "escalated_from_id", "SET NULL"),
    ("user_tasks", "parent_task_id", "CASCADE"),
]


def _self_ref_fk(conn, table: str, column: str) -> dict | None:
    for fk in inspect(conn).get_foreign_keys(table):
        if fk.get("constrained_columns") == [column] and fk.get("referred_table") == table:
            return fk
    return None


def _add_self_ref_fk(conn, table: str, column: str, ondelete: str) -> None:
    """NULL orphaned parent links, then add the FK (idempotent)."""
    constraint = f"{table}_{column}_fkey"
    # A deleted parent drops the link under the declared ondelete — an
    # unresolvable id drops too, so the ADD CONSTRAINT validation passes.
    conn.execute(text(
        f"UPDATE {table} SET {column} = NULL "
        f"WHERE {column} IS NOT NULL AND NOT EXISTS ("
        f"SELECT 1 FROM {table} parent WHERE parent.id = {table}.{column})"
    ))
    existing = _self_ref_fk(conn, table, column)
    if existing and (existing.get("options") or {}).get("ondelete", "").upper() == ondelete:
        return
    old_name = (existing or {}).get("name") or constraint
    conn.execute(text(f'ALTER TABLE {table} DROP CONSTRAINT IF EXISTS "{old_name}"'))
    conn.execute(text(
        f"ALTER TABLE {table} ADD CONSTRAINT {constraint} "
        f"FOREIGN KEY ({column}) REFERENCES {table}(id) ON DELETE {ondelete}"
    ))


def upgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return  # sqlite test DBs build the FKs from the models

    for table, column, ondelete in SELF_REF_FKS:
        if not inspect(conn).has_table(table):
            continue
        _add_self_ref_fk(conn, table, column, ondelete)

    # [2] risks.project_id — inspector-guarded verification: CASCADE is
    # already live (e5f9a1b3c7d4); only a database without it gets re-created.
    if inspect(conn).has_table("risks"):
        fk = next(
            (f for f in inspect(conn).get_foreign_keys("risks")
             if f.get("constrained_columns") == ["project_id"]
             and f.get("referred_table") == "projects"),
            None,
        )
        if not fk or (fk.get("options") or {}).get("ondelete", "").upper() != "CASCADE":
            old_name = (fk or {}).get("name") or "risks_project_id_fkey"
            conn.execute(text(f'ALTER TABLE risks DROP CONSTRAINT IF EXISTS "{old_name}"'))
            conn.execute(text(
                "ALTER TABLE risks ADD CONSTRAINT risks_project_id_fkey "
                "FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE"
            ))


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return
    for table, column, _ondelete in SELF_REF_FKS:
        if not inspect(conn).has_table(table):
            continue
        fk = _self_ref_fk(conn, table, column)
        if not fk:
            continue
        conn.execute(text(f'ALTER TABLE {table} DROP CONSTRAINT IF EXISTS "{fk.get("name")}"'))
    # risks.project_id is intentionally untouched: this revision only VERIFIES
    # the CASCADE (a no-op against every database that already had it), so a
    # downgrade must not remove a behavior it never installed.
