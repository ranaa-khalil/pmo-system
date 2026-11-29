"""Role model — based on the 12 RACI roles from RACI Matrix v2.3.

Roles are PER-TENANT registries: every tenant seeds its own copy of the 12
standard roles, so `name` is unique within a tenant (composite unique with
tenant_id), not globally. Tenant 2 may define "QA Lead" even though tenant 1
already has one — the first tenant no longer owns the registry for everyone.
"""
from sqlalchemy import Column, Integer, String, Text, UniqueConstraint

from app.database import Base


class Role(Base):
    """A role in the RACI matrix (e.g., Product Manager, Tech Lead, QA Lead)."""

    __tablename__ = "roles"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_roles_tenant_name"),
    )

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)

    def __repr__(self):
        return f"<Role(id={self.id}, name='{self.name}')>"
