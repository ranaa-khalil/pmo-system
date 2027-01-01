"""API for the design-built frontend (web/): sign-in and saved data.

  POST /api/v2/login       email + password → token and where to go (admin / workspace / portal)
  GET  /api/v2/me          who the token belongs to
  GET  /api/v2/workspace   the company's saved data (?since=N → {"changed": false} when unchanged)
  PUT  /api/v2/workspace   apply a change set, returns the merged data
  GET  /api/v2/platform    the platform console's saved data (platform admins)
  PUT  /api/v2/platform    apply a change set (platform admins)

Platform admins may also read and change a company's workspace (?tenant=<console id>),
which the console uses for the live tenant's people and for support access.
"""
from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services import app_docs as D
from app.services.auth import create_access_token, verify_password

router = APIRouter(prefix="/api/v2", tags=["app"])


class LoginIn(BaseModel):
    email: str
    password: str


class OpsIn(BaseModel):
    ops: dict = {}
    tenant: str | None = None
    extra: dict = {}


def _is_platform_admin(db: Session, user: User) -> bool:
    if user.system_role != "super_admin":
        return False
    return db.query(TenantMembership).filter(TenantMembership.user_id == user.id).first() is None


def _membership(db: Session, user: User) -> TenantMembership | None:
    q = db.query(TenantMembership).filter(TenantMembership.user_id == user.id)
    if user.active_tenant_id:
        m = q.filter(TenantMembership.tenant_id == user.active_tenant_id).first()
        if m:
            return m
    return q.first()


def _with_roles(db: Session, tenant: Tenant, data: dict) -> dict:
    """The custom roles this workspace's plan includes, from the platform (the console owns them)."""
    pdoc = D.get_doc(db, D.PLATFORM, None)
    if pdoc is None:
        return data
    pdata = D.read(pdoc)
    roles = pdata.get("workspaceRoles")
    if roles is None:
        return data
    pid = D.platform_id(db, tenant)
    plan = next((t.get("planId") for t in pdata.get("tenants", []) if t.get("id") == pid or t.get("dbId") == tenant.id), None)
    return {**data, "customRoles": [r for r in roles if not r.get("planIds") or (plan and plan in r.get("planIds"))]}


def _find_person(data: dict, email: str) -> dict | None:
    e = (email or "").strip().lower()
    return next((u for u in data.get("users", []) if (u.get("email") or "").strip().lower() == e), None)


