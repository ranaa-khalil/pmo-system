"""Custom roles defined by the Super admin

Adds:
  custom_roles                      — platform-wide roles (no tenant_id: every tenant can use them)
  tenant_memberships.custom_role_id — the custom role a user has in a tenant

Idempotent.

Revision ID: c6d2a8e4f7b1
Revises: b4e8c2d6f1a3
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision = "c6d2a8e4f7b1"
down_revision = "b4e8c2d6f1a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = inspect(op.get_bind())
    if "custom_roles" not in insp.get_table_names():
        op.create_table(
            "custom_roles",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("name", sa.String(100), nullable=False, unique=True),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("base_role", sa.String(50), nullable=False),
            sa.Column("areas", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_custom_roles_id", "custom_roles", ["id"])
    cols = {c["name"] for c in insp.get_columns("tenant_memberships")}
    if "custom_role_id" not in cols:
        with op.batch_alter_table("tenant_memberships") as b:
            b.add_column(sa.Column("custom_role_id", sa.Integer(), nullable=True))
            b.create_foreign_key("fk_membership_custom_role", "custom_roles", ["custom_role_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    insp = inspect(op.get_bind())
    cols = {c["name"] for c in insp.get_columns("tenant_memberships")}
    if "custom_role_id" in cols:
        with op.batch_alter_table("tenant_memberships") as b:
            b.drop_constraint("fk_membership_custom_role", type_="foreignkey")
            b.drop_column("custom_role_id")
    if "custom_roles" in insp.get_table_names():
        op.drop_table("custom_roles")
