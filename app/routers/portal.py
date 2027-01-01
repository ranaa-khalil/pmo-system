"""Client portal API (P4) — read-only progress surface for client logins.

Two halves:
1. Portal side (unauthenticated login → scoped portal token):
   POST /api/portal/login            — client account email + password → portal JWT
                                       (legacy: contact_email + shared passcode, read-only)
   GET  /api/portal/overview         — client's projects, progress, releases, milestones
   GET  /api/portal/approvals        — releases in UAT with notes, scope, QA and UAT link
   POST /api/portal/releases/{id}/decision — approve or ask for changes
   GET/POST /api/portal/requests     — raise requests and follow them
   GET/POST /api/portal/requests/{id}[/messages] — request details and conversation
   GET/POST /api/portal/demos        — ask for a demo; answer a proposed time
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
    # Account sessions are revoked when the account is deactivated or its
    # password changes. Code sessions do not depend on the legacy passcode.
    if not client or not client.portal_enabled:
        raise cred_exc
    cu_id = payload.get("cu")
    if cu_id:
        from app.models.portal import ClientUser
        cu = db.query(ClientUser).filter(ClientUser.id == cu_id, ClientUser.client_id == client.id).first()
        if not cu or not cu.is_active or (cu.token_version or 0) != payload.get("cuv", 0):
            raise cred_exc
    elif payload.get("am") != "code" and not client.portal_passcode_hash:
        raise cred_exc
    return client


def get_portal_account(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    """The signed-in client account. Actions in the portal need one (not the legacy passcode)."""
    client = get_portal_client(credentials, db)
    payload = decode_portal_token(credentials.credentials) or {}
    from app.models.portal import ClientUser
    cu = db.query(ClientUser).filter(ClientUser.id == payload.get("cu")).first() if payload.get("cu") else None
    if not cu:
        raise HTTPException(status_code=403, detail="Sign in with your own client account to do this.")
    return client, cu


class PortalLoginRequest(BaseModel):
    email: EmailStr
    password: str | None = None  # named client account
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
    # The code goes to the contact's inbox. It is never returned on a production
    # server: whoever knows a client's contact email could otherwise sign in.
    from app.config import settings
    from app.services.email import send_email
    send_email(
        to_email=email,
        subject="Your Obelion PMO sign-in code",
        body=f"Your sign-in code is {code}. It works once and expires in 10 minutes.",
        html=f"<p>Your sign-in code is <strong>{code}</strong>.</p><p>It works once and expires in 10 minutes.</p>",
    )
    out = {"sent_to": email, "expires_in_minutes": 10}
    if not settings.is_production:
        out["code"] = code  # demo inbox on development and staging only
    return out


@router.post("/login")
def portal_login(req: PortalLoginRequest, db: Session = Depends(get_db)):
    """Client contact logs in with email + one-time code → scoped portal token.

    The legacy shared passcode is still accepted as a fallback.
    """
    from app.models.portal import ClientUser
    if req.password:
        cu = db.query(ClientUser).filter(ClientUser.email == req.email.lower().strip()).first()
        if cu and cu.is_active and verify_password(req.password, cu.hashed_password):
            client = db.query(Client).filter(Client.id == cu.client_id).first()
            if client and client.portal_enabled:
                cu.last_login_at = datetime.now(UTC)
                db.commit()
                token = create_portal_token(client.id, client_user_id=cu.id,
                                            token_version=cu.token_version or 0)
                return {
                    "access_token": token,
                    "token_type": "bearer",
                    "client": {"id": client.id, "name": client.name},
                    "user": {"id": cu.id, "name": cu.name, "email": cu.email},
                }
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
    token = create_portal_token(client.id, auth_method="code" if req.code else None)
    return {
        "access_token": token,
        "token_type": "bearer",
        "client": {"id": client.id, "name": client.name},
    }


def _release_items(db: Session, r: Release) -> list:
    """The items in a release: its linked items, else items targeting its version."""
    from app.models.release import ReleaseItem
    ids = [row[0] for row in db.query(ReleaseItem.backlog_item_id).filter(ReleaseItem.release_id == r.id).all()]
    if ids:
        return db.query(BacklogItem).filter(BacklogItem.id.in_(ids)).order_by(BacklogItem.id).all()
    return (
        db.query(BacklogItem)
        .filter(BacklogItem.project_id == r.project_id, BacklogItem.target_release.in_([r.version, r.name]))
        .order_by(BacklogItem.id)
        .all()
    )


READY_PHASES = ["Ready for UAT", "UAT", *DONE_PHASES]


def _needs_validation(i: BacklogItem) -> bool:
    """Shared with the client and not yet validated by them (requirement, or criteria when written)."""
    if not i.description or i.current_phase in DONE_PHASES:
        return False
    return not i.req_client_at or (bool(i.acceptance_criteria) and not i.criteria_client_at)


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
        from app.services.lifecycle import release_lifecycle
        stages = release_lifecycle(db, p.tenant_id, p.project_type)["stages"]
        for r in releases:
            r_items = _release_items(db, r)
            all_releases.append({
                "id": r.id,
                "project_id": p.id,
                "project_name": p.name,
                "version": r.version,
                "name": r.name,
                "status": r.status,
                "target_date": r.target_date,
                "release_date": r.release_date,
                "stages": stages,
                "stage_index": stages.index(r.status) if r.status in stages else -1,
                "items_total": len(r_items),
                "items_ready": len([i for i in r_items if i.current_phase in READY_PHASES]),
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
                    "done": (ms.status or "").lower() in ("completed", "done"),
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
            "to_validate": len([i for i in items if _needs_validation(i)]),
        })

    all_milestones.sort(key=lambda m: m.get("target_date") or "9999")

    # What waits on the client: releases in UAT whose client step isn't done yet.
    from app.routers.portal_actions import _gate_state
    waiting = 0
    for r in all_releases:
        if r["status"] != "UAT":
            continue
        rel = db.query(Release).filter(Release.id == r["id"]).first()
        st = _gate_state(db, rel) if rel else None
        r["client_step"] = st["client_step"] if st else "Pending"
        waiting += r["client_step"] != "Approved"
    return {
        "client": {"id": client.id, "name": client.name},
        "share": _client_share(client),
        "projects": project_data,
        "releases": all_releases,
        "milestones": all_milestones,
        "counts": {
            "waiting_signoff": waiting if _share_allows(client, "signoff") else 0,
            "to_validate": sum(p["to_validate"] for p in project_data) if _share_allows(client, "validation") else 0,
        },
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
    first_time = not client.portal_enabled
    client.portal_passcode_hash = hash_password(passcode)
    client.portal_enabled = True
    db.commit()
    db.refresh(client)
    # The invite email goes out when the portal is switched on (with its passcode).
    invite_sent = _send_portal_invite(client, passcode) if first_time else False
    if invite_sent:
        client.portal_invite_sent_at = datetime.now(UTC)
        db.commit()
    return {
        "client_id": client.id,
        "portal_enabled": True,
        "passcode": passcode,  # shown once — never stored in plaintext
        "share": _client_share(client),
        "invite_sent": invite_sent,
    }


def _send_portal_invite(client: Client, passcode: str | None = None) -> bool:
    """Email the client contact the portal link and how to sign in. True if it went out."""
    from html import escape

    from app.config import settings
    from app.services.email import send_email
    url = f"{settings.app_url.rstrip('/')}/portal"
    name = client.contact_name or client.name
    how = (f"Sign in with this email address and the passcode: {passcode}" if passcode
           else "Sign in with this email address and the passcode your account manager shared with you. Ask them if you need a new one.")
    body = (f"Hello {name},\n\nYour client portal for {client.name} is ready. See your projects' progress, "
            f"approve releases, validate requirements and raise requests.\n\nOpen the portal: {url}\n{how}\n")
    html = (f"<p>Hello {escape(name)},</p><p>Your client portal for <strong>{escape(client.name)}</strong> is ready. "
            f"See your projects' progress, approve releases, validate requirements and raise requests.</p>"
            f"<p><a href=\"{url}\" style=\"display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none\">Open the portal</a></p>"
            f"<p>{escape(how)}</p>")
    return bool(send_email(to_email=client.contact_email, subject=f"Your {client.name} client portal", body=body, html=html))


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
    if not client.contact_email:
        raise HTTPException(status_code=400, detail="Add the client's contact email first")
    if not _send_portal_invite(client):
        raise HTTPException(status_code=502, detail="The invite email couldn't be sent. Try again in a few minutes.")
    client.portal_invite_sent_at = datetime.now(UTC)
    db.commit()
    return {"client_id": client.id, "invite_sent_at": str(client.portal_invite_sent_at), "sent_to": client.contact_email}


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
    """Releases waiting for the client's UAT sign-off, with everything needed to test them (share-gated).

    items/gates keep the earlier shape; releases carry the full approval card;
    upcoming lists releases whose items are ready for UAT but that the team
    hasn't moved to UAT yet (shown for information, nothing to approve).
    """
    if not _share_allows(client, "signoff"):
        return {"items": [], "gates": {}, "releases": [], "upcoming": []}
    from app.models.approval import ApprovalRequest, ApprovalStep
    from app.routers.portal_actions import _gate_state
    from app.services.client_gate import ensure_client_step
    projects = _client_projects(db, client)
    items_out, gates, releases_out, upcoming = [], {}, [], []
    for p in projects:
        for r in db.query(Release).filter(Release.project_id == p.id).order_by(Release.id).all():
            r_items = _release_items(db, r)
            if r.status != "UAT":
                ready = [i for i in r_items if i.current_phase == "Ready for UAT"]
                if ready and r.status not in DONE_PHASES:
                    upcoming.append({"release_id": r.id, "project_id": p.id, "project_name": p.name, "version": r.version,
                                     "name": r.name, "status": r.status, "target_date": r.target_date,
                                     "ready": len(ready), "total": len(r_items)})
                continue
            ensure_client_step(db, r)
            gates[str(r.id)] = _gate_state(db, r)
            if not r_items:  # older data: the project's items in UAT
                r_items = [i for i in db.query(BacklogItem).filter(BacklogItem.project_id == p.id).all() if i.current_phase == "UAT"]
            for i in r_items:
                items_out.append({
                    "project_id": p.id, "project_name": p.name, "release_id": r.id,
                    "release_version": r.version, "release_name": r.name,
                    "item_code": _item_code(p.name, i.id), "title": i.title,
                })
            # QA: the approved step that let the release into UAT, and approved test proofs
            qa = None
            gate_in = (
                db.query(ApprovalRequest)
                .filter(ApprovalRequest.release_id == r.id, ApprovalRequest.target_phase == "UAT", ApprovalRequest.status == "Approved")
                .order_by(ApprovalRequest.id.desc())
                .first()
            )
            if gate_in:
                last = (
                    db.query(ApprovalStep)
                    .filter(ApprovalStep.request_id == gate_in.id, ApprovalStep.status == "Approved")
                    .order_by(ApprovalStep.step_order.desc())
                    .first()
                )
                qa = {"passed_on": (last.decided_at if last and last.decided_at else gate_in.updated_at or "")[:10],
                      "by_role": last.role_name if last else None, "note": (last.comment if last else None) or None}
            from app.models.proof import ItemProof
            proofs = db.query(ItemProof).filter(ItemProof.item_id.in_([i.id for i in r_items] or [0]), ItemProof.status == "Approved").count()
            releases_out.append({
                "id": r.id, "project_id": p.id, "project_name": p.name, "version": r.version, "name": r.name,
                "target_date": r.target_date, "uat_url": p.uat_url, "notes": r.release_notes or r.description or "",
                "items": [{"code": _item_code(p.name, i.id), "title": i.title, "type": i.item_type if hasattr(i, "item_type") else None}
                          for i in r_items],
                "qa": qa, "proofs_approved": proofs, "gate": gates[str(r.id)],
            })
    db.commit()
    return {"items": items_out, "gates": gates, "releases": releases_out, "upcoming": upcoming}


@router.post("/signoff")
def portal_signoff(
    req: dict,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The client's UAT sign-off: approve a release or send it back with a comment.

    Goes through the release's approval gate (app/services/client_gate.py):
    approving completes the client's acceptance step and hands the release to
    the team's own approver; asking for changes keeps the release in UAT with
    the client's note. The release's stage is never changed here, and the
    release's own notes are never overwritten.
    """
    if not _share_allows(client, "signoff"):
        raise HTTPException(status_code=403, detail="Sign-off is not shared with you")
    release_id = req.get("release_id")
    action = req.get("action")
    if action not in ("approve", "changes"):
        raise HTTPException(status_code=400, detail="action must be approve or changes")
    projects = _client_projects(db, client)
    release = (
        db.query(Release)
        .filter(Release.id == release_id, Release.project_id.in_([p.id for p in projects] or [0]))
        .first()
    )
    if not release:
        raise HTTPException(status_code=404, detail="Release not found")
    if release.status != "UAT":
        raise HTTPException(status_code=400, detail="This release is not waiting for sign-off")
    # Who signed: the named client account, else the client's contact (code sign-in).
    from app.models.portal import ClientUser
    from app.routers.portal_actions import apply_release_decision
    payload = decode_portal_token(credentials.credentials) or {}
    cu = db.query(ClientUser).filter(ClientUser.id == payload.get("cu")).first() if payload.get("cu") else None
    author = cu.name if cu else (client.contact_name or client.contact_email or client.name)
    gate = apply_release_decision(
        db, client, release, "Approved" if action == "approve" else "Changes requested",
        req.get("comment"), author, cu.id if cu else None,
    )
    db.commit()
    return {
        "release_id": release.id,
        "status": release.status,
        "client_step": "Approved" if action == "approve" and gate["gate"] else ("Pending" if gate["gate"] else None),
        "message": "Approved. The team does the final sign-off next." if action == "approve" else "Sent back to the team with your note.",
    }


