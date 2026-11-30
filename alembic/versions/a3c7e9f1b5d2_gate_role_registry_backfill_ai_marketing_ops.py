"""Backfill the AI/marketing/operations gate roles into every tenant registry

The governance review P1: the lifecycle templates (services/lifecycle.py)
gate-keep AI/marketing/operations phases through the roles 'Data/ML Lead',
'Content Lead', and 'Operations Lead' — NONE of which existed in the seeded
per-tenant registry (app/seed.py carried the 12 core RACI roles only). For
those releases the gate role resolved to no Role row, so the approval step's
auto-assignment always failed, the step stayed unassigned, and ANY tenant
user could claim and approve the gate (claim-by-anyone) — and the frontend
dropdown could not offer the role either.

What this revision does (data-only; the schema is untouched, idempotent via
the NOT EXISTS guard — the d4e8f2a6b1c3 pattern mirrored):

  Backfill the three gate roles (with their registry descriptions) for
  EVERY existing tenant that lacks them. A tenant already carrying a role
  name gets nothing; safe to re-run.

Revision ID: a3c7e9f1b5d2
Revises: a9b3d5f7c1e8
Create Date: 2026-11-29
"""
from sqlalchemy import text

from alembic import op

# revision identifiers, used by Alembic.
revision = "a3c7e9f1b5d2"
down_revision = "a9b3d5f7c1e8"
branch_labels = None
depends_on = None

# The three lifecycle gate roles that had no registry row (app/seed.py
# RACI_ROLES — mirrored here so the migration stays self-contained even if
# the seed list grows later).
GATE_ROLES = [
    ("Data/ML Lead", "Owns dataset readiness and model design. Accountable for data, model, and evaluation gates."),
    ("Content Lead", "Owns content production for marketing campaigns. Accountable for the Content Production gate."),
    ("Operations Lead", "Owns execution for operations work. Accountable for the Execute gate."),
]


def _backfill_gate_roles(conn) -> None:
    """The three gate roles for EVERY tenant missing them (idempotent)."""
    tenant_ids = [row[0] for row in conn.execute(text("SELECT id FROM tenants")).fetchall()]
    for tenant_id in tenant_ids:
        for name, description in GATE_ROLES:
            # Distinct placeholders per usage — psycopg deduces one type per
            # placeholder, and the SELECT-list vs WHERE usages differ
            # (text vs varchar), which would fail the live apply.
            conn.execute(
                text(
                    "INSERT INTO roles (tenant_id, name, description) "
                    "SELECT :ins_tenant_id, :ins_name, :ins_description WHERE NOT EXISTS ("
                    "SELECT 1 FROM roles WHERE tenant_id = :chk_tenant_id AND name = :chk_name)"
                ),
                {"ins_tenant_id": tenant_id, "ins_name": name, "ins_description": description,
                 "chk_tenant_id": tenant_id, "chk_name": name},
            )


def upgrade() -> None:
    _backfill_gate_roles(op.get_bind())


def downgrade() -> None:
    """Remove the backfilled gate roles — but only where nothing references
    them: a RoleAssignment on a backfilled role keeps the role (deleting it
    would orphan the assignment and re-degrade that gate)."""
    conn = op.get_bind()
    for name, _ in GATE_ROLES:
        conn.execute(
            text(
                "DELETE FROM roles WHERE name = :name AND NOT EXISTS ("
                "SELECT 1 FROM role_assignments WHERE role_assignments.role_id = roles.id)"
            ),
            {"name": name},
        )
