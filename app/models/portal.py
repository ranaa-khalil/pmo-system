"""Client portal models — client accounts and what clients do in the portal.

- ClientUser: a person at a client who signs in to the portal with their own
  email and password (replaces the single shared passcode per client).
- PortalMessage: the conversation between a client and the project team on a
  request. Separate from internal comments, so internal notes never leak.
- PortalReleaseDecision: a client's UAT decision on a release
  ("Approved" or "Changes requested"), with an optional comment.
- DemoRequest: a client asks for a demo with a scope and preferred times;
  the project team schedules it or proposes another time.
"""
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base

RELEASE_DECISIONS = ["Approved", "Changes requested"]
DEMO_STATUSES = ["Requested", "Proposed", "Scheduled", "Completed", "Cancelled"]


class ClientUser(Base):
    __tablename__ = "client_users"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    client_id = Column(Integer, ForeignKey("clients.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    token_version = Column(Integer, default=0, nullable=False, server_default="0")
    last_login_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PortalMessage(Base):
    __tablename__ = "portal_messages"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    item_id = Column(Integer, ForeignKey("backlog_items.id", ondelete="CASCADE"), nullable=False, index=True)
    # Exactly one author: a client user, or a team member.
    client_user_id = Column(Integer, ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    author_name = Column(String(255), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PortalReleaseDecision(Base):
    __tablename__ = "portal_release_decisions"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    release_id = Column(Integer, ForeignKey("releases.id", ondelete="CASCADE"), nullable=False, index=True)
    client_user_id = Column(Integer, ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True)
    author_name = Column(String(255), nullable=False)
    decision = Column(String(50), nullable=False)
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class DemoRequest(Base):
    __tablename__ = "demo_requests"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    client_user_id = Column(Integer, ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True)
    requested_by_name = Column(String(255), nullable=False)
    scope = Column(Text, nullable=False)
    # Up to three ISO date-times the client suggested, comma separated.
    preferred_times = Column(Text, nullable=True)
    status = Column(String(50), default="Requested", nullable=False)
    scheduled_at = Column(String(40), nullable=True)   # confirmed time (ISO)
    proposed_at = Column(String(40), nullable=True)    # time the team proposed instead (ISO)
    team_note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
