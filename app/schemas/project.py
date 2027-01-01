"""Pydantic schemas for the Project model."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, field_validator

from app.models.project import LEGACY_HEALTHS, PROJECT_HEALTHS, PROJECT_STATUSES  # noqa: F401 — re-exported for the vocabulary test

# The vocabulary lives once in app/models/project.py (PROJECT_STATUSES /
# PROJECT_HEALTHS); these Literals mirror it — tests pin get_args() against
# the model lists so the two can never drift. Anything outside them 422s.
ProjectStatus = Literal["Active", "On Hold", "Completed", "Cancelled"]
ProjectHealth = Literal["On track", "At risk", "Breached"]


def _legacy_health(v):
    """Accept the earlier "Off track" label and store it as "Breached"."""
    return LEGACY_HEALTHS.get(v, v) if isinstance(v, str) else v


class ProjectBase(BaseModel):
    name: str
    client_id: int
    description: str | None = None
    status: ProjectStatus = "Active"
    health: ProjectHealth | None = None
    budget_hours: float | None = None
    budget_amount: float | None = None
    project_type: str | None = "software"  # software | ai | marketing | operations
    start_date: date | None = None
    github_repo: str | None = None
    version_prefix: str | None = None  # e.g. "1.0" — first release auto-numbers to 1.0.0
    dev_url: str | None = None
    uat_url: str | None = None
    prod_url: str | None = None

    @field_validator("health", mode="before")
    @classmethod
    def _health_legacy(cls, v):
        return _legacy_health(v)

class ProjectCreate(ProjectBase):
    pass


class ProjectUpdate(BaseModel):
    name: str | None = None
    client_id: int | None = None
    description: str | None = None
    status: ProjectStatus | None = None
    health: ProjectHealth | None = None
    budget_hours: float | None = None
    budget_amount: float | None = None
    project_type: str | None = None
    start_date: date | None = None
    github_repo: str | None = None
    version_prefix: str | None = None
    dev_url: str | None = None
    uat_url: str | None = None
    prod_url: str | None = None

    @field_validator("health", mode="before")
    @classmethod
    def _health_legacy(cls, v):
        return _legacy_health(v)

class ProjectResponse(ProjectBase):
    id: int
    project_manager_id: int | None = None
    created_at: datetime

    # Card metadata (Projects page, screen 09) — computed per request in
    # list_projects and never stored (health.py's rule: derived from real
    # rows). Optional with None defaults, so create/update/detail responses
    # keep their exact shape and existing consumers see no change.
    items_total: int | None = None
    items_shipped: int | None = None
    items_overdue: int | None = None
    health_pct: int | None = None
    gate_aging: int | None = None
    next_release: dict | None = None
    team: list[dict] | None = None

    model_config = {"from_attributes": True}
