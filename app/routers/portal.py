"""Client portal API (P4) — read-only progress surface for client logins.

Two halves:
1. Portal side (unauthenticated login → scoped portal token):
   POST /api/portal/login            — contact_email + passcode → portal JWT
   GET  /api/portal/overview         — client's projects, progress, releases, milestones
2. Management side (PM/super admin, normal user JWT):
   POST /api/clients/{id}/portal     — enable portal + set/regenerate passcode
   DELETE /api/clients/{id}/portal   — disable portal

Security: portal tokens carry scope="portal" and are REJECTED by the user
API dependency (get_current_user). User tokens lack the scope and are
rejected by get_portal_client. Mutual exclusion by construction.
Passcodes are bcrypt-hashed (never stored or returned in plaintext).
"""
import json
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.decision_record import DecisionRecord
from app.models.milestone import Milestone
from app.models.portal_code import PortalCode
from app.models.project import Project
from app.models.release import Release
from app.models.roadmap import Roadmap
from app.models.tenant import Tenant
from app.models.user import User
from app.permissions import is_super_admin, is_tenant_admin_or_owner
from app.services.auth import (
    create_portal_token,
    decode_portal_token,
    hash_password,
    verify_password,
)
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

router = APIRouter(prefix="/api/portal", tags=["portal"])
mgmt_router = APIRouter(prefix="/api/clients", tags=["portal"])

bearer_scheme = HTTPBearer(auto_error=False)

# Phases that count as "done" for progress (same definition as dashboard.py)
DONE_PHASES = ["Pre-Release", "Release", "Post-Release", "Retrospective"]


def get_portal_client(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Client:
    """Validate a portal token and return the client it belongs to."""
    cred_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid portal session",
    )
    if credentials is None:
        raise cred_exc
    payload = decode_portal_token(credentials.credentials)
    if payload is None:
        raise cred_exc
    sub = payload.get("sub") or ""
    if not sub.startswith("client:"):
        raise cred_exc
    try:
        client_id = int(sub.split(":", 1)[1])
    except ValueError:
        raise cred_exc
    client = db.query(Client).filter(Client.id == client_id).first()
    # Portal must still be enabled (one-time-code sign-in — no passcode to lose)
    if not client or not client.portal_enabled:
        raise cred_exc
    return client


class PortalLoginRequest(BaseModel):
    email: EmailStr
    code: str | None = None       # one-time 6-digit code (the sign-in path)
    passcode: str | None = None   # legacy shared passcode (fallback)


class PortalSetupRequest(BaseModel):
    passcode: str | None = None  # None → auto-generate


class PortalShareRequest(BaseModel):
    share: dict


# ── Portal side ──────────────────────────────────────────────────────────────


def _client_share(client: Client) -> dict:
    """The client's portal share settings; NULL row = everything visible."""
    try:
        share = json.loads(client.portal_share) if client.portal_share else None
    except (ValueError, TypeError):
        share = None
    base = {"progress": True, "signoff": True, "validation": True,
            "reports": True, "decisions": True, "requests": True}
    if isinstance(share, dict):
        base.update({k: bool(v) for k, v in share.items() if k in base})
    return base


