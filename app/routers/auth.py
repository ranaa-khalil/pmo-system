"""Auth API router — register, login, me, password reset."""
import secrets as _secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models.password_reset_token import PasswordResetToken
from app.models.tenant import TenantMembership
from app.models.user import User
from app.schemas.auth import (
    ForgotPasswordRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserLogin,
    ValidateTokenRequest,
)
from app.services.auth import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

# ---------------------------------------------------------------------------
# Login brute-force protection
# ---------------------------------------------------------------------------
# /api/auth/login is excluded from the global per-tenant rate limiter (auth
# happens before a tenant context exists), so login gets its own limiter:
# per-IP and per-account sliding windows with 429 + Retry-After.
import time as _time  # noqa: E402 (kept beside the login limiter it serves)
from collections import defaultdict as _defaultdict  # noqa: E402

from fastapi import Request as _Request  # noqa: E402

LOGIN_MAX_ATTEMPTS = 8          # attempts per window per IP
LOGIN_ACCOUNT_MAX = 5           # attempts per window per account
LOGIN_WINDOW_SECONDS = 300      # 5 minutes
LOGIN_LOCKOUT_SECONDS = 900     # 15 minutes after limit hit

_login_ip_attempts: dict[str, list[float]] = _defaultdict(list)
_login_account_attempts: dict[str, list[float]] = _defaultdict(list)


