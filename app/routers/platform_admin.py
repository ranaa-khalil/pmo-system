"""Platform admin console: every user across tenants, and the platform admins.

Super admin only. Kept simple, like the tenant Users page: name, email,
password, and on/off. Tenant users keep the role their Company Admin gave
them; here the Super admin can only turn an account off or set its password.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.routers.users_admin import ROLE_LABEL, main_role
from app.services import platform as P
from app.services.auth import hash_password

router = APIRouter(prefix="/api/admin", tags=["platform-admin"])


def _require_super_admin(user: User) -> None:
    if user.system_role != "super_admin":
        raise HTTPException(403, "Super admin access required.")


def _platform_row(u: User, db: Session | None = None) -> dict:
    role = P.role_of(db, u) if db is not None else P.ROLE_SUPER
    return {"id": u.id, "name": u.name, "email": u.email, "is_active": bool(u.is_active), "role_label": role, "role": role}


@router.get("/users")
def list_users(kind: str = "tenant", db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    if kind == "platform":
        admins = db.query(User).filter(User.system_role == "super_admin").order_by(User.name).all()
        return [_platform_row(u, db) | {"is_you": u.id == current_user.id} for u in admins]
    if kind != "tenant":
        raise HTTPException(422, "kind must be tenant or platform")
    rows = (
        db.query(TenantMembership, User, Tenant)
        .join(User, User.id == TenantMembership.user_id)
        .join(Tenant, Tenant.id == TenantMembership.tenant_id)
        .filter(User.system_role != "super_admin")
        .order_by(Tenant.name, User.name)
        .all()
    )
    out = []
    for m, u, t in rows:
        role = main_role(u, m)
        out.append({
            "id": u.id, "name": u.name, "email": u.email, "is_active": bool(u.is_active),
            "tenant_id": t.id, "tenant_name": t.name, "tenant_status": t.status,
            "role": role, "role_label": ROLE_LABEL[role],
        })
    return out


class PlatformAdminIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    role: str = P.ROLE_SUPER


@router.post("/platform-admins", status_code=201)
def add_platform_admin(body: PlatformAdminIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    email = body.email.lower()
    if body.role not in P.PLATFORM_ROLES:
        raise HTTPException(422, "Unknown role.")
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(400, f"An account with email {email} already exists.")
    u = User(email=email, name=body.name.strip(), hashed_password=hash_password(body.password),
             system_role="super_admin", is_active=True, active_tenant_id=None)
    db.add(u)
    db.flush()
    P.kv_set(db, f"admin_role:{u.id}", body.role)
    P.audit(db, current_user, "Added platform admin", u.name, f"{email} · {body.role}")
    db.commit()
    return _platform_row(u, db)


class ActiveIn(BaseModel):
    is_active: bool


def _get_user(db: Session, user_id: int) -> User:
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(404, "User not found")
    return u


@router.put("/users/{user_id}/active")
def set_active(user_id: int, body: ActiveIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    u = _get_user(db, user_id)
    if not body.is_active:
        if u.id == current_user.id:
            raise HTTPException(400, "You can't turn off your own account.")
        if u.system_role == "super_admin":
            others = db.query(User).filter(User.system_role == "super_admin", User.is_active.is_(True), User.id != u.id).all()
            if not others:
                raise HTTPException(400, "Keep at least one active platform admin.")
            if P.role_of(db, u) == P.ROLE_SUPER and not any(P.role_of(db, o) == P.ROLE_SUPER for o in others):
                raise HTTPException(400, "Keep at least one active Super admin.")
        u.token_version = (u.token_version or 0) + 1  # signs them out everywhere
    u.is_active = body.is_active
    P.audit(db, current_user, "Turned account on" if body.is_active else "Turned account off", u.name, u.email)
    db.commit()
    return {"ok": True, "is_active": u.is_active}


class PasswordIn(BaseModel):
    password: str = Field(min_length=8, max_length=200)


@router.put("/users/{user_id}/password")
def set_password(user_id: int, body: PasswordIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    u = _get_user(db, user_id)
    u.hashed_password = hash_password(body.password)
    if u.id != current_user.id:
        u.token_version = (u.token_version or 0) + 1
    P.audit(db, current_user, "Set new password", u.name, u.email)
    db.commit()
    return {"ok": True}
