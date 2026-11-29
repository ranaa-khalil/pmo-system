"""Tenant context — resolves the active tenant from the user's JWT token."""
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.tenant import (
    MEMBER_ROLE_ADMIN,
    MEMBER_ROLE_OWNER,
    Tenant,
    TenantMembership,
)
from app.models.user import User

# Methods that read-only access still permits (suspended-tenant admins).
_SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


def resolve_tenant_for_user(
    db: Session, user: User, request: Request | None = None
) -> Tenant:
    """Resolve the user's active tenant from a user object (not the request).

    Same rules as get_current_tenant — active_tenant_id, first-membership
    fallback, status and membership checks — for routes that authenticate
    OUTSIDE the dependency graph (query-param token downloads via
    window.open carry no Authorization header, so the get_current_tenant
    dependency would 401 before the route body runs).

    Billing gate: a suspended/cancelled (non-active) tenant blocks MEMBER
    traffic with a 403; tenant admins/owners keep READ-ONLY access (view
    settings/billing, contact support) and super_admins keep full access
    (they perform the reactivation).
    """
    tenant_id = user.active_tenant_id
    if not tenant_id:
        # Auto-select first membership if no active tenant set
        membership = db.query(TenantMembership).filter(
            TenantMembership.user_id == user.id
        ).first()
        if membership:
            user.active_tenant_id = membership.tenant_id
            db.commit()
            tenant_id = membership.tenant_id
        else:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User is not a member of any tenant. Please contact your administrator.",
            )

    tenant = db.query(Tenant).filter(Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Active tenant not found.",
        )

    # Verify membership (single lookup, reused by the billing gate below)
    membership = db.query(TenantMembership).filter(
        TenantMembership.user_id == user.id,
        TenantMembership.tenant_id == tenant.id,
    ).first()

    if tenant.status != "active":
        role = membership.role if membership else None
        if user.system_role != "super_admin" and role not in (
            MEMBER_ROLE_OWNER,
            MEMBER_ROLE_ADMIN,
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Tenant '{tenant.name}' is {tenant.status} due to a billing "
                    "issue. Please update your billing information or contact support."
                ),
            )
        # Tenant admins keep read-only access on a non-active tenant; writes
        # are blocked (reactivation is performed by a super_admin).
        if (
            request is not None
            and request.method not in _SAFE_METHODS
            and user.system_role != "super_admin"
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Tenant '{tenant.name}' is {tenant.status} — read-only access. "
                    "Contact support to reactivate."
                ),
            )

    if not membership:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User does not have access to this tenant.",
        )

    return tenant


def get_current_tenant(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Tenant:
    """Resolve the user's active tenant. Raises 403 if user has no tenant."""
    return resolve_tenant_for_user(db, current_user, request=request)


def get_tenant_role(
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
    db: Session = Depends(get_db),
) -> str:
    """Return the user's role within the current tenant."""
    membership = db.query(TenantMembership).filter(
        TenantMembership.user_id == current_user.id,
        TenantMembership.tenant_id == current_tenant.id,
    ).first()
    return membership.role if membership else "member"


def require_tenant_role(*allowed_roles):
    """Dependency factory: require the user to have one of the specified tenant roles."""
    def checker(
        current_user: User = Depends(get_current_user),
        current_tenant: Tenant = Depends(get_current_tenant),
        db: Session = Depends(get_db),
    ) -> User:
        membership = db.query(TenantMembership).filter(
            TenantMembership.user_id == current_user.id,
            TenantMembership.tenant_id == current_tenant.id,
        ).first()
        if not membership or membership.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This action requires one of: {', '.join(allowed_roles)}",
            )
        return current_user
    return checker
