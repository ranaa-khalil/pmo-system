"""UserTask model — a personal to-do item, optionally linked to a project and milestone."""
from sqlalchemy import Column, Date, ForeignKey, Integer, String, Table, Text, UniqueConstraint
from sqlalchemy.sql import func

from app.database import Base

# Valid statuses for a user task
TASK_STATUSES = ["Pending", "In Progress", "Completed", "Cancelled"]

# Valid priorities
TASK_PRIORITIES = ["Low", "Medium", "High", "Urgent"]


class UserTask(Base):
    """A personal to-do item for a user.

    Can be:
    - General (no project/milestone link)
    - Linked to a project only
    - Linked to a project + specific milestone
    """

    __tablename__ = "user_tasks"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    title = Column(String(500), nullable=False)
    description = Column(Text, nullable=True)
    assigned_to = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True)
    milestone_id = Column(Integer, ForeignKey("milestones.id", ondelete="SET NULL"), nullable=True)
    # Subtasks (checklists): self-referencing parent, one level only — a
    # subtask may never itself have a parent (guard in the router).
    parent_task_id = Column(Integer, ForeignKey("user_tasks.id", ondelete="CASCADE"), nullable=True)
    due_date = Column(Date, nullable=True, index=True)
    reminder_days = Column(Integer, default=3, nullable=False)  # remind N days before due_date
    status = Column(String(50), default="Pending", nullable=False)
    priority = Column(String(50), default="Medium", nullable=False)
    created_at = Column(String, server_default=func.now(), nullable=False)
    updated_at = Column(String, server_default=func.now(), onupdate=func.now())
    completed_at = Column(String, nullable=True)

    def __repr__(self):
        return f"<UserTask(id={self.id}, title={self.title[:30]}, status={self.status})>"

# Secondary assignees (Wrike parity: multiple assignees per task).
# The primary assignee stays UserTask.assigned_to; this M2M holds extras.
task_assignees = Table(
    "task_assignees",
    Base.metadata,
    Column("id", Integer, primary_key=True, index=True),
    Column("task_id", Integer, ForeignKey("user_tasks.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("assigned_at", String, server_default=func.now(), nullable=False),
    UniqueConstraint("task_id", "user_id", name="uq_task_assignee"),
)
