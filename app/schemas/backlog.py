"""Pydantic schemas for backlog items."""

from datetime import date

from pydantic import BaseModel, field_validator


class BacklogItemBrief(BaseModel):
    """Minimal info about a backlog item, used for dependency display."""
    id: int
    title: str
    current_phase: str
    status: str
    model_config = {"from_attributes": True}


class BacklogItemBase(BaseModel):
    title: str
    description: str | None = None
    priority: str = "Medium"
    kpi_id: int | None = None
    epic: str | None = None
    item_type: str | None = None
    primary_actor: str | None = None
    story_points: int | None = None
    target_release: str | None = None
    acceptance_criteria: str | None = None
    dependencies: str | None = None
    board_order: int | None = None
    source: str = "Internal"  # Phase 4 Revision A: Internal | Client request | Copilot

    @field_validator("kpi_id", "story_points", "board_order", mode="before")
    @classmethod
    def _empty_ids_to_none(cls, v):
        """Forms send untouched selects/number inputs as "" — treat as unset."""
        if isinstance(v, str) and not v.strip():
            return None
        return v


class BacklogItemCreate(BacklogItemBase):
    project_id: int
    current_phase: str | None = None
    parent_item_id: int | None = None

    @field_validator("parent_item_id", mode="before")
    @classmethod
    def _empty_parent_to_none(cls, v):
        if isinstance(v, str) and not v.strip():
            return None
        return v


class BacklogItemUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    current_phase: str | None = None
    status: str | None = None
    priority: str | None = None
    assigned_to: int | None = None
    kpi_id: int | None = None
    epic: str | None = None
    item_type: str | None = None
    primary_actor: str | None = None
    story_points: int | None = None
    target_release: str | None = None
    acceptance_criteria: str | None = None
    dependencies: str | None = None
    start_date: date | None = None  # ISO date — Gantt scheduling
    end_date: date | None = None
    source: str | None = None  # Phase 4 Revision A: Internal | Client request | Copilot

    @field_validator("kpi_id", "story_points", "assigned_to", mode="before")
    @classmethod
    def _empty_ids_to_none(cls, v):
        """Forms send untouched selects/number inputs as "" — treat as unset."""
        if isinstance(v, str) and not v.strip():
            return None
        return v


class BacklogItemResponse(BacklogItemBase):
    id: int
    project_id: int
    current_phase: str
    status: str
    owner_name: str | None = None  # handoff 18 owner column (additive)
    item_code: str | None = None  # handoff 18 item code, e.g. PNU-12 (additive)
    github_issue_number: int | None = None
    github_synced_at: str | None = None
    github_issue_url: str | None = None
    github_state: str | None = None
    github_labels: str | None = None
    github_assignees: str | None = None
    github_last_sync_at: str | None = None
    assigned_to: int | None = None
    assigned_to_name: str | None = None
    board_order: int | None = None
    start_date: date | None = None
    end_date: date | None = None
    actual_start_date: date | None = None  # machine-stamped (Timeline P2)
    actual_end_date: date | None = None
    depends_on: list[BacklogItemBrief] = []
    blocked_by: list[BacklogItemBrief] = []
    parent_item_id: int | None = None
    # Requirement checks (Phase 4 Revision C, handoff 21/22): the drawer's
    # panel reads this bundle — readiness (derived or override) + both
    # validation blocks with who + when. requirement_state is the flat
    # per-item state the Work list's quality filters read.
    requirement: dict = {}
    requirement_state: dict = {}
    model_config = {"from_attributes": True}


class SubitemTree(BaseModel):
    """An item with its sub-items and progress rollup."""

    id: int
    title: str
    current_phase: str
    status: str
    children: list[BacklogItemBrief] = []
    rollup: dict = {}
    model_config = {"from_attributes": True}


class DependencyAdd(BaseModel):
    """Add a dependency: this item depends on the specified item."""
    depends_on_id: int


class BoardReorderEntry(BaseModel):
    """One card's lane position: per-lane counter (0 = top of the lane)."""
    id: int
    board_order: int


class BoardReorder(BaseModel):
    """Batch card-order update for the Kanban board."""
    order: list[BoardReorderEntry]
