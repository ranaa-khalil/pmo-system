"""Release model — groups backlog items into a versioned release.

The release stage ladder is DATA per project type, resolved by
app.services.lifecycle.release_lifecycle (the software family walks the
7-phase V-cycle; other ladders come from the template's release_stages).

Each release links to backlog items and can generate release notes.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import backref, relationship
from sqlalchemy.sql import func

from app.database import Base


class Release(Base):
    """A versioned release that groups backlog items through the V-cycle."""

    __tablename__ = "releases"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(String(50), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    status = Column(String(50), default="Planning", nullable=False)
    target_date = Column(String(50), nullable=True)
    release_date = Column(String(50), nullable=True)
    release_notes = Column(Text, nullable=True)
    # Phase 4 Revision B: the Scope card's freeze (handoff 23) — links newer
    # than scope_frozen_at are the unplanned items flagged before UAT.
    scope_frozen_at = Column(String(50), nullable=True)
    scope_frozen_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    milestone_id = Column(Integer, ForeignKey("milestones.id", ondelete="SET NULL"), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    # passive_deletes: a release cannot exist without its project — the
    # DB-level ON DELETE CASCADE owns the cleanup (the ORM's default
    # pre-NULLing of the NOT NULL project_id 500s the parent delete).
    project = relationship("Project", backref=backref("releases", passive_deletes=True))
    items = relationship("ReleaseItem", backref="release", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Release(id={self.id}, version={self.version}, status={self.status})>"


class ReleaseItem(Base):
    """Links a backlog item to a release (many-to-many)."""

    __tablename__ = "release_items"
    __table_args__ = (
        UniqueConstraint("release_id", "backlog_item_id", name="uq_release_backlog"),
    )

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    release_id = Column(Integer, ForeignKey("releases.id", ondelete="CASCADE"), nullable=False, index=True)
    backlog_item_id = Column(Integer, ForeignKey("backlog_items.id", ondelete="CASCADE"), nullable=False)
    # Phase 4 Revision B: when the item was linked — the scope diff reads it
    # (links newer than releases.scope_frozen_at are unplanned). Existing
    # links stay NULL = planned by definition.
    added_at = Column(String(50), nullable=True)

    # Relationship
    backlog_item = relationship("BacklogItem", backref="release_links")

    def __repr__(self):
        return f"<ReleaseItem(release_id={self.release_id}, backlog_item_id={self.backlog_item_id})>"
