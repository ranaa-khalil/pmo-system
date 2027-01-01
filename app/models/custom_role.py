"""Custom roles: defined by the platform's Super admin, given to users by a Company Admin.

A custom role starts from one of the four main roles (its base) and can turn
permission areas off. It can never give more than its base role allows, so
every existing permission check keeps working and the custom role only narrows
it. Enforced in one place: app/services/custom_roles.py.
"""
from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base


class CustomRole(Base):
    __tablename__ = "custom_roles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False, unique=True)
    description = Column(Text, nullable=True)
    base_role = Column(String(50), nullable=False)  # company_admin | account_manager | project_manager | team_member
    areas = Column(Text, nullable=False, default="{}")  # JSON {area_id: bool}; a missing area is on
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
