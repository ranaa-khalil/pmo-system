"""Project-deletion CASCADE FKs — risks, role_assignments, stakeholders

The data-model review P0: deleting a project 500'd on ForeignKeyViolation
when it had RAID entries or role assignments — risks.project_id and
role_assignments.project_id were FKs with NO ondelete (Postgres NO ACTION),
and stakeholders.project_id was only survived by the router pre-deleting
stakeholders. Project-owned children now declare ondelete='CASCADE' on the
model too; this revision makes the LIVE database match.

Every other FK pointing at projects.id already declares the right behavior
in the models (owned children CASCADE; optional references — notifications,
activity_logs, ai_interactions, infra rows — SET NULL and stay nullable).

Idempotent: an FK already carrying ON DELETE CASCADE is skipped; each
recreate drops the old constraint by its discovered (or conventional) name
first. Postgres-only — SQLite test databases build the FKs from the models
and don't enforce the names. Orphaned children cannot exist (NO ACTION
already refused them), so the ADD CONSTRAINT validation passes.

Revision ID: e5f9a1b3c7d4
Revises: d4e8f2a6b1c3
Create Date: 2026-11-29
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "e5f9a1b3c7d4"
down_revision = "d4e8f2a6b1c3"
branch_labels = None
depends_on = None

# (table, column) FKs that must allow project deletion via CASCADE
CASCADE_TABLES = [
    ("risks", "project_id"),
    ("role_assignments", "project_id"),
    ("stakeholders", "project_id"),
]


def _project_fk(conn, table: str, column: str) -> dict | None:
    for fk in inspect(conn).get_foreign_keys(table):
        if fk.get("constrained_columns") == [column] and fk.get("referred_table") == "projects":
            return fk
    return None


def upgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return
    for table, column in CASCADE_TABLES:
        if not inspect(conn).has_table(table):
            continue
        fk = _project_fk(conn, table, column)
        if fk and (fk.get("options") or {}).get("ondelete", "").upper() == "CASCADE":
            continue
        old_name = (fk or {}).get("name") or f"{table}_{column}_fkey"
        conn.execute(text(f'ALTER TABLE {table} DROP CONSTRAINT IF EXISTS "{old_name}"'))
        conn.execute(text(
            f"ALTER TABLE {table} ADD CONSTRAINT {table}_{column}_fkey "
            f"FOREIGN KEY ({column}) REFERENCES projects(id) ON DELETE CASCADE"
        ))


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        return
    for table, column in CASCADE_TABLES:
        if not inspect(conn).has_table(table):
            continue
        fk = _project_fk(conn, table, column)
        if not fk or (fk.get("options") or {}).get("ondelete", "").upper() != "CASCADE":
            continue
        old_name = fk.get("name") or f"{table}_{column}_fkey"
        conn.execute(text(f'ALTER TABLE {table} DROP CONSTRAINT IF EXISTS "{old_name}"'))
        conn.execute(text(
            f"ALTER TABLE {table} ADD CONSTRAINT {table}_{column}_fkey "
            f"FOREIGN KEY ({column}) REFERENCES projects(id)"
        ))