@router.post("/request-code")
def request_code(req: dict, db: Session = Depends(get_db)):
    """Email a one-time 6-digit sign-in code to a client contact.

    Returns the code ONCE (the demo inbox) — only the bcrypt hash is stored.
    Codes work once and expire in 10 minutes.
    """
    email = (req.get("contact_email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Contact email is required")
    client = db.query(Client).filter(Client.contact_email == email).first()
    # Uniform 404 — no enumeration of which clients have portals
    if not client or not client.portal_enabled:
        raise HTTPException(status_code=404, detail="No active portal for this email")
    code = f"{secrets.randbelow(1000000):06d}"
    db.add(PortalCode(
        client_id=client.id,
        contact_email=email,
        code_hash=hash_password(code),
        expires_at=datetime.now(UTC) + timedelta(minutes=10),
    ))
    db.commit()
    return {"sent_to": email, "code": code, "expires_in_minutes": 10}


@router.post("/login")
def portal_login(req: PortalLoginRequest, db: Session = Depends(get_db)):
    """Client contact logs in with email + one-time code → scoped portal token.

    The legacy shared passcode is still accepted as a fallback.
    """
    client = db.query(Client).filter(Client.contact_email == req.email).first()
    ok = False
    if client and client.portal_enabled:
        now = datetime.now(UTC)
        if req.code:
            # One-time code: unused, unexpired, matching this client
            rows = (
                db.query(PortalCode)
                .filter(PortalCode.client_id == client.id, PortalCode.used_at.is_(None))
                .order_by(PortalCode.created_at.desc())
                .limit(10)
                .all()
            )
            for row in rows:
                if row.expires_at.replace(tzinfo=UTC) < now:
                    continue
                if verify_password(req.code, row.code_hash):
                    row.used_at = now
                    ok = True
                    break
        elif req.passcode and client.portal_passcode_hash:
            ok = verify_password(req.passcode, client.portal_passcode_hash)
    if not ok:
        # Uniform 401 — no enumeration of which clients have portals
        raise HTTPException(status_code=401, detail="Invalid email or code")
    client.portal_last_signed_in_at = datetime.now(UTC)
    db.commit()
    token = create_portal_token(client.id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "client": {"id": client.id, "name": client.name},
    }


@router.get("/overview")
def portal_overview(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Read-only progress surface for the logged-in client.

    Shows ONLY this client's projects: status, backlog progress,
    releases (version/status/target date/notes), and roadmap milestones.
    No financials, no internal team data, no other clients.
    """
    projects = db.query(Project).filter(Project.client_id == client.id).all()

    project_data = []
    all_releases = []
    all_milestones = []
    for p in projects:
        items = db.query(BacklogItem).filter(BacklogItem.project_id == p.id).all()
        done = len([i for i in items if i.current_phase in DONE_PHASES])
        total = len(items)
        progress_pct = round((done / total * 100) if total else 0)

        releases = (
            db.query(Release)
            .filter(Release.project_id == p.id)
            .order_by(Release.created_at.desc())
            .all()
        )
        for r in releases:
            all_releases.append({
                "id": r.id,
                "project_id": p.id,
                "project_name": p.name,
                "version": r.version,
                "name": r.name,
                "status": r.status,
                "target_date": r.target_date,
                "release_date": r.release_date,
            })

        roadmap_ids = [
            row[0]
            for row in db.query(Roadmap.id).filter(Roadmap.project_id == p.id).all()
        ]
        if roadmap_ids:
            for ms in db.query(Milestone).filter(Milestone.roadmap_id.in_(roadmap_ids)).all():
                all_milestones.append({
                    "id": ms.id,
                    "project_id": p.id,
                    "project_name": p.name,
                    "title": ms.title,
                    "target_date": str(ms.target_date) if ms.target_date else None,
                    "status": ms.status,
                })

        project_data.append({
            "id": p.id,
            "name": p.name,
            "status": p.status,
            "description": p.description,
            "backlog_total": total,
            "backlog_done": done,
            "progress_pct": progress_pct,
            "releases_count": len(releases),
        })

    all_milestones.sort(key=lambda m: m.get("target_date") or "9999")

    return {
        "client": {"id": client.id, "name": client.name},
        "share": _client_share(client),
        "projects": project_data,
        "releases": all_releases,
        "milestones": all_milestones,
    }


# ── Management side (PM / tenant admin / super admin) ────────────────────────


def _require_portal_manager(current_user: User, db: Session, client: Client) -> None:
    if is_super_admin(current_user):
        return
    if is_tenant_admin_or_owner(current_user, db):
        return
    if current_user.system_role == "account_manager" and client.account_manager_id == current_user.id:
        return
    raise HTTPException(status_code=403, detail="You don't have permission to manage this client's portal")


@mgmt_router.post("/{client_id}/portal")
def setup_portal(
    client_id: int,
    req: PortalSetupRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Enable the portal for a client and set (or regenerate) the passcode.

    Returns the plaintext passcode ONCE — only the bcrypt hash is stored.
    """
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if not client.contact_email:
        raise HTTPException(status_code=400, detail="Client needs a contact email before enabling the portal")
    _require_portal_manager(current_user, db, client)
    # FR-T6 portal quota: enabling a NEW portal consumes portal capacity —
    # regenerating the passcode on an already-enabled portal does not.
    if not client.portal_enabled:
        from app.services.usage_service import METRIC_PORTALS, check_quota
        check_quota(db, current_tenant, METRIC_PORTALS)

    passcode = req.passcode if req.passcode else secrets.token_urlsafe(9)
    if len(passcode) < 8:
        raise HTTPException(status_code=422, detail="Passcode must be at least 8 characters")
    client.portal_passcode_hash = hash_password(passcode)
    client.portal_enabled = True
    db.commit()
    db.refresh(client)
    client.portal_invite_sent_at = datetime.now(UTC)
    db.commit()
    return {
        "client_id": client.id,
        "portal_enabled": True,
        "passcode": passcode,  # shown once — never stored in plaintext
        "share": _client_share(client),
    }


@mgmt_router.delete("/{client_id}/portal", status_code=200)
def disable_portal(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Disable the portal for a client (revokes portal access immediately)."""
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    _require_portal_manager(current_user, db, client)
    client.portal_enabled = False
    client.portal_passcode_hash = None
    db.commit()
    return {"client_id": client.id, "portal_enabled": False}


@mgmt_router.get("/{client_id}/portal")
def portal_status(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Check whether a client's portal is enabled (never returns the passcode)."""
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    return {
        "client_id": client.id,
        "portal_enabled": bool(client.portal_enabled),
        "share": _client_share(client),
        "invite_sent_at": str(client.portal_invite_sent_at) if client.portal_invite_sent_at else None,
        "last_signed_in_at": str(client.portal_last_signed_in_at) if client.portal_last_signed_in_at else None,
    }


@mgmt_router.put("/{client_id}/portal/share")
def update_portal_share(
    client_id: int,
    req: PortalShareRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Choose what the client sees on the portal (six toggles)."""
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    _require_portal_manager(current_user, db, client)
    share = _client_share(client)
    for key, value in (req.share or {}).items():
        if key in share:
            share[key] = bool(value)
    client.portal_share = json.dumps(share)
    db.commit()
    return {"client_id": client.id, "share": share}


@mgmt_router.post("/{client_id}/portal/resend-invite")
def resend_invite(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Re-send the portal invite (stamps invite_sent_at)."""
    client = tenant_scoped(db, Client, current_tenant.id).filter(Client.id == client_id).first()
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    _require_portal_manager(current_user, db, client)
    if not client.portal_enabled:
        raise HTTPException(status_code=400, detail="Enable the portal first")
    client.portal_invite_sent_at = datetime.now(UTC)
    db.commit()
    return {"client_id": client.id, "invite_sent_at": str(client.portal_invite_sent_at)}


# ── Portal sign-off / validation / requests / decisions / reports (handoff 36–40) ──


def _share_allows(client: Client, key: str) -> bool:
    try:
        share = json.loads(client.portal_share) if client.portal_share else None
    except (ValueError, TypeError):
        share = None
    if isinstance(share, dict) and key in share:
        return bool(share[key])
    return True


def _client_projects(db: Session, client: Client) -> list:
    return db.query(Project).filter(Project.client_id == client.id).all()


def _item_code(project_name: str, item_id: int) -> str:
    """Handoff 18 item code: project key + id (e.g. PNU-12) — same format as the app."""
    words = (project_name or "").split()
    if words and len(words[0]) >= 2 and words[0].isupper():
        key = words[0][:5]
    else:
        key = "".join(w[0] for w in words if w).upper()[:3] or "ITEM"
    return f"{key}-{item_id}"


@router.get("/signoff")
def portal_signoff_items(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Releases waiting for the client's UAT sign-off, with their items (share-gated)."""
    if not _share_allows(client, "signoff"):
        return {"items": []}
    projects = _client_projects(db, client)
    items_out = []
    for p in projects:
        releases = db.query(Release).filter(Release.project_id == p.id, Release.status == "UAT").all()
        for r in releases:
            rows = db.query(BacklogItem).filter(BacklogItem.project_id == p.id).all()
            for i in rows:
                if i.current_phase == "UAT":
                    items_out.append({
                        "project_id": p.id,
                        "project_name": p.name,
                        "release_id": r.id,
                        "release_version": r.version,
                        "release_name": r.name,
                        "item_code": _item_code(p.name, i.id),
                        "title": i.title,
                    })
    return {"items": items_out}


@router.post("/signoff")
def portal_signoff(
    req: dict,
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The client's UAT sign-off: approve a release or send it back with a comment.

    Approve → the release moves to Pre-Release. Request changes → it moves
    back to In Progress with the comment logged on the release.
    """
    if not _share_allows(client, "signoff"):
        raise HTTPException(status_code=403, detail="Sign-off is not shared with you")
    release_id = req.get("release_id")
    action = req.get("action")
    comment = (req.get("comment") or "").strip() or None
    if action not in ("approve", "changes"):
        raise HTTPException(status_code=400, detail="action must be approve or changes")
    if action == "changes" and not comment:
        raise HTTPException(status_code=400, detail="A comment is required to request changes")
    projects = _client_projects(db, client)
    release = (
        db.query(Release)
        .filter(Release.id == release_id, Release.project_id.in_([p.id for p in projects]))
        .first()
    )
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    if release.status != "UAT":
        raise HTTPException(status_code=400, detail="This release is not waiting for sign-off")
    release.status = "Pre-Release" if action == "approve" else "In Progress"
    if action == "changes":
        release.description = comment
    db.commit()
    return {
        "release_id": release.id,
        "status": release.status,
        "message": "Sign-off recorded",
    }


@router.get("/validate")
def portal_validate_items(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The requirements awaiting the client's validation (share-gated)."""
    if not _share_allows(client, "validation"):
        return {"items": []}
    projects = _client_projects(db, client)
    items_out = []
    for p in projects:
        rows = (
            db.query(BacklogItem)
            .filter(BacklogItem.project_id == p.id)
            .order_by(BacklogItem.id)
            .all()
        )
        for i in rows:
            if not i.description:
                continue
            items_out.append({
                "project_id": p.id,
                "project_name": p.name,
                "item_code": _item_code(p.name, i.id),
                "id": i.id,
                "title": i.title,
                "requirement_text": i.description,
                "requirement_criteria": i.acceptance_criteria,
                "requirement_validated": bool(i.req_validated_at),
            })
    return {"items": items_out}


@router.post("/validate")
def portal_validate(
    req: dict,
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Validate or undo validation of one requirement."""
    if not _share_allows(client, "validation"):
        raise HTTPException(status_code=403, detail="Validation is not shared with you")
    item_id = req.get("item_id")
    validated = bool(req.get("validated"))
    projects = _client_projects(db, client)
    item = (
        db.query(BacklogItem)
        .filter(BacklogItem.id == item_id, BacklogItem.project_id.in_([p.id for p in projects]))
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    from datetime import datetime
    item.req_validated_at = datetime.now(UTC).isoformat() if validated else None
    db.commit()
    return {"item_id": item.id, "requirement_validated": bool(item.req_validated_at)}


@router.get("/decisions")
def portal_decisions(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Current decisions for the client's projects, read-only (share-gated)."""
    if not _share_allows(client, "decisions"):
        return {"items": []}
    projects = _client_projects(db, client)
    rows = (
        db.query(DecisionRecord)
        .filter(DecisionRecord.project_id.in_([p.id for p in projects]))
        .order_by(DecisionRecord.made_at.desc())
        .all()
    )
    name_of = {p.id: p.name for p in projects}
    return {"items": [{
        "id": d.id,
        "project_name": name_of.get(d.project_id),
        "title": d.title,
        "decision": d.decision,
        "source": d.source,
        "made_at": d.made_at,
    } for d in rows]}


@router.get("/reports")
def portal_reports(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Client-audience status reports (share-gated)."""
    if not _share_allows(client, "reports"):
        return {"items": []}
    from app.models.artifact_chain import ArtifactChain

    projects = _client_projects(db, client)
    rows = (
        db.query(ArtifactChain)
        .filter(
            ArtifactChain.entity_type == "report",
            ArtifactChain.entity_id.in_([p.id for p in projects]),
            ArtifactChain.action == "sent",
        )
        .order_by(ArtifactChain.created_at.desc())
        .limit(50)
        .all()
    )
    name_of = {p.id: p.name for p in projects}
    items_out = []
    for a in rows:
        payload = a.payload if isinstance(a.payload, dict) else {}
        report = payload.get("report") or {}
        draft = payload.get("draft") or {}
        audience = draft.get("audience") or "client"
        if audience != "client":
            continue
        project_name = (report.get("project") or {}).get("name") or name_of.get(a.project_id)
        items_out.append({
            "id": a.id,
            "project_name": project_name,
            "generated_at": report.get("generated_at") or (str(a.created_at) if a.created_at else None),
            "generated_by": report.get("generated_by"),
        })
    return {"items": items_out}


@router.get("/requests")
def portal_requests(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The client's raised requests (source='Client request'), share-gated."""
    if not _share_allows(client, "requests"):
        return {"items": []}
    projects = _client_projects(db, client)
    items_out = []
    for p in projects:
        rows = (
            db.query(BacklogItem)
            .filter(BacklogItem.project_id == p.id, BacklogItem.source == "Client request")
            .order_by(BacklogItem.id.desc())
            .all()
        )
        for i in rows:
            items_out.append({
                "project_id": p.id,
                "project_name": p.name,
                "item_code": _item_code(p.name, i.id),
                "title": i.title,
                "current_phase": i.current_phase,
                "status": i.status,
            })
    return {"items": items_out}


@router.post("/requests")
def portal_request(
    req: dict,
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The client raises a request — it lands in the project backlog as a client request."""
    if not _share_allows(client, "requests"):
        raise HTTPException(status_code=403, detail="Requests are not shared with you")
    project_id = req.get("project_id")
    title = (req.get("title") or "").strip()
    details = (req.get("details") or "").strip() or None
    if not title:
        raise HTTPException(status_code=400, detail="Describe what you need")
    projects = _client_projects(db, client)
    project = next((p for p in projects if p.id == project_id), None)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    item = BacklogItem(
        tenant_id=project.tenant_id,
        project_id=project.id,
        title=title,
        description=details,
        source="Client request",
        current_phase="Planning",
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {
        "id": item.id,
        "item_code": _item_code(project.name, item.id),
        "message": "Request added to the project backlog",
    }
