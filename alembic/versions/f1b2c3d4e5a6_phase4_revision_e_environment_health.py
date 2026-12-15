"""Phase 4 Revision E: environment health

Revision ID: f1b2c3d4e5a6
Revises: e5a9c3f1d7b4
Create Date: 2026-12-15
"""
from alembic import op
import sqlalchemy as sa

revision = "f1b2c3d4e5a6"
down_revision = "e5a9c3f1d7b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if not insp.has_table("infra_environments"):
        return
    cols = {c["name"] for c in insp.get_columns("infra_environments")}
    if "health" not in cols:
        if conn.dialect.name == "sqlite":
            conn.execute(sa.text(
                "ALTER TABLE infra_environments ADD COLUMN health VARCHAR(50) "
                "NOT NULL DEFAULT 'healthy'"))
        else:
            op.add_column(
                "infra_environments",
                sa.Column("health", sa.String(50), nullable=False,
                          server_default="healthy"))


def downgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if insp.has_table("infra_environments"):
        cols = {c["name"] for c in insp.get_columns("infra_environments")}
        if "health" in cols:
            op.drop_column("infra_environments", "health")
