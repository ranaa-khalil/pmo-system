"""Repair roles uniqueness on legacy databases stamped at the old head.

The November 30 deployment stamped its pre-Alembic database at head, so the
earlier per-tenant roles revision never ran there. Fresh databases already
receive this change from d4e8f2a6b1c3; this revision safely handles both.

Revision ID: 6c2e91a8b4f0
Revises: f7a3e9c1d5b8
"""

from alembic import op
from sqlalchemy import inspect, text

revision = "6c2e91a8b4f0"
down_revision = "f7a3e9c1d5b8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    if connection.dialect.name != "postgresql":
        return

    inspector = inspect(connection)
    constraints = inspector.get_unique_constraints("roles")
    if not any(item.get("column_names") == ["tenant_id", "name"] for item in constraints):
        connection.execute(text(
            "ALTER TABLE roles ADD CONSTRAINT uq_roles_tenant_name UNIQUE (tenant_id, name)"
        ))

    for item in constraints:
        if item.get("column_names") == ["name"] and item.get("name"):
            name = connection.dialect.identifier_preparer.quote(item["name"])
            connection.execute(text(f"ALTER TABLE roles DROP CONSTRAINT {name}"))


def downgrade() -> None:
    # Restoring a global unique would fail once multiple tenants share a role
    # name, so the repaired constraint is intentionally retained.
    pass
