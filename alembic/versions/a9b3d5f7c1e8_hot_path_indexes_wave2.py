"""Hot-path indexes, wave 2 — releases, user_tasks, approvals, stakeholders

The data-model review P2: releases.project_id, user_tasks.project_id,
user_tasks.due_date, approval_requests.project_id and stakeholders.project_id
are filtered on every copilot/drift/today request but carried no index
(Postgres does not auto-index FKs) — the same gap the first hot-path round
(a7c2e9f41d05) closed for backlog/approval_steps/decisions/kpis.

Index names match what create_all generates from the models' index=True
declarations (ix_<table>_<column>), so ORM-created environments and the
alembic path agree. Idempotent: an index that already exists is skipped.

Revision ID: a9b3d5f7c1e8
Revises: f1a3c5e7b9d2
Create Date: 2026-11-29
"""
from sqlalchemy import inspect

from alembic import op

# revision identifiers, used by Alembic.
revision = "a9b3d5f7c1e8"
down_revision = "f1a3c5e7b9d2"
branch_labels = None
depends_on = None

# (table, index name, columns) — names match the models' index=True output
INDEXES = [
    ("releases", "ix_releases_project_id", ["project_id"]),
    ("user_tasks", "ix_user_tasks_project_id", ["project_id"]),
    ("user_tasks", "ix_user_tasks_due_date", ["due_date"]),
    ("approval_requests", "ix_approval_requests_project_id", ["project_id"]),
    ("stakeholders", "ix_stakeholders_project_id", ["project_id"]),
]


def upgrade() -> None:
    conn = op.get_bind()
    for table, name, columns in INDEXES:
        if not inspect(conn).has_table(table):
            continue
        if name in {i["name"] for i in inspect(conn).get_indexes(table)}:
            continue
        op.create_index(name, table, columns)


def downgrade() -> None:
    conn = op.get_bind()
    for table, name, _columns in reversed(INDEXES):
        if name in {i["name"] for i in inspect(conn).get_indexes(table)}:
            op.drop_index(name, table_name=table)
