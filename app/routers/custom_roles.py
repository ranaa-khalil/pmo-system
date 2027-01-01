"""Custom roles: the Super admin defines them, a Company Admin gives them to users."""
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.custom_role import CustomRole
from app.models.tenant import TenantMembership
from app.models.user import User
from app.routers.users_admin import ROLE_LABEL
from app.services import platform as P
from app.services.custom_roles import AREAS, levels_from_body, parse_areas, parse_levels

router = APIRouter(prefix="/api", tags=["custom-roles"])


def _require_super_admin(user: User) -> None:
    if user.system_role != "super_admin":
        raise HTTPException(403, "Super admin access required.")


def serialize(db: Session, r: CustomRole) -> dict:
    return {
        "id": r.id, "name": r.name, "description": r.description or "",
        "base_role": r.base_role, "base_role_label": ROLE_LABEL.get(r.base_role, r.base_role),
        "areas": parse_areas(r.areas), "levels": parse_levels(r.areas), "is_active": bool(r.is_active),
        "user_count": db.query(TenantMembership).filter(TenantMembership.custom_role_id == r.id).count(),
    }


class CustomRoleIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str | None = Field(None, max_length=1000)
    base_role: str
    areas: dict[str, bool | str] = {}
    is_active: bool = True


def _validate(db: Session, body: CustomRoleIn, role_id: int | None = None) -> str:
    name = body.name.strip()
    if body.base_role not in ROLE_LABEL:
        raise HTTPException(422, f"Base role must be one of: {', '.join(ROLE_LABEL.values())}.")
    if name.lower() in {v.lower() for v in ROLE_LABEL.values()} | {"super admin"}:
        raise HTTPException(422, "Pick a name that isn't one of the main roles.")
    unknown = set(body.areas) - set(AREAS)
    if unknown:
        raise HTTPException(422, f"Unknown area: {', '.join(sorted(unknown))}.")
    bad = [a for a, v in body.areas.items() if isinstance(v, str) and v not in ("none", "view", "edit")]
    if bad:
        raise HTTPException(422, f"Level must be none, view or edit: {', '.join(sorted(bad))}.")
    clash = db.query(CustomRole).filter(CustomRole.name.ilike(name))
    if role_id:
        clash = clash.filter(CustomRole.id != role_id)
    if clash.first():
        raise HTTPException(400, f"A role called {name} already exists.")
    return name


@router.get("/admin/custom-roles")
def list_custom_roles(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    return {
        "areas": [{"id": k, "label": v[0], "description": v[1]} for k, v in AREAS.items()],
        "levels": ["none", "view", "edit"],
        "base_roles": [{"id": k, "label": v} for k, v in ROLE_LABEL.items()],
        "roles": [serialize(db, r) for r in db.query(CustomRole).order_by(CustomRole.name).all()],
    }


@router.post("/admin/custom-roles", status_code=201)
def create_custom_role(body: CustomRoleIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    name = _validate(db, body)
    r = CustomRole(name=name, description=(body.description or "").strip() or None, base_role=body.base_role,
                   areas=json.dumps(levels_from_body(body.areas)), is_active=body.is_active)
    db.add(r)
    P.audit(db, current_user, "Created role", name, f"based on {ROLE_LABEL[body.base_role]}")
    db.commit()
    return serialize(db, r)


@router.put("/admin/custom-roles/{role_id}")
def update_custom_role(role_id: int, body: CustomRoleIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    r = db.query(CustomRole).filter(CustomRole.id == role_id).first()
    if not r:
        raise HTTPException(404, "Role not found")
    name = _validate(db, body, role_id)
    users = db.query(TenantMembership).filter(TenantMembership.custom_role_id == r.id).count()
    if users and body.base_role != r.base_role:
        raise HTTPException(400, "People already have this role, so its base role can't change. Make a new role instead.")
    r.name, r.description, r.base_role = name, (body.description or "").strip() or None, body.base_role
    r.areas = json.dumps(levels_from_body(body.areas))
    r.is_active = body.is_active
    P.audit(db, current_user, "Edited role", name, "on" if body.is_active else "off")
    db.commit()
    return serialize(db, r)


@router.delete("/admin/custom-roles/{role_id}")
def delete_custom_role(role_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_super_admin(current_user)
    r = db.query(CustomRole).filter(CustomRole.id == role_id).first()
    if not r:
        raise HTTPException(404, "Role not found")
    if db.query(TenantMembership).filter(TenantMembership.custom_role_id == r.id).count():
        raise HTTPException(400, "People still have this role. Turn it off instead, or give them another role first.")
    P.audit(db, current_user, "Deleted role", r.name, "")
    db.delete(r)
    db.commit()
    return {"ok": True}