def _as_utc(value: datetime) -> datetime:
    """SQLite returns naive datetimes; stored values are always UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def _prune(bucket: dict[str, list[float]], key: str, now: float) -> list[float]:
    cutoff = now - LOGIN_WINDOW_SECONDS
    bucket[key] = [ts for ts in bucket[key] if ts > cutoff]
    return bucket[key]


def _check_login_limit(bucket: dict[str, list[float]], key: str, max_attempts: int) -> tuple[bool, int]:
    """Return (allowed, retry_after_seconds)."""
    now = _time.time()
    attempts = _prune(bucket, key, now)
    if len(attempts) >= max_attempts:
        oldest = min(attempts)
        # Escalate: once over the limit, lock out for the full lockout period
        retry_after = max(1, int(oldest + LOGIN_LOCKOUT_SECONDS - now))
        return False, retry_after
    attempts.append(now)
    return True, 0


def _trusted_proxy_list() -> list[str]:
    return [p.strip() for p in settings.trusted_proxies.split(",") if p.strip()]


def _is_trusted_proxy(addr: str, proxies: list[str]) -> bool:
    """True if addr matches a trusted-proxy allowlist entry (IP or CIDR)."""
    import ipaddress

    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return addr in proxies
    for entry in proxies:
        try:
            if ip in ipaddress.ip_network(entry, strict=False):
                return True
        except ValueError:
            if addr == entry:
                return True
    return False


def _client_ip(request: _Request | None) -> str:
    """Client IP for lockout keying.

    X-Forwarded-For is honored ONLY when the socket peer is a trusted proxy
    (settings.trusted_proxies), parsed right-to-left: the first non-trusted
    hop is the client. With the default empty allowlist XFF is ignored
    entirely — an attacker rotating XFF per attempt cannot bypass the
    lockout, which keys on request.client.host instead.
    """
    if request is None:
        return "unknown"
    peer = request.client.host if request.client else "unknown"
    proxies = _trusted_proxy_list()
    fwd = request.headers.get("x-forwarded-for")
    if not fwd or not proxies:
        return peer
    if not _is_trusted_proxy(peer, proxies):
        return peer
    for hop in reversed([h.strip() for h in fwd.split(",") if h.strip()]):
        if not _is_trusted_proxy(hop, proxies):
            return hop
    return peer


def cleanup_login_lockouts() -> None:
    """Prune expired entries from the login lockout buckets.

    Sliding-window dicts grow one key per IP/account forever; without a
    sweep they leak. Called from the startup cleanup loop in main.py.
    """
    now = _time.time()
    horizon = now - LOGIN_WINDOW_SECONDS - LOGIN_LOCKOUT_SECONDS
    for bucket in (_login_ip_attempts, _login_account_attempts):
        for key in list(bucket.keys()):
            kept = [ts for ts in bucket[key] if ts > horizon]
            if kept:
                bucket[key] = kept
            else:
                bucket.pop(key, None)


@router.post("/login", response_model=TokenResponse)
def login(
    credentials: UserLogin,
    db: Session = Depends(get_db),
    request: _Request = None,
):
    """Login and get a JWT access token."""
    ip = _client_ip(request)
    email_key = (credentials.email or "").strip().lower()
    allowed_ip, retry_ip = _check_login_limit(_login_ip_attempts, ip, LOGIN_MAX_ATTEMPTS)
    allowed_acct, retry_acct = _check_login_limit(_login_account_attempts, email_key, LOGIN_ACCOUNT_MAX)
    if not allowed_ip or not allowed_acct:
        retry_after = max(retry_ip, retry_acct)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many login attempts. Try again in {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)},
        )
    user = db.query(User).filter(User.email == credentials.email).first()
    if not user or not user.hashed_password:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not verify_password(credentials.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is deactivated. Ask your admin to turn it back on.",
        )
    # Only failed attempts count towards the lockout.
    _login_account_attempts.pop(email_key, None)
    if _login_ip_attempts[ip]:
        _login_ip_attempts[ip].pop()
    token = create_access_token(
        data={"sub": str(user.id)},
        token_version=user.token_version or 0,
    )
    return TokenResponse(access_token=token)


@router.post("/refresh", response_model=TokenResponse)
def refresh_token(current_user: User = Depends(get_current_user)):
    """Issue a fresh access token for the current user (sliding session).

    The old token remains valid until its own expiry — acceptable for a
    stateless setup; the token_version check covers revocation.
    Call this from the frontend before a long-lived token expires.
    """
    token = create_access_token(
        data={"sub": str(current_user.id)},
        token_version=current_user.token_version or 0,
    )
    return TokenResponse(access_token=token)


def _role_label(user: User, membership) -> str:
    """The one role name shown for the signed-in person."""
    if user.system_role == "super_admin" and not membership:
        return "Super admin"
    from app.routers.users_admin import ROLE_LABEL, main_role
    return ROLE_LABEL[main_role(user, membership)]


def _main_role_key(user: User, membership) -> str | None:
    """company_admin / account_manager / project_manager / team_member (None for platform admins)."""
    if user.system_role == "super_admin" and not membership:
        return None
    from app.routers.users_admin import main_role
    return main_role(user, membership)


@router.get("/me")
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get the current authenticated user."""
    from app.models.tenant import TenantMembership
    # Get the user's role in their active tenant
    tenant_role = None
    membership = None
    if current_user.active_tenant_id:
        membership = db.query(TenantMembership).filter(
            TenantMembership.user_id == current_user.id,
            TenantMembership.tenant_id == current_user.active_tenant_id,
        ).first()
        if membership:
            tenant_role = membership.role

    from app.services.custom_roles import custom_role_for, parse_areas
    custom = custom_role_for(db, current_user, current_user.active_tenant_id)
    return {
        "custom_role": {"id": custom.id, "name": custom.name, "areas": parse_areas(custom.areas)} if custom else None,
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.name,
        "name": current_user.name,
        "system_role": current_user.system_role,
        "tenant_role": tenant_role,
        "role_label": custom.name if custom else _role_label(current_user, membership),
        "main_role": _main_role_key(current_user, membership),
        "is_active": current_user.is_active,
        "job_title": current_user.job_title,
        "department": current_user.department,
        "avatar_colour": current_user.avatar_colour,
        "active_tenant_id": current_user.active_tenant_id,
        "created_at": current_user.created_at.isoformat() if current_user.created_at else None,
    }


