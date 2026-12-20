"""Client model — represents a client organization (e.g., NITC/PNU, GO Telecom)."""
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.sql import func

from app.database import Base


class Client(Base):
    """A client organization that Obelion serves."""

    __tablename__ = "clients"
    __table_args__ = (UniqueConstraint("contact_email", name="uq_client_email"),)

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    name = Column(String(255), nullable=False)
    contact_name = Column(String(255), nullable=True)
    contact_email = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    # Industry label (proto 11: the client subtitle prefixes it — "Government · 2 engagements").
    industry = Column(String(120), nullable=True)
    account_manager_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Client portal: hashed passcode; NULL/empty = portal disabled for this client.
    # Portal logins authenticate by contact_email + passcode.
    portal_passcode_hash = Column(String(255), nullable=True)
    # Postgres rejects DEFAULT 0 on BOOLEAN (DEFAULT FALSE is what
    # app/migrate.py and production use) — fresh create_all/alembic deploys
    # must not diverge from the live schema.
    portal_enabled = Column(Boolean, nullable=False, server_default=text("false"))
    # What the client sees on the portal (JSON string of booleans); NULL = all visible.
    portal_share = Column(String(), nullable=True)
    portal_invite_sent_at = Column(DateTime(timezone=True), nullable=True)
    portal_last_signed_in_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    def __repr__(self):
        return f"<Client(id={self.id}, name='{self.name}')>"
