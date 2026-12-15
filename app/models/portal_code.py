"""PortalCode — a one-time sign-in code for a client portal login."""
from sqlalchemy import Column, DateTime, Integer, String
from sqlalchemy.sql import func

from app.database import Base


class PortalCode(Base):
    """A one-time 6-digit code emailed to a client contact (expires in 10 minutes)."""

    __tablename__ = "portal_codes"

    id = Column(Integer, primary_key=True, index=True)
    client_id = Column(Integer, nullable=False, index=True)
    contact_email = Column(String(255), nullable=False)
    code_hash = Column(String(255), nullable=False)  # bcrypt — never the code itself
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    def __repr__(self):
        return f"<PortalCode(id={self.id}, client_id={self.client_id})>"