@router.get("/validate")
def portal_validate_items(
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Requirements shared with the client: each one's requirement and acceptance
    criteria validate separately, alongside the Product Owner's (share-gated)."""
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
            if not i.description or i.current_phase in DONE_PHASES:
                continue
            items_out.append({
                "project_id": p.id,
                "project_name": p.name,
                "item_code": _item_code(p.name, i.id),
                "id": i.id,
                "title": i.title,
                "requirement_text": i.description,
                "requirement_criteria": i.acceptance_criteria,
                "requirement_validated": bool(i.req_client_at),
                "criteria_validated": bool(i.criteria_client_at),
                "po_requirement": bool(i.req_validated_at),
                "po_criteria": bool(i.criteria_validated_at),
                "pending": _needs_validation(i),
            })
    # Waiting ones first, then the rest
    items_out.sort(key=lambda x: (not x["pending"], x["id"]))
    return {"items": items_out}


@router.post("/validate")
def portal_validate(
    req: dict,
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """Validate or undo the client's validation of a requirement or its acceptance criteria.

    The client's sign-off is its own field; the Product Owner validates separately.
    """
    if not _share_allows(client, "validation"):
        raise HTTPException(status_code=403, detail="Validation is not shared with you")
    item_id = req.get("item_id")
    validated = bool(req.get("validated"))
    part = req.get("part") or "requirement"
    if part not in ("requirement", "criteria"):
        raise HTTPException(status_code=422, detail="part must be requirement or criteria")
    projects = _client_projects(db, client)
    item = (
        db.query(BacklogItem)
        .filter(BacklogItem.id == item_id, BacklogItem.project_id.in_([p.id for p in projects]))
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    if part == "criteria" and not item.acceptance_criteria:
        raise HTTPException(status_code=400, detail="This item has no acceptance criteria yet")
    stamp = datetime.now(UTC).isoformat() if validated else None
    if part == "requirement":
        item.req_client_at = stamp
        if not validated:
            item.req_client_by = None
    else:
        item.criteria_client_at = stamp
        if not validated:
            item.criteria_client_by = None
    db.commit()
    return {"item_id": item.id, "requirement_validated": bool(item.req_client_at), "criteria_validated": bool(item.criteria_client_at)}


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


@router.get("/history")
def portal_history(
    account: tuple = Depends(get_portal_account),
    db: Session = Depends(get_db),
):
    """A client's own release approvals and change requests, scoped to shared projects."""
    from app.models.portal import PortalReleaseDecision

    client, client_user = account
    projects = _client_projects(db, client)
    project_names = {p.id: p.name for p in projects}
    releases = db.query(Release).filter(Release.project_id.in_(project_names)).all()
    release_info = {r.id: (r, project_names[r.project_id]) for r in releases}
    decisions = db.query(PortalReleaseDecision).filter(
        PortalReleaseDecision.release_id.in_(release_info),
        PortalReleaseDecision.client_user_id == client_user.id,
    ).order_by(PortalReleaseDecision.created_at.desc()).limit(100).all()
    requests_count = db.query(BacklogItem).filter(
        BacklogItem.project_id.in_(project_names),
        BacklogItem.requested_by_client_user_id == client_user.id,
    ).count()
    return {
        "items": [{
            "id": d.id,
            "title": f"{d.decision}: v{release_info[d.release_id][0].version} {release_info[d.release_id][0].name}",
            "project_name": release_info[d.release_id][1],
            "comment": d.comment,
            "created_at": d.created_at.isoformat() if d.created_at else None,
        } for d in decisions],
        "requests_count": requests_count,
    }


@router.get("/report-summary")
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


@router.get("/request-summary")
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
        from app.models.portal import PortalMessage
        for i in rows:
            items_out.append({
                "id": i.id,
                "project_id": p.id,
                "project_name": p.name,
                "item_code": _item_code(p.name, i.id),
                "title": i.title,
                "current_phase": i.current_phase,
                "status": i.status,
                "messages": db.query(PortalMessage).filter(PortalMessage.item_id == i.id).count(),
                "created_at": (i.created_at.isoformat() if hasattr(i.created_at, "isoformat") else str(i.created_at)) if i.created_at else None,
            })
    items_out.sort(key=lambda x: x["id"], reverse=True)
    return {"items": items_out}


@router.post("/request-summary")
def portal_request(
    req: dict,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    client: Client = Depends(get_portal_client),
    db: Session = Depends(get_db),
):
    """The client raises a request — it lands in the project backlog as a client request."""
    if not _share_allows(client, "requests"):
        raise HTTPException(status_code=403, detail="Requests are not shared with you")
    try:
        project_id = int(req.get("project_id") or 0)
    except (TypeError, ValueError):
        project_id = 0
    title = (req.get("title") or "").strip()
    details = (req.get("details") or "").strip() or None
    if not title:
        raise HTTPException(status_code=400, detail="Describe what you need")
    projects = _client_projects(db, client)
    project = next((p for p in projects if p.id == project_id), None)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    # A named client account is recorded as the requester, so the team can
    # reply in the request's conversation; the team is told either way.
    from app.models.portal import ClientUser
    from app.routers.portal_actions import _notify_team
    payload = decode_portal_token(credentials.credentials) or {}
    cu = db.query(ClientUser).filter(ClientUser.id == payload.get("cu")).first() if payload.get("cu") else None
    item = BacklogItem(
        tenant_id=project.tenant_id,
        project_id=project.id,
        title=title,
        description=details,
        source="Client request",
        current_phase="Planning",
        requested_by_client_user_id=cu.id if cu else None,
    )
    db.add(item)
    db.flush()
    _notify_team(db, project, f"New request from {client.name}", f"{cu.name if cu else client.name}: {title}")
    db.commit()
    db.refresh(item)
    return {
        "id": item.id,
        "item_code": _item_code(project.name, item.id),
        "message": "Request added to the project backlog",
    }
