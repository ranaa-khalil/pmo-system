"""Revision H: clients.industry (proto 11 — the client subtitle prefixes it).

Revision ID: i5e7f9b1d3a6
Revises: h4d6f8a0c2e4
Create Date: 2026-12-20
"""
import sqlalchemy as sa

from alembic import op

revision = "i5e7f9b1d3a6"
down_revision = "h4d6f8a0c2e4"
branch_labels = None
depends_on = None


def _has_column(table: str, column: str) -> bool:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    return column in [c["name"] for c in insp.get_columns(table)]


def upgrade():
    if not _has_column("clients", "industry"):
        op.add_column("clients", sa.Column("industry", sa.String(120), nullable=True))


def downgrade():
    if _has_column("clients", "industry"):
        op.drop_column("clients", "industry")