@router.post("/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    from app.routers import auth as A

    ip = A._client_ip(request)
    key = (body.email or "").strip().lower()
    ok_ip, r1 = A._check_login_limit(A._login_ip_attempts, ip, A.LOGIN_MAX_ATTEMPTS)
    ok_acct, r2 = A._check_login_limit(A._login_account_attempts, key, A.LOGIN_ACCOUNT_MAX)
    if not ok_ip or not ok_acct:
        raise HTTPException(429, f"Too many sign-in attempts. Try again in {max(r1, r2)} seconds.")
    user = db.query(User).filter(User.email == key).first()
    if user is None or not user.hashed_password:
        raise HTTPException(401, "We couldn't find an account with that email. Check the spelling.")
    if not verify_password(body.password, user.hashed_password):
        raise HTTPException(401, "That password doesn't match. Try again, or use “Forgot password?” to get a reset link.")
    if not user.is_active:
        raise HTTPException(403, "This account is deactivated. Ask a Company Admin.")
    # Only failed attempts count towards the lockout.
    A._login_account_attempts.pop(key, None)
    if A._login_ip_attempts.get(ip):
        A._login_ip_attempts[ip].pop()
    token = create_access_token(data={"sub": str(user.id)}, token_version=user.token_version or 0)

    if _is_platform_admin(db, user):
        doc = D.ensure_platform(db)
        data = D.read(doc)
        admin = next((a for a in data.get("admins", []) if (a.get("email") or "").lower() == key), None)
        if admin is None:
            admin = {"id": f"a-{user.id}", "name": user.name, "email": user.email, "password": "", "role": "Super admin", "status": "Active", "lastActiveAt": None}
            data.setdefault("admins", []).append(admin)
            D.write(db, doc, data)
            db.commit()
        if admin.get("status") == "Deactivated":
            raise HTTPException(403, "This admin account is deactivated.")
        return {"access_token": token, "kind": "admin", "adminId": admin["id"]}

    m = _membership(db, user)
    if m is None:
        raise HTTPException(403, "This account isn't part of a workspace yet. Ask a Company Admin.")
    tenant = db.query(Tenant).filter(Tenant.id == m.tenant_id).first()
    if tenant and (tenant.status or "").lower() in ("suspended", "cancelled"):
        raise HTTPException(403, "This workspace is suspended. Contact your Company Admin.")
    doc = D.ensure_workspace(db, tenant)
    data = D.read(doc)
    person = _find_person(data, key)
    if person is None:
        role = "Company Admin" if m.role in ("owner", "admin") else "Team Member"
        person = {"id": f"u-{user.id}", "name": user.name, "email": user.email, "password": "", "tone": "purple", "role": role,
                  "title": user.job_title or "", "department": user.department or "", "active": True}
        data.setdefault("users", []).append(person)
        D.write(db, doc, data)
        db.commit()
    if not person.get("active", True):
        raise HTTPException(403, "This account is deactivated. Ask a Company Admin.")
    if person.get("locked"):
        raise HTTPException(403, "This account is locked. Contact support or a Company Admin.")
    return {"access_token": token, "kind": "portal" if person.get("role") == "Client" else "workspace", "userId": person["id"]}


def _workspace_target(db: Session, user: User, tenant: str | None) -> tuple[Tenant, dict | None]:
    """The tenant whose workspace this caller may use, and the caller's person entry (None for admins)."""
    if _is_platform_admin(db, user):
        pdata = D.read(D.ensure_platform(db))
        t = D.tenant_for(db, tenant or D.LIVE_TENANT, pdata)
        if t is None:
            raise HTTPException(404, "Workspace not found")
        return t, None
    m = _membership(db, user)
    if m is None:
        raise HTTPException(403, "Not part of a workspace")
    t = db.query(Tenant).filter(Tenant.id == m.tenant_id).first()
    return t, {"email": user.email}


@router.get("/me")
def me(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if _is_platform_admin(db, user):
        data = D.read(D.ensure_platform(db))
        admin = next((a for a in data.get("admins", []) if (a.get("email") or "").lower() == user.email.lower()), None)
        return {"kind": "admin", "adminId": admin["id"] if admin else None}
    t, _ = _workspace_target(db, user, None)
    person = _find_person(D.read(D.ensure_workspace(db, t)), user.email)
    return {"kind": "portal" if person and person.get("role") == "Client" else "workspace", "userId": person["id"] if person else None}


@router.get("/workspace")
def get_workspace(tenant: str | None = None, since: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    t, who = _workspace_target(db, user, tenant)
    doc = D.ensure_workspace(db, t)
    if since is not None and since == doc.version:
        return {"changed": False, "version": doc.version}
    data = _with_roles(db, t, D.read(doc))
    person = _find_person(data, who["email"]) if who else None
    if who and (person is None or not person.get("active", True) or person.get("locked")):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session ended")
    return {"changed": True, "version": doc.version, "data": D.public(data), "me": person["id"] if person else None}


@router.put("/workspace")
def put_workspace(body: OpsIn, background: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import app_events, app_perms

    t, who = _workspace_target(db, user, body.tenant)
    doc = D.ensure_workspace(db, t)
    before = _with_roles(db, t, D.read(doc))
    (body.ops or {}).get("set", {}).pop("customRoles", None)  # the platform owns these
    actor = _find_person(before, who["email"]) if who else None
    if who and (actor is None or not actor.get("active", True) or actor.get("locked")):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session ended")
    reason = app_perms.check(before, body.ops or {}, actor)
    if reason:
        import logging
        logging.getLogger(__name__).warning("workspace change refused for %s: %s (keys %s)", user.email, reason,
                                            sorted({k for part in ("set", "upsert", "remove", "order") for k in (body.ops or {}).get(part, {})}))
        raise HTTPException(403, reason)
    data = D.apply_ops(before, body.ops or {})
    changed_people = [u for u in (body.ops or {}).get("upsert", {}).get("users", []) if isinstance(u, dict)]
    if changed_people:
        ids = {u.get("id") for u in changed_people}
        D.sync_workspace_people(db, t, [u for u in data.get("users", []) if u.get("id") in ids])
    D.write(db, doc, data)
    db.commit()
    try:
        messages = app_events.events(before, data, (actor or {}).get("name") or user.name)
    except Exception:  # pragma: no cover — an email rule must never lose a save
        messages = []
    background.add_task(app_events.deliver, messages, t.id)
    person = _find_person(data, who["email"]) if who else None
    return {"version": doc.version, "data": D.public(_with_roles(db, t, data)), "me": person["id"] if person else None}


def _require_admin(db: Session, user: User) -> None:
    if not _is_platform_admin(db, user):
        raise HTTPException(403, "Platform admins only")


@router.get("/platform")
def get_platform(since: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(db, user)
    doc = D.ensure_platform(db)
    if since is not None and since == doc.version:
        return {"changed": False, "version": doc.version}
    return {"changed": True, "version": doc.version, "data": D.public(D.read(doc))}


@router.put("/platform")
def put_platform(body: OpsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_admin(db, user)
    doc = D.ensure_platform(db)
    ops = body.ops or {}
    data = D.apply_ops(D.read(doc), ops)
    changed_admins = {a.get("id") for a in ops.get("upsert", {}).get("admins", []) if isinstance(a, dict)}
    if changed_admins:
        D.sync_platform_admins(db, [a for a in data.get("admins", []) if a.get("id") in changed_admins])
    passwords = {(k or "").strip().lower(): v for k, v in (body.extra.get("passwords") or {}).items() if v}
    if ops.get("upsert", {}).get("tenants") or ops.get("upsert", {}).get("users") or passwords:
        D.sync_platform_tenants(db, data, passwords)
    D.write(db, doc, data)
    db.commit()
    return {"version": doc.version, "data": D.public(data)}


class PasswordIn(BaseModel):
    current: str
    new: str


@router.post("/password")
def change_password(body: PasswordIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Change your own password (Profile)."""
    from app.services.auth import hash_password

    if not verify_password(body.current, user.hashed_password or ""):
        raise HTTPException(400, "Current password is wrong")
    if len(body.new) < 8:
        raise HTTPException(400, "Use at least 8 characters.")
    user.hashed_password = hash_password(body.new)
    db.commit()
    return {"ok": True}