@router.get("/me/stats")
def get_my_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Screen 14's at-a-glance stats: open tasks assigned to me, open items
    across my managed portfolio (items carry no per-user assignee in this
    schema — same interpretation as the Team page), and my gate (RACI) roles.
    All reads through the seam."""
    from datetime import date

    from app.models.backlog_item import BacklogItem
    from app.models.project import Project
    from app.models.role_assignment import RoleAssignment
    from app.models.user_task import UserTask
    from app.services.scope import tenant_scoped

    tid = current_user.active_tenant_id
    if not tid:
        return {"open_items": 0, "open_tasks": 0, "gate_roles": 0}
    today = date.today()
    open_tasks = (
        tenant_scoped(db, UserTask, tid)
        .filter(UserTask.assigned_to == current_user.id, UserTask.status != "Completed")
        .count()
    )
    project_ids = [
        p.id for p in tenant_scoped(db, Project, tid).filter(Project.project_manager_id == current_user.id).all()
    ]
    open_items = (
        tenant_scoped(db, BacklogItem, tid)
        .filter(BacklogItem.project_id.in_(project_ids), BacklogItem.current_phase.notin_(["Ready for UAT", "Post-Release"]))
        .count()
    ) if project_ids else 0
    gate_rows = (
        tenant_scoped(db, RoleAssignment, tid)
        .filter(RoleAssignment.user_id == current_user.id)
        .all()
    )
    projects_by_id = {
        p.id: p for p in tenant_scoped(db, Project, tid).filter(
            Project.id.in_([r.project_id for r in gate_rows]),
        ).all()
    } if gate_rows else []
    roles = [
        {
            "role": r.role.name if r.role else None,
            "project_id": r.project_id,
            "project_name": projects_by_id[r.project_id].name if r.project_id in projects_by_id else None,
        }
        for r in gate_rows
    ]
    return {
        "open_items": open_items,
        "open_tasks": open_tasks,
        "gate_roles": len(gate_rows),
        "roles": roles,
    }


@router.get("/me/tenants")
def get_my_tenants(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get all tenants the current user belongs to."""
    memberships = db.query(TenantMembership).filter(
        TenantMembership.user_id == current_user.id
    ).all()
    result = []
    for m in memberships:
        tenant = m.tenant
        result.append({
            "id": tenant.id,
            "name": tenant.name,
            "slug": tenant.slug,
            "plan": tenant.plan,
            "role": m.role,
            "is_active": current_user.active_tenant_id == tenant.id,
        })
    return result


@router.post("/forgot-password")
def forgot_password(req: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Request a password reset link via email.

    Always returns 200 (even if email doesn't exist) to prevent email enumeration.
    Sends an email with a reset link to the user if the account exists.
    """
    user = db.query(User).filter(User.email == req.email).first()
    if not user:
        return {"message": "If an account with that email exists, a reset link has been sent."}

    # Invalidate any previous unused tokens for this user
    db.query(PasswordResetToken).filter(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.used == False,
    ).update({"used": True})

    # Generate a secure token
    raw_token = _secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(hours=1)

    reset_token = PasswordResetToken(
        user_id=user.id,
        token=raw_token,
        expires_at=expires_at,
        used=False,
    )
    db.add(reset_token)
    db.commit()

    # Send the reset email
    from app.services.email import send_password_reset_email
    email_sent = send_password_reset_email(user.email, raw_token, user.name)

    if not email_sent:
        # Email delivery failed — still show "check your email" to the user
        # (don't leak the token in the API response).
        # Log the reset link to the server console for dev/testing.
        reset_url = f"{settings.app_url}/login?reset_token={raw_token}"
        print(f"[password-reset] Email send failed for {user.email}.")
        if not settings.is_production:
            # Never in production: a working reset link in the logs is an account takeover.
            print(f"[password-reset] Dev reset link: {reset_url}")

    return {"message": "A password reset link has been sent to your email."}


@router.post("/reset-password")
def reset_password(req: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Reset password using a valid token."""
    if len(req.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")

    reset_token = db.query(PasswordResetToken).filter(
        PasswordResetToken.token == req.token,
        PasswordResetToken.used == False,
    ).first()

    if not reset_token:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")

    if _as_utc(reset_token.expires_at) < datetime.now(UTC):
        reset_token.used = True
        db.commit()
        raise HTTPException(status_code=400, detail="Reset token has expired")

    user = db.query(User).filter(User.id == reset_token.user_id).first()
    if not user:
        raise HTTPException(status_code=400, detail="User not found")

    user.hashed_password = hash_password(req.new_password)
    user.token_version = (user.token_version or 0) + 1  # revoke all existing JWTs
    reset_token.used = True
    db.commit()

    return {"message": "Password has been reset successfully. You can now log in with your new password."}


@router.post("/validate-reset-token")
def validate_reset_token(req: ValidateTokenRequest, db: Session = Depends(get_db)):
    """Validate a reset token without resetting the password."""
    reset_token = db.query(PasswordResetToken).filter(
        PasswordResetToken.token == req.token,
        PasswordResetToken.used == False,
    ).first()

    if not reset_token:
        return {"valid": False, "message": "Invalid or expired reset token"}

    if _as_utc(reset_token.expires_at) < datetime.now(UTC):
        reset_token.used = True
        db.commit()
        return {"valid": False, "message": "Reset token has expired"}

    return {"valid": True}
