"""Pydantic schemas for approval workflow."""
from pydantic import BaseModel, field_validator, model_validator


class ApprovalStepCreate(BaseModel):
    role_name: str
    step_order: int
    approver_id: int | None = None

    @field_validator("role_name")
    @classmethod
    def role_name_not_blank(cls, v: str) -> str:
        """A step without a role can never be claimed — reject blank/whitespace names."""
        if not v.strip():
            raise ValueError("role_name must not be empty")
        return v.strip()


class ApprovalStepResponse(BaseModel):
    id: int
    request_id: int
    step_order: int
    role_name: str
    approver_id: int | None = None
    approver_name: str | None = None
    status: str
    comment: str | None = None
    decided_at: str | None = None
    model_config = {"from_attributes": True}


class ApprovalRequestCreate(BaseModel):
    project_id: int
    title: str
    description: str | None = None
    request_type: str
    release_id: int | None = None
    target_phase: str | None = None
    steps: list[ApprovalStepCreate]

    @model_validator(mode="after")
    def steps_form_contiguous_chain(self):
        """step_order values must be a contiguous 1..N permutation.

        A gap (e.g. [1, 3]) creates a chain whose current_step 2 matches no
        step — a permanent dead-end; duplicate orders complete the request
        while a step is still Pending. 422 at creation instead.
        """
        orders = sorted(s.step_order for s in self.steps)
        if orders != list(range(1, len(self.steps) + 1)):
            raise ValueError(
                "step_order values must form a contiguous 1..N sequence "
                "(e.g. 1,2,3 — no gaps, no duplicates)"
            )
        return self


class ApprovalDecision(BaseModel):
    comment: str | None = None


class ApprovalChecklistVerify(BaseModel):
    """PATCH /approvals/{id}/checklist/{item_id} — toggle verification."""
    verified: bool
    evidence_url: str | None = None


class ApprovalChecklistItemResponse(BaseModel):
    """One verifiable gate checklist item (gate-evidence P1)."""
    id: int
    request_id: int
    text: str
    source: str
    verified: bool
    verified_by: int | None = None
    verified_by_name: str | None = None
    verified_at: str | None = None
    evidence_url: str | None = None
    model_config = {"from_attributes": True}


class ApprovalRequestResponse(BaseModel):
    id: int
    project_id: int
    title: str
    description: str | None = None
    request_type: str
    requested_by: int | None = None
    status: str
    current_step: int
    release_id: int | None = None
    target_phase: str | None = None
    model_config = {"from_attributes": True}


class ApprovalRequestWithStepsResponse(ApprovalRequestResponse):
    steps: list[ApprovalStepResponse] = []
    checklist: list[ApprovalChecklistItemResponse] = []
