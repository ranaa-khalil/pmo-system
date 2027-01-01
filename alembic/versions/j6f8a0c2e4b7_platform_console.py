"""Revision I: platform console tables (settings/billing key-value store and audit log).

Revision ID: j6f8a0c2e4b7
Revises: i5e7f9b1d3a6
Create Date: 2026-12-31
"""
import sqlalchemy as sa

from alembic import op

revision = "j6f8a0c2e4b7"
down_revision = "i5e7f9b1d3a6"
branch_labels = None
depends_on = None


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def upgrade():
    if not _has_table("platform_kv"):
        op.create_table(
            "platform_kv",
            sa.Column("key", sa.String(120), primary_key=True),
            sa.Column("value", sa.Text(), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        )
    if not _has_table("platform_audit"):
        op.create_table(
            "platform_audit",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("actor_id", sa.Integer(), nullable=True),
            sa.Column("actor_name", sa.String(255), nullable=True),
            sa.Column("action", sa.String(80), nullable=False),
            sa.Column("target", sa.String(255), nullable=True),
            sa.Column("detail", sa.Text(), nullable=True),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_platform_audit_id", "platform_audit", ["id"])
        op.create_index("ix_platform_audit_actor_id", "platform_audit", ["actor_id"])
        op.create_index("ix_platform_audit_action", "platform_audit", ["action"])
        op.create_index("ix_platform_audit_created_at", "platform_audit", ["created_at"])


def downgrade():
    if _has_table("platform_audit"):
        op.drop_table("platform_audit")
    if _has_table("platform_kv"):
        op.drop_table("platform_kv")
