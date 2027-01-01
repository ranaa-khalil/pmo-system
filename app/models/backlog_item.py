"""BacklogItem model — a business requirement following the 9-phase release process."""
from sqlalchemy import Column, Date, ForeignKey, Integer, String, Table, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database import Base

# The 9 phases of the release process, in order
# Phases that individual backlog items go through (item-level)
ITEM_PHASES = [
    "Requirements",
    "Design",
    "Development",
    "Testing",
    "Ready for UAT",
]

# Phases that happen at the release level (after items are bundled)
RELEASE_PHASES = [
    "UAT",
    "Pre-Release",
    "Release",
    "Post-Release",
    "Retrospective",
]

# Full 9-phase process (for reference / display)
PHASES = ITEM_PHASES + RELEASE_PHASES

# Valid statuses for a backlog item
STATUSES = ["Draft", "In Progress", "Blocked", "Done", "Cancelled"]

# Valid priorities
PRIORITIES = ["Low", "Medium", "High", "Critical"]

# Association table for self-referential many-to-many dependencies
# A row (dependent_id, depends_on_id) means: item `dependent_id` depends on item `depends_on_id`
backlog_dependencies = Table(
    "backlog_dependencies",
    Base.metadata,
    Column("dependent_id", Integer, ForeignKey("backlog_items.id", ondelete="CASCADE"), primary_key=True),
    Column("depends_on_id", Integer, ForeignKey("backlog_items.id", ondelete="CASCADE"), primary_key=True),
)


class BacklogItem(Base):
    """A business requirement / backlog item that flows through the 9-phase process."""

    __tablename__ = "backlog_items"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(500), nullable=False)
    description = Column(Text, nullable=True)
    current_phase = Column(String(50), default="Requirements", nullable=False, index=True)
    status = Column(String(50), default="Draft", nullable=False)
    priority = Column(String(50), default="Medium", nullable=False)
    # Extended fields from Master Backlog
    epic = Column(String(200), nullable=True)
    item_type = Column(String(50), nullable=True)  # Feature, Bug, Enhancement, etc.
    primary_actor = Column(String(100), nullable=True)  # End Customer, Platform Admin, etc.
    story_points = Column(Integer, nullable=True)
    target_release = Column(String(50), nullable=True)  # e.g. "2026-08"
    acceptance_criteria = Column(Text, nullable=True)
    dependencies = Column(Text, nullable=True)  # legacy free-text field (kept for backward compat)
    github_issue_number = Column(Integer, nullable=True)
    github_synced_at = Column(String, nullable=True)  # ISO timestamp of last GitHub export
    github_issue_url = Column(String(500), nullable=True)  # full URL to the GitHub issue
    # Reverse-sync fields (GitHub → PMO)
    github_state = Column(String(20), nullable=True)  # 'open' or 'closed'
    github_labels = Column(String(500), nullable=True)  # comma-separated labels from GitHub
    github_assignees = Column(String(500), nullable=True)  # comma-separated assignee logins
    github_last_sync_at = Column(String, nullable=True)  # ISO timestamp of last import from GitHub
    assigned_to = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Set when a client raised this item from the portal (a "client request").
    requested_by_client_user_id = Column(Integer, ForeignKey("client_users.id", ondelete="SET NULL"), nullable=True, index=True)
    kpi_id = Column(Integer, ForeignKey("kpis.id", ondelete="SET NULL"), nullable=True)
    # Board ordering within a phase lane (Kanban). Lower = higher in the lane.
    # NULL = never manually ordered — lane falls back to created_at ordering.
    board_order = Column(Integer, nullable=True, index=True)
    # Sub-issues (GitHub Boards parity): self-referencing parent, one level
    # only — a sub-item may never itself have a parent (guarded in the router).
    parent_item_id = Column(Integer, ForeignKey("backlog_items.id", ondelete="CASCADE"), nullable=True, index=True)
    # Phase 4 Revision A: where the item came from — Internal | Client request
    # | Copilot. The Work · List rows show a '· client request' source note.
    source = Column(String(20), nullable=False, default="Internal", server_default="Internal")
    # Requirement checks (Phase 4 Revision C, handoff 21/22): the drawer's
    # requirement panel. readiness is derived (description + criteria + owner)
    # unless overridden by hand; each validation carries a Product Owner and a
    # client sign-off — all three blocks gate the release leaving Planning.
    requirement_ready_override = Column(String(20), nullable=True)  # 'ready' | 'not_ready' | NULL
    req_validated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    req_validated_at = Column(String(50), nullable=True)
    req_client_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    req_client_at = Column(String(50), nullable=True)
    criteria_validated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    criteria_validated_at = Column(String(50), nullable=True)
    criteria_client_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    criteria_client_at = Column(String(50), nullable=True)

    @property
    def requirement_state(self) -> dict:
        """Flat requirement-check state for list payloads (handoff 22).

        readiness is derived (description + criteria + owner) unless
        overridden by hand; the two validations need both sign-offs.
        from_attributes serializes this into every item response, so the
        Work list's quality filters read the same state the drawer shows.
        """
        derived = bool(self.description and self.acceptance_criteria and self.assigned_to)
        ready = self.requirement_ready_override or ("ready" if derived else "not_ready")
        return {
            "ready": ready,
            "derived_ready": derived,
            # The client signs off from the portal (time only) or a teammate records it for them.
            "req_validated": bool(self.req_validated_by and self.req_client_at),
            "criteria_validated": bool(self.criteria_validated_by and self.criteria_client_at),
        }
    # Gantt scheduling: planned window for this item (drag on the item Gantt)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    # Actuals (Timeline P2): machine-stamped — actual start on the first
    # advance, actual end when the item reaches Done. Baseline-vs-actual
    # bars on the item Gantt read these; they are never user-edited.
    actual_start_date = Column(Date, nullable=True)
    actual_end_date = Column(Date, nullable=True)
    created_at = Column(String, server_default=func.now(), nullable=False)
    updated_at = Column(String, server_default=func.now(), onupdate=func.now())

    # Self-referential many-to-many: this item depends on these items
    depends_on = relationship(
        "BacklogItem",
        secondary=backlog_dependencies,
        primaryjoin=(id == backlog_dependencies.c.dependent_id),
        secondaryjoin=(id == backlog_dependencies.c.depends_on_id),
        backref="blocked_by",
        lazy="selectin",
    )

    # Assignee: resolved user for the drawer's Owner row (serialized as the name)
    assignee = relationship("User", foreign_keys=[assigned_to], lazy="selectin", viewonly=True)

    @property
    def assigned_to_name(self):
        return self.assignee.name if self.assignee else None


    # Sub-items: children of this item (one level deep)
    subitems = relationship(
        "BacklogItem",
        primaryjoin=(id == parent_item_id),
        lazy="selectin",
        viewonly=True,
    )

    def __repr__(self):
        return f"<BacklogItem(id={self.id}, title={self.title[:30]}, phase={self.current_phase})>"
