"""Revision F: user profile fields — job_title, department, avatar_colour.

Revision ID: g2c4e6a8b1d3
Revises: f1b2c3d4e5a6
Create Date: 2026-12-15
"""
from alembic import op
import sqlalchemy as sa

revision = "g2c4e6a8b1d3"
down_revision = "f1b2c3d4e5a6"
branch_labels = None
depends_on = None


def _has_column(table: str, column: str) -> bool:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    return column in [c["name"] for c in insp.get_columns(table)]


def upgrade() -> None:
    if not _has_column("users", "job_title"):
        op.add_column("users", sa.Column("job_title", sa.String(255), nullable=True))
    if not _has_column("users", "department"):
        op.add_column("users", sa.Column("department", sa.String(255), nullable=True))
    if not _has_column("users", "avatar_colour"):
        op.add_column("users", sa.Column("avatar_colour", sa.String(50), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    cols = [c["name"] for c in insp.get_columns("users")]
    for col in ("job_title", "department", "avatar_colour"):
        if col in cols:
            with op.batch_alter_table("users") as batch:
                batch.drop_column(col)
