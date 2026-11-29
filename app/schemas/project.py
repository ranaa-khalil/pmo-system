"""Pydantic schemas for the Project model."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

from app.models.project import PROJECT_HEALTHS, PROJECT_STATUSES  # noqa: F401 — re-exported for the vocabulary test

# The vocabulary lives once in app/models/project.py (PROJECT_STATUSES /
# PROJECT_HEALTHS); these Literals mirror it — tests pin get_args() against
# the model lists so the two can never drift. Anything outside them 422s.
ProjectStatus = Literal["Active", "On Hold", "Completed", "Cancelled"]
ProjectHealth = Literal["On track", "At risk", "Off track"]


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


class ProjectCreate(ProjectBase):
    pass


class ProjectUpdate(BaseModel):
    name: str | None = None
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


class ProjectResponse(ProjectBase):
    id: int
    project_manager_id: int | None = None
    created_at: datetime

    model_config = {"from_attributes": True}
