"""Saved app data for the design-built frontend (web/).

One JSON document per company workspace (kind="workspace", workspace_id = tenant id) and
one for the platform console (kind="platform", workspace_id NULL). The frontend
keeps its own data model; the backend stores it, merges concurrent edits item
by item, keeps passwords out of it (they live hashed on users) and mirrors
people into the users table so sign-in is real.
"""
from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.sql import func

from app.database import Base


class AppDoc(Base):
    __tablename__ = "app_docs"
    __table_args__ = (UniqueConstraint("kind", "workspace_id", name="uq_app_docs_kind_workspace"),)

    id = Column(Integer, primary_key=True, index=True)
    kind = Column(String(20), nullable=False, index=True)
    workspace_id = Column(Integer, nullable=True, index=True)  # the tenant; NULL for the platform doc
    version = Column(Integer, nullable=False, default=0)
    data = Column(Text, nullable=False, default="{}")
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
