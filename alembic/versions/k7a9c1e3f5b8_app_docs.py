"""Revision J: app_docs, the saved data of the design-built frontend.

Revision ID: k7a9c1e3f5b8
Revises: j6f8a0c2e4b7
Create Date: 2027-01-01
"""
import sqlalchemy as sa

from alembic import op

revision = "k7a9c1e3f5b8"
down_revision = "j6f8a0c2e4b7"
branch_labels = None
depends_on = None


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("app_docs"):
        op.create_table(
            "app_docs",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("workspace_id", sa.Integer, nullable=True),
            sa.Column("version", sa.Integer, nullable=False, server_default="0"),
            sa.Column("data", sa.Text, nullable=False, server_default="{}"),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
            sa.UniqueConstraint("kind", "workspace_id", name="uq_app_docs_kind_workspace"),
        )
        op.create_index("ix_app_docs_kind", "app_docs", ["kind"])
        op.create_index("ix_app_docs_workspace_id", "app_docs", ["workspace_id"])


def downgrade():
    op.drop_table("app_docs")
