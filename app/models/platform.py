"""Platform-level data owned by the Super admin console.

PlatformKV   — small platform settings and per-tenant billing details, keyed
               by name (platform settings, tenant_billing:{id}, admin_role:{id},
               report packaging). Values are JSON text.
PlatformAudit — every change made in the platform admin console, with who,
               what, and an optional reason.
"""
from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base


class PlatformKV(Base):
    __tablename__ = "platform_kv"

    key = Column(String(120), primary_key=True)
    value = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class PlatformAudit(Base):
    __tablename__ = "platform_audit"

    id = Column(Integer, primary_key=True, index=True)
    actor_id = Column(Integer, nullable=True, index=True)
    actor_name = Column(String(255), nullable=True)
    action = Column(String(80), nullable=False, index=True)
    target = Column(String(255), nullable=True)
    detail = Column(Text, nullable=True)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
