"""Revision G: portal one-time codes, share settings, invite tracking.

Revision ID: h4d6f8a0c2e4
Revises: g2c4e6a8b1d3
Create Date: 2026-12-15
"""
from alembic import op
import sqlalchemy as sa

revision = "h4d6f8a0c2e4"
down_revision = "g2c4e6a8b1d3"
branch_labels = None
depends_on = None


def _has_column(table: str, column: str) -> bool:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    return column in [c["name"] for c in insp.get_columns(table)]


def _has_table(table: str) -> bool:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    return table in insp.get_table_names()


DEFAULT_SHARE = '{"progress": true, "signoff": true, "validation": true, "reports": true, "decisions": true, "requests": true}'


def upgrade() -> None:
    if not _has_column("clients", "portal_share"):
        op.add_column("clients", sa.Column("portal_share", sa.String(), nullable=True, server_default=DEFAULT_SHARE))
    if not _has_column("clients", "portal_invite_sent_at"):
        op.add_column("clients", sa.Column("portal_invite_sent_at", sa.DateTime(timezone=True), nullable=True))
    if not _has_column("clients", "portal_last_signed_in_at"):
        op.add_column("clients", sa.Column("portal_last_signed_in_at", sa.DateTime(timezone=True), nullable=True))
    if not _has_table("portal_codes"):
        op.create_table(
            "portal_codes",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("client_id", sa.Integer(), nullable=False),
            sa.Column("contact_email", sa.String(255), nullable=False),
            sa.Column("code_hash", sa.String(255), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )
        op.create_index("ix_portal_codes_client_id", "portal_codes", ["client_id"])


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = insp.get_table_names()
    if "portal_codes" in tables:
        op.drop_table("portal_codes")
    cols = [c["name"] for c in insp.get_columns("clients")]
    with op.batch_alter_table("clients") as batch:
        for col in ("portal_last_signed_in_at", "portal_invite_sent_at", "portal_share"):
            if col in cols:
                batch.drop_column(col)
