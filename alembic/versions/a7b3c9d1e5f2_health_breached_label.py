"""Project health: rename "Off track" to "Breached"

The health vocabulary is now On track | At risk | Breached (the same three
labels the computed health score uses). Existing rows keep their meaning.

Revision ID: a7b3c9d1e5f2
Revises: 6c2e91a8b4f0
"""

from alembic import op
from sqlalchemy import inspect, text

revision = "a7b3c9d1e5f2"
down_revision = "6c2e91a8b4f0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    if "projects" not in inspect(connection).get_table_names():
        return
    connection.execute(text("UPDATE projects SET health = 'Breached' WHERE health = 'Off track'"))


def downgrade() -> None:
    connection = op.get_bind()
    if "projects" not in inspect(connection).get_table_names():
        return
    connection.execute(text("UPDATE projects SET health = 'Off track' WHERE health = 'Breached'"))
