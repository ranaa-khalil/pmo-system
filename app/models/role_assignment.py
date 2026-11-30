"""RoleAssignment model — links a User to a Role on a specific Project.

This is the core of RBAC: a user can have different roles on different projects.
For example, someone can be Tech Lead on PNU Cloud but QA Lead on CloudGate.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import backref, relationship
from sqlalchemy.sql import func

from app.database import Base


class RoleAssignment(Base):
    """Assigns a user a role on a project."""

    __tablename__ = "role_assignments"
    __table_args__ = (
        UniqueConstraint("user_id", "role_id", "project_id", name="uq_user_role_project"),
    )

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=False)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    # Relationships
    user = relationship("User", backref="role_assignments")
    role = relationship("Role", backref="assignments")
    # passive_deletes: role_assignments cannot exist without their project —
    # the DB-level ON DELETE CASCADE owns the cleanup (the ORM's default
    # pre-NULLing of the NOT NULL project_id 500s the parent delete).
    project = relationship("Project", backref=backref("role_assignments", passive_deletes=True))

    def __repr__(self):
        return f"<RoleAssignment(id={self.id}, user_id={self.user_id}, role_id={self.role_id}, project_id={self.project_id})>"
