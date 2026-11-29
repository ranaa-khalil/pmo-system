"""Shared dependencies — current user extraction, permission checking."""
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services.auth import decode_access_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Extract and validate the current user from a JWT token."""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    payload = decode_access_token(token)
    if payload is None:
        raise credentials_exception
    # A portal-scoped token must never authenticate as a user.
    if payload.get("scope") == "portal":
        raise credentials_exception

    user_id = payload.get("sub")
    if user_id is None:
        raise credentials_exception

    user = db.query(User).filter(User.id == int(user_id)).first()
    if user is None or not user.is_active:
        raise credentials_exception
    # Token version check: a bumped user.token_version (password reset,
    # logout-everywhere) revokes every previously issued JWT. A MISSING `tv`
    # claim is invalid — create_access_token always stamps it, so a tv-less
    # token was not minted here (forgeable by anyone who has seen the source).
    if payload.get("tv") is None or payload["tv"] != (user.token_version or 0):
        raise credentials_exception
    return user


def require_permission(permission: str):
    """Dependency factory: require the current user to have a specific permission."""
    def checker(current_user: User = Depends(get_current_user)) -> User:
        # For now, all authenticated users have all permissions.
        # Phase 2b will add real permission checking via RolePermission.
        return current_user
    return checker
