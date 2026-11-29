"""Tenant schemas — request/response models for tenant management."""
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class TenantBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    slug: str = Field(..., min_length=2, max_length=100, pattern=r"^[a-z0-9][a-z0-9-]*[a-z0-9]$")


class TenantCreate(TenantBase):
    pass


class TenantUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    logo_url: str | None = None
    # Per-tenant limit overrides — the canonical limit vocabulary
    # (usage_service.LIMIT_KEYS); unknown keys 422 at the update endpoint.
    limits: dict | None = None


class TenantResponse(TenantBase):
    id: int
    plan: str
    status: str
    logo_url: str | None = None
    branding: dict = {}
    created_at: datetime

    model_config = {"from_attributes": True}

    from pydantic import field_validator

    @field_validator("branding", mode="before")
    @classmethod
    def _null_branding_is_empty(cls, v):
        """Legacy rows carry NULL branding — coerce to {} instead of a 500."""
        return v if isinstance(v, dict) else {}


class TenantMembershipResponse(BaseModel):
    id: int
    user_id: int
    tenant_id: int
    role: str
    joined_at: datetime
    user_email: str
    user_name: str
    is_active: bool = True

    model_config = {"from_attributes": True}


class InviteRequest(BaseModel):
    email: EmailStr
    role: str = Field("member", pattern=r"^(owner|admin|member)$")


class AcceptInviteRequest(BaseModel):
    token: str
    name: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=8, max_length=72)


class SwitchTenantRequest(BaseModel):
    tenant_id: int


class RegisterRequest(BaseModel):
    email: EmailStr
    name: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=8, max_length=72)
    tenant_name: str = Field(..., min_length=1, max_length=255)


class InvitationResponse(BaseModel):
    id: int
    tenant_id: int
    email: str
    role: str
    status: str
    expires_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class UsageResponse(BaseModel):
    plan: str
    users: int
    users_limit: int
    projects: int
    projects_limit: int
    # FR-T6 counters (AI / storage / portal)
    ai_calls: int = 0
    ai_calls_limit: int = 999999
    storage_bytes: int = 0
    storage_limit: int | None = None  # None = unlimited (bytes never use the count sentinel)
    portals: int = 0
    portals_limit: int = 999999
    # Per-capability metering (Rethink slice 2): LLM burn per llm_usage
    # feature label — {calls, prompt_tokens, completion_tokens} per label.
    ai_capabilities: dict[str, dict] = {}


class AdminCreateUserRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=72)
    role: str = Field("member", pattern=r"^(member|admin|owner)$")
