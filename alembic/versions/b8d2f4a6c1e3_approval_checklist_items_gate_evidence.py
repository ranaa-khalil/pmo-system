"""Create approval_checklist_items — verifiable gate checklist state.

The 5-lens review P1: gate approvals carried an advisory checklist rendered
as STATIC TEXT into the approval description (releases.py / release_machine.py)
— the approver could not record per-item verification or attach evidence, and
nothing on the advance path consulted computed readiness, so a release gate
could be approved with zero evidence.

What this revision does (schema-only; the seeding is application-level —
_create_phase_approval seeds rows for every NEW gate approval):

  Create approval_checklist_items: one verifiable item per gate, seeded from
  the lifecycle template's checklist (source='lifecycle', advisory) and from
  the computed release_readiness signals (source='readiness', blocking —
  approve_step 422s while any is unverified). The approver records
  verification (verified + verified_by/verified_at) and may attach an
  evidence link (evidence_url).

Revision ID: b8d2f4a6c1e3
Revises: a3c7e9f1b5d2
Create Date: 2026-11-29
"""
import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "b8d2f4a6c1e3"
down_revision = "a3c7e9f1b5d2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    # Inspector-guarded (the a9b3d5f7c1e8 pattern): the stamp-then-upgrade
    # path bootstraps the FULL model schema via create_all before stamping —
    # a DB that already built the model schema has this table and its
    # indexes, so the create is a no-op there.
    if not inspector.has_table("approval_checklist_items"):
        op.create_table(
            "approval_checklist_items",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("tenant_id", sa.Integer(), nullable=True),
            sa.Column("request_id", sa.Integer(), nullable=False),
            sa.Column("text", sa.Text(), nullable=False),
            sa.Column("source", sa.String(length=50), nullable=False, server_default="lifecycle"),
            sa.Column("verified", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("verified_by", sa.Integer(), nullable=True),
            sa.Column("verified_at", sa.String(), nullable=True),
            sa.Column("evidence_url", sa.String(length=500), nullable=True),
            sa.ForeignKeyConstraint(
                ["request_id"], ["approval_requests.id"], ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["verified_by"], ["users.id"], ondelete="SET NULL",
            ),
            sa.PrimaryKeyConstraint("id"),
        )
    existing = {i["name"] for i in sa.inspect(conn).get_indexes("approval_checklist_items")}
    for name, column in [
        ("ix_approval_checklist_items_id", "id"),
        ("ix_approval_checklist_items_tenant_id", "tenant_id"),
        ("ix_approval_checklist_items_request_id", "request_id"),
    ]:
        if name not in existing:
            op.create_index(name, "approval_checklist_items", [column])


def downgrade() -> None:
    conn = op.get_bind()
    if not sa.inspect(conn).has_table("approval_checklist_items"):
        return
    existing = {i["name"] for i in sa.inspect(conn).get_indexes("approval_checklist_items")}
    for name in [
        "ix_approval_checklist_items_request_id",
        "ix_approval_checklist_items_tenant_id",
        "ix_approval_checklist_items_id",
    ]:
        if name in existing:
            op.drop_index(name, table_name="approval_checklist_items")
    op.drop_table("approval_checklist_items")
