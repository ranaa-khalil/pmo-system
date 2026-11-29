"""Approval workflow models — RACI gate approval chains.

When a release, backlog item, or form needs approval, an ApprovalRequest is
created with a chain of ApprovalSteps. Each step represents a RACI role that
must approve before the request can proceed.

The RACI registry (RACI Matrix v2.3, seeded per tenant — app/seed.py
RACI_ROLES): Product Owner, Product Manager, Business Lead, UX Designer,
Tech Lead, Engineering Team, QA Lead, QA Engineer, DevOps Lead,
DevOps Engineer, CX Engineer, PMO, Data/ML Lead, Content Lead,
Operations Lead
"""
from sqlalchemy import Boolean, Column, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base

# Valid request types
REQUEST_TYPES = ["release", "hotfix", "rollback", "backlog_advance", "form_signoff"]

# Valid checklist item sources:
# - "lifecycle": seeded from the gate's lifecycle template checklist (advisory)
# - "readiness": seeded from the computed release_readiness signals (blocking)
# - "manual":    added by hand during the review (advisory; reserved)
CHECKLIST_SOURCES = ["lifecycle", "readiness", "manual"]

# Valid statuses — Cancelled is set by the requester's withdraw endpoint
# (POST /approvals/{id}/withdraw, allowed only while every step is Pending)
APPROVAL_STATUSES = ["Pending", "Approved", "Rejected", "Skipped", "Cancelled"]


class ApprovalRequest(Base):
    """A request that goes through a multi-step RACI approval chain."""

    __tablename__ = "approval_requests"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    request_type = Column(String(100), nullable=False)
    requested_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status = Column(String(50), default="Pending", nullable=False)
    current_step = Column(Integer, default=1, nullable=False)
    # Auto-routing: link to a specific release + the phase transition this approval gates
    release_id = Column(Integer, ForeignKey("releases.id", ondelete="CASCADE"), nullable=True)
    target_phase = Column(String(50), nullable=True)  # e.g. "In Progress" — the phase this approval unlocks
    created_at = Column(String, server_default=func.now(), nullable=False)
    updated_at = Column(String, server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<ApprovalRequest(id={self.id}, title={self.title}, status={self.status})>"


class ApprovalStep(Base):
    """A single step in an approval chain, tied to a RACI role."""

    __tablename__ = "approval_steps"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    request_id = Column(Integer, ForeignKey("approval_requests.id", ondelete="CASCADE"), nullable=False, index=True)
    step_order = Column(Integer, nullable=False)
    role_name = Column(String(100), nullable=False)
    approver_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status = Column(String(50), default="Pending", nullable=False, index=True)
    comment = Column(Text, nullable=True)
    decided_at = Column(String, nullable=True)
    created_at = Column(String, server_default=func.now(), nullable=False)

    def __repr__(self):
        return f"<ApprovalStep(id={self.id}, order={self.step_order}, role={self.role_name}, status={self.status})>"


class ApprovalChecklistItem(Base):
    """One verifiable item on an approval's gate checklist (gate-evidence P1).

    Seeded when a gate approval is created: items from the lifecycle
    template's checklist (source="lifecycle") and items from the computed
    release_readiness signals (source="readiness"). The approver records
    per-item verification (verified + verified_by/verified_at) and may
    attach an evidence link (evidence_url — an ItemProof/FormInstance/guest
    artifact). Readiness items are BLOCKING: approve_step 422s while any of
    them is unverified; lifecycle/manual items stay advisory.
    """

    __tablename__ = "approval_checklist_items"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, nullable=True, index=True)
    request_id = Column(Integer, ForeignKey("approval_requests.id", ondelete="CASCADE"), nullable=False, index=True)
    text = Column(Text, nullable=False)
    source = Column(String(50), nullable=False, default="lifecycle")
    verified = Column(Boolean, nullable=False, default=False)
    verified_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    verified_at = Column(String, nullable=True)
    evidence_url = Column(String(500), nullable=True)

    def __repr__(self):
        return f"<ApprovalChecklistItem(id={self.id}, request={self.request_id}, source={self.source}, verified={self.verified})>"
