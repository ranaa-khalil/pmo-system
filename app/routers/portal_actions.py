"""Client portal — what clients do, and the team's side of it.

Client side (portal token from a client account, /api/portal):
  GET  /me                               — who is signed in, and what's waiting on them
  GET  /approvals                        — releases in UAT with notes, scope, QA results and UAT link
  POST /releases/{id}/decision           — "Approved" or "Changes requested" (+ comment)
  GET  /requests                         — requests this client raised
  POST /requests                         — raise a request (becomes a backlog item)
  GET  /requests/{id}                    — details, progress and the conversation
  POST /requests/{id}/messages           — write to the project team
  GET  /demos | POST /demos              — demo requests (scope + up to three times)
  POST /demos/{id}/accept | /cancel      — accept a proposed time, or cancel

Team side (normal user token, /api):
  GET/POST /clients/{id}/users, PUT/DELETE /clients/{id}/users/{uid}, PUT …/password
  GET/POST /items/{id}/client-messages   — the conversation with the client on a request
  GET  /projects/{id}/demos, PUT /demos/{id}
  GET  /releases/{id}/client-decisions

The portal only ever shows this client's projects. Internal comments, risks,
costs and team details are never returned.
"""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.approval import ApprovalChecklistItem, ApprovalRequest, ApprovalStep
from app.models.backlog_item import BacklogItem
from app.models.client import Client
from app.models.portal import (
    DEMO_STATUSES,
    RELEASE_DECISIONS,
    ClientUser,
    DemoRequest,
    PortalMessage,
    PortalReleaseDecision,
)
from app.models.project import Project
from app.models.release import Release, ReleaseItem
from app.models.tenant import Tenant
from app.models.user import User
from app.permissions import can_manage_client, can_manage_project
from app.routers.portal import get_portal_account, get_portal_client
from app.services.auth import hash_password
from app.services.notifications import create_notification, log_activity
from app.services.scope import tenant_scoped
from app.services.tenant import get_current_tenant

portal_router = APIRouter(prefix="/api/portal", tags=["portal"])
team_router = APIRouter(prefix="/api", tags=["portal"])

DONE_PHASES = ["Pre-Release", "Release", "Post-Release", "Retrospective"]


# ── Helpers ──────────────────────────────────────────────────────────────────

def _client_projects(db: Session, client: Client) -> list[Project]:
    return db.query(Project).filter(Project.client_id == client.id).order_by(Project.name).all()


def _own_project(db: Session, client: Client, project_id: int) -> Project:
    p = db.query(Project).filter(Project.id == project_id, Project.client_id == client.id).first()
    if not p:
        raise HTTPException(404, "Project not found")
    return p


CLIENT_REQUEST_SOURCE = "Client request"


def is_client_request(it: BacklogItem) -> bool:
    """Raised by the client: from a named client account, or the portal's request form."""
    return bool(it.requested_by_client_user_id) or it.source == CLIENT_REQUEST_SOURCE


def client_request_filter():
    from sqlalchemy import or_
    return or_(BacklogItem.requested_by_client_user_id.isnot(None), BacklogItem.source == CLIENT_REQUEST_SOURCE)


def _own_request(db: Session, client: Client, item_id: int) -> BacklogItem:
    it = db.query(BacklogItem).filter(BacklogItem.id == item_id).first()
    if not it or not is_client_request(it):
        raise HTTPException(404, "Request not found")
    _own_project(db, client, it.project_id)
    return it


def _iso(v) -> str | None:
    if v is None:
        return None
    return v.isoformat() if hasattr(v, "isoformat") else str(v)


def _notify_team(db: Session, project: Project, title: str, body: str, link: str | None = None,
                 extra_ids: set | None = None) -> None:
    """Tell the people who run this project (its PM, the client's account manager)."""
    ids = {project.project_manager_id} | set(extra_ids or ())
    client = db.query(Client).filter(Client.id == project.client_id).first()
    if client:
        ids.add(client.account_manager_id)
    for uid in [i for i in ids if i]:
        n = create_notification(db, uid, "client_portal", title, body, link, project.id)
        if n is not None:
            n.tenant_id = project.tenant_id


def _request_progress(item: BacklogItem) -> dict:
    steps = ["Received", "Being defined", "In development", "Ready to test", "Delivered"]
    phase = item.current_phase or "Requirements"
    if phase in DONE_PHASES:
        step = 4
    elif phase in ("UAT",):
        step = 3
    elif phase in ("Development", "Testing", "Design"):
        step = 2
    elif phase == "Requirements" and not (item.description or "").strip():
        step = 0
    else:
        step = 1
    return {"steps": steps, "current": step}


def _message_payload(m: PortalMessage) -> dict:
    return {
        "id": m.id,
        "author_name": m.author_name,
        "from_client": m.client_user_id is not None,
        "body": m.body,
        "created_at": _iso(m.created_at),
    }


def _release_payload(db: Session, client: Client, r: Release, viewer: ClientUser | None) -> dict:
    project = db.query(Project).filter(Project.id == r.project_id).first()
    items = (
        db.query(BacklogItem)
        .join(ReleaseItem, ReleaseItem.backlog_item_id == BacklogItem.id)
        .filter(ReleaseItem.release_id == r.id)
        .all()
    )
    # QA results: the gate out of Testing (target_phase UAT) and its verified checks with evidence.
    qa_gate = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.release_id == r.id, ApprovalRequest.target_phase == "UAT")
        .order_by(ApprovalRequest.id.desc())
        .first()
    )
    qa_checks = []
    if qa_gate:
        for c in db.query(ApprovalChecklistItem).filter(ApprovalChecklistItem.request_id == qa_gate.id).all():
            qa_checks.append({"text": c.text, "verified": bool(c.verified), "evidence_url": c.evidence_url})
    decisions = (
        db.query(PortalReleaseDecision)
        .filter(PortalReleaseDecision.release_id == r.id)
        .order_by(PortalReleaseDecision.id)
        .all()
    )
    mine = [d for d in decisions if viewer and d.client_user_id == viewer.id]
    return {
        "id": r.id,
        "project_id": r.project_id,
        "project_name": project.name if project else "",
        "version": r.version,
        "name": r.name,
        "status": r.status,
        "target_date": r.target_date,
        "notes": r.release_notes or r.description or "",
        "uat_url": project.uat_url if project else None,
        "items": [{"id": i.id, "title": i.title, "type": i.item_type or "Feature"} for i in items],
        "qa": {
            "gate_status": qa_gate.status if qa_gate else None,
            "checks": qa_checks,
        },
        "decisions": [
            {"author_name": d.author_name, "decision": d.decision, "comment": d.comment, "created_at": _iso(d.created_at)}
            for d in decisions
        ],
        "my_decision": mine[-1].decision if mine else None,
        "gate": _gate_state(db, r),
    }


def _gate_state(db: Session, r: Release) -> dict | None:
    """Where the client's acceptance step stands in the release's UAT gate."""
    from app.services.client_gate import client_step, uat_gate
    gate = uat_gate(db, r)
    step = client_step(db, gate) if gate else None
    if not step:
        return None
    nxt = (
        db.query(ApprovalStep)
        .filter(ApprovalStep.request_id == gate.id, ApprovalStep.status == "Pending", ApprovalStep.id != step.id)
        .order_by(ApprovalStep.step_order)
        .first()
    )
    return {"client_step": step.status, "team_step": nxt.role_name if nxt else None, "target_phase": gate.target_phase}


# ── Client side ──────────────────────────────────────────────────────────────

@portal_router.get("/me")
def portal_me(account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    pids = [p.id for p in _client_projects(db, client)]
    waiting = 0
    for r in db.query(Release).filter(Release.project_id.in_(pids or [0]), Release.status == "UAT").all():
        st = _gate_state(db, r)
        if st is not None:
            waiting += st["client_step"] == "Pending"
        elif not db.query(PortalReleaseDecision).filter(
            PortalReleaseDecision.release_id == r.id, PortalReleaseDecision.client_user_id == cu.id
        ).first():
            waiting += 1
    proposed = db.query(DemoRequest).filter(DemoRequest.project_id.in_(pids or [0]), DemoRequest.status == "Proposed").count()
    return {
        "client": {"id": client.id, "name": client.name},
        "user": {"id": cu.id, "name": cu.name, "email": cu.email},
        "counts": {"approvals": waiting, "demos": proposed},
        "projects": [{"id": p.id, "name": p.name} for p in _client_projects(db, client)],
    }


@portal_router.get("/approvals")
def portal_approvals(account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    pids = [p.id for p in _client_projects(db, client)]
    releases = db.query(Release).filter(Release.project_id.in_(pids or [0]), Release.status == "UAT").order_by(Release.id).all()
    from app.services.client_gate import ensure_client_step
    for r in releases:
        ensure_client_step(db, r)
    db.commit()
    return [_release_payload(db, client, r, cu) for r in releases]


class DecisionBody(BaseModel):
    decision: str
    comment: str | None = Field(None, max_length=4000)


def apply_release_decision(db: Session, client, release: Release, decision: str, comment: str | None,
                           author_name: str, client_user_id: int | None) -> dict:
    """Record a client's UAT decision and apply it to the release's gate.

    The one path for every portal button that approves or sends back a UAT
    release. The release never changes stage here: the client's step in the
    gate is approved (or stays open with the client's note), and the team's
    own approver signs off after that.
    """
    project = _own_project(db, client, release.project_id)
    if release.status != "UAT":
        raise HTTPException(409, "This release isn't waiting for your approval.")
    if decision not in RELEASE_DECISIONS:
        raise HTTPException(422, f"Decision must be one of: {', '.join(RELEASE_DECISIONS)}.")
    comment = (comment or "").strip() or None
    if decision == "Changes requested" and not comment:
        raise HTTPException(422, "Tell the team what needs to change.")
    from app.services.client_gate import ensure_client_step, record_client_decision
    ensure_client_step(db, release)
    st = _gate_state(db, release)
    if st and st["client_step"] == "Approved":
        raise HTTPException(409, "Your company already approved this release. The team is doing its final sign-off.")
    db.add(PortalReleaseDecision(
        tenant_id=release.tenant_id, release_id=release.id, client_user_id=client_user_id,
        author_name=author_name, decision=decision, comment=comment,
    ))
    log_activity(db, None, f"{author_name} ({client.name})", project.id, "release", release.id,
                 "client_approved" if decision == "Approved" else "client_changes_requested",
                 f"{decision} on v{release.version} {release.name} in the client portal", tenant_id=release.tenant_id)
    gate = record_client_decision(db, release, decision, author_name, comment)
    if decision == "Approved" and gate["gate"]:
        note = "Client acceptance is done. The release gate moved to the team's sign-off."
    elif gate["gate"]:
        note = "The release stays in UAT until the client approves."
    else:
        note = comment or decision
    # The gate's approvers hear it too: after an approval it is their turn.
    from app.services.client_gate import CLIENT_STEP_ROLE, uat_gate
    approvers: set = set()
    req = uat_gate(db, release)
    if req is not None:
        approvers = {s.approver_id for s in db.query(ApprovalStep).filter(
            ApprovalStep.request_id == req.id, ApprovalStep.role_name != CLIENT_STEP_ROLE).all() if s.approver_id}
        if not approvers:  # nobody holds the gate role yet: the Company Admins pick it up
            from app.models.tenant import TenantMembership
            approvers = {m.user_id for m in db.query(TenantMembership).filter(
                TenantMembership.tenant_id == release.tenant_id,
                TenantMembership.role.in_(("owner", "admin"))).all()}
    _notify_team(db, project, f"{client.name}: {decision} on v{release.version}",
                 f"{author_name}: {comment}. {note}" if comment else f"{author_name}. {note}",
                 extra_ids=approvers)
    return gate


@portal_router.post("/releases/{release_id}/decision", status_code=201)
def portal_release_decision(release_id: int, body: DecisionBody, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    r = db.query(Release).filter(Release.id == release_id).first()
    if not r:
        raise HTTPException(404, "Release not found")
    apply_release_decision(db, client, r, body.decision, body.comment, cu.name, cu.id)
    db.commit()
    return _release_payload(db, client, r, cu)


class RequestCreate(BaseModel):
    project_id: int
    title: str = Field(..., min_length=1, max_length=500)
    description: str | None = Field(None, max_length=10000)


def _request_payload(db: Session, it: BacklogItem, with_messages: bool = False) -> dict:
    project = db.query(Project).filter(Project.id == it.project_id).first()
    rel = None
    ri = db.query(ReleaseItem).filter(ReleaseItem.backlog_item_id == it.id).first()
    if ri:
        r = db.query(Release).filter(Release.id == ri.release_id).first()
        if r:
            rel = f"v{r.version} {r.name}"
    msgs = db.query(PortalMessage).filter(PortalMessage.item_id == it.id).order_by(PortalMessage.id).all()
    out = {
        "id": it.id,
        "project_id": it.project_id,
        "project_name": project.name if project else "",
        "title": it.title,
        "description": it.description or "",
        "phase": it.current_phase,
        "status": it.status,
        "created_at": _iso(it.created_at),
        "planned_release": rel,
        "progress": _request_progress(it),
        "message_count": len(msgs),
    }
    if with_messages:
        out["messages"] = [_message_payload(m) for m in msgs]
    return out


@portal_router.get("/requests")
def portal_requests(client: Client = Depends(get_portal_client), db: Session = Depends(get_db)):
    pids = [p.id for p in _client_projects(db, client)]
    items = (
        db.query(BacklogItem)
        .filter(BacklogItem.project_id.in_(pids or [0]), client_request_filter())
        .order_by(BacklogItem.id.desc())
        .all()
    )
    return [_request_payload(db, it) for it in items]


@portal_router.post("/requests", status_code=201)
def portal_create_request(body: RequestCreate, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    project = _own_project(db, client, body.project_id)
    it = BacklogItem(
        tenant_id=project.tenant_id, project_id=project.id, title=body.title.strip(),
        description=(body.description or "").strip() or None, current_phase="Requirements",
        status="Draft", priority="Medium", item_type="Feature", primary_actor="Client",
        requested_by_client_user_id=cu.id, source=CLIENT_REQUEST_SOURCE,
    )
    db.add(it)
    db.flush()
    log_activity(db, None, f"{cu.name} ({client.name})", project.id, "backlog_item", it.id, "client_request",
                 f"Raised a request in the client portal: {it.title}", tenant_id=project.tenant_id)
    _notify_team(db, project, f"New request from {client.name}", f"{cu.name}: {it.title}")
    db.commit()
    return _request_payload(db, it, with_messages=True)


@portal_router.get("/requests/{item_id}")
def portal_request_detail(item_id: int, client: Client = Depends(get_portal_client), db: Session = Depends(get_db)):
    return _request_payload(db, _own_request(db, client, item_id), with_messages=True)


class MessageBody(BaseModel):
    body: str = Field(..., min_length=1, max_length=4000)


@portal_router.post("/requests/{item_id}/messages", status_code=201)
def portal_request_message(item_id: int, body: MessageBody, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    it = _own_request(db, client, item_id)
    db.add(PortalMessage(tenant_id=it.tenant_id, item_id=it.id, client_user_id=cu.id, author_name=cu.name, body=body.body.strip()))
    project = db.query(Project).filter(Project.id == it.project_id).first()
    _notify_team(db, project, f"{client.name} wrote on “{it.title}”", f"{cu.name}: {body.body.strip()[:200]}")
    db.commit()
    return _request_payload(db, it, with_messages=True)


class DemoCreate(BaseModel):
    project_id: int
    scope: str = Field(..., min_length=1, max_length=4000)
    preferred_times: list[str] = Field(default_factory=list, max_length=3)


def _demo_payload(db: Session, d: DemoRequest) -> dict:
    project = db.query(Project).filter(Project.id == d.project_id).first()
    return {
        "id": d.id,
        "project_id": d.project_id,
        "project_name": project.name if project else "",
        "requested_by_name": d.requested_by_name,
        "scope": d.scope,
        "preferred_times": [t for t in (d.preferred_times or "").split(",") if t],
        "status": d.status,
        "scheduled_at": d.scheduled_at,
        "proposed_at": d.proposed_at,
        "team_note": d.team_note,
        "created_at": _iso(d.created_at),
    }


def _valid_time(t: str) -> str:
    try:
        datetime.fromisoformat(t.strip())
    except ValueError:
        raise HTTPException(422, f"Not a valid date and time: {t}")
    return t.strip()


@portal_router.get("/demos")
def portal_demos(client: Client = Depends(get_portal_client), db: Session = Depends(get_db)):
    pids = [p.id for p in _client_projects(db, client)]
    rows = db.query(DemoRequest).filter(DemoRequest.project_id.in_(pids or [0])).order_by(DemoRequest.id.desc()).all()
    return [_demo_payload(db, d) for d in rows]


@portal_router.post("/demos", status_code=201)
def portal_request_demo(body: DemoCreate, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    project = _own_project(db, client, body.project_id)
    times = [_valid_time(t) for t in body.preferred_times if t.strip()]
    if not times:
        raise HTTPException(422, "Suggest at least one time.")
    d = DemoRequest(tenant_id=project.tenant_id, project_id=project.id, client_user_id=cu.id,
                    requested_by_name=cu.name, scope=body.scope.strip(), preferred_times=",".join(times))
    db.add(d)
    db.flush()
    _notify_team(db, project, f"{client.name} asked for a demo", f"{cu.name}: {d.scope[:200]}")
    db.commit()
    return _demo_payload(db, d)


def _own_demo(db: Session, client: Client, demo_id: int) -> DemoRequest:
    d = db.query(DemoRequest).filter(DemoRequest.id == demo_id).first()
    if not d:
        raise HTTPException(404, "Demo request not found")
    _own_project(db, client, d.project_id)
    return d


@portal_router.post("/demos/{demo_id}/accept")
def portal_accept_demo_time(demo_id: int, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    d = _own_demo(db, client, demo_id)
    if d.status != "Proposed" or not d.proposed_at:
        raise HTTPException(409, "There's no proposed time to accept.")
    d.scheduled_at, d.proposed_at, d.status = d.proposed_at, None, "Scheduled"
    project = db.query(Project).filter(Project.id == d.project_id).first()
    _notify_team(db, project, f"{client.name} accepted the demo time", f"{cu.name} accepted {d.scheduled_at}")
    db.commit()
    return _demo_payload(db, d)


@portal_router.post("/demos/{demo_id}/cancel")
def portal_cancel_demo(demo_id: int, account=Depends(get_portal_account), db: Session = Depends(get_db)):
    client, cu = account
    d = _own_demo(db, client, demo_id)
    if d.status in ("Completed", "Cancelled"):
        raise HTTPException(409, "This demo can't be cancelled.")
    d.status = "Cancelled"
    db.commit()
    return _demo_payload(db, d)


@portal_router.get("/reports")
def portal_reports(client: Client = Depends(get_portal_client), db: Session = Depends(get_db)):
    """Client status updates the team sent on this client's projects, newest first."""
    from app.models.artifact_chain import ArtifactChain
    projects = {p.id: p for p in _client_projects(db, client)}
    rows = (
        db.query(ArtifactChain)
        .filter(ArtifactChain.entity_type == "report", ArtifactChain.entity_id.in_(list(projects) or [0]))
        .order_by(ArtifactChain.id.desc())
        .limit(50)
        .all()
    )
    out = []
    for e in rows:
        draft = (e.payload or {}).get("draft") or {}
        if draft.get("audience") != "client" or not draft.get("markdown"):
            continue  # only reports written for the client, never internal ones
        out.append({
            "id": e.id, "project_id": e.entity_id, "project_name": projects[e.entity_id].name,
            "title": "Client status update", "sent_at": str(e.created_at), "markdown": draft["markdown"],
        })
    return out


# ── Team side ────────────────────────────────────────────────────────────────

def _client_for_team(db: Session, tenant: Tenant, user: User, client_id: int) -> Client:
    c = tenant_scoped(db, Client, tenant.id).filter(Client.id == client_id).first()
    if not c:
        raise HTTPException(404, "Client not found")
    if not can_manage_client(user, c, db):
        raise HTTPException(403, "You can't manage this client's portal.")
    return c


def _client_user_payload(cu: ClientUser) -> dict:
    return {"id": cu.id, "name": cu.name, "email": cu.email, "is_active": cu.is_active,
            "last_login_at": _iso(cu.last_login_at), "created_at": _iso(cu.created_at)}


class ClientUserCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=72)


class ClientUserUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    email: EmailStr | None = None
    is_active: bool | None = None


class ClientPassword(BaseModel):
    password: str = Field(..., min_length=8, max_length=72)


@team_router.get("/clients/{client_id}/users")
def list_client_users(client_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                      current_tenant: Tenant = Depends(get_current_tenant)):
    c = _client_for_team(db, current_tenant, current_user, client_id)
    return [_client_user_payload(cu) for cu in db.query(ClientUser).filter(ClientUser.client_id == c.id).order_by(ClientUser.name).all()]


@team_router.post("/clients/{client_id}/users", status_code=201)
def create_client_user(client_id: int, body: ClientUserCreate, db: Session = Depends(get_db),
                       current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    c = _client_for_team(db, current_tenant, current_user, client_id)
    email = body.email.lower().strip()
    if db.query(ClientUser).filter(ClientUser.email == email).first() or db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Someone already uses this email.")
    cu = ClientUser(tenant_id=current_tenant.id, client_id=c.id, name=body.name.strip(), email=email,
                    hashed_password=hash_password(body.password))
    db.add(cu)
    if not c.portal_enabled:
        from app.services.usage_service import METRIC_PORTALS, check_quota
        check_quota(db, current_tenant, METRIC_PORTALS)
        c.portal_enabled = True
    db.flush()
    # Releases already in UAT now wait for this client's acceptance too.
    from app.services.client_gate import ensure_client_step
    for r in db.query(Release).filter(Release.project_id.in_([p.id for p in _client_projects(db, c)] or [0]), Release.status == "UAT").all():
        ensure_client_step(db, r)
    db.commit()
    return _client_user_payload(cu)


def _client_user(db: Session, c: Client, user_id: int) -> ClientUser:
    cu = db.query(ClientUser).filter(ClientUser.id == user_id, ClientUser.client_id == c.id).first()
    if not cu:
        raise HTTPException(404, "Client user not found")
    return cu


@team_router.put("/clients/{client_id}/users/{user_id}")
def update_client_user(client_id: int, user_id: int, body: ClientUserUpdate, db: Session = Depends(get_db),
                       current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    c = _client_for_team(db, current_tenant, current_user, client_id)
    cu = _client_user(db, c, user_id)
    if body.name is not None:
        cu.name = body.name.strip()
    if body.email is not None:
        email = body.email.lower().strip()
        if db.query(ClientUser).filter(ClientUser.email == email, ClientUser.id != cu.id).first():
            raise HTTPException(400, "Someone already uses this email.")
        cu.email = email
    if body.is_active is not None and body.is_active != cu.is_active:
        cu.is_active = body.is_active
        cu.token_version = (cu.token_version or 0) + 1
        if cu.is_active:
            # Releases already in UAT wait for this client again.
            from app.services.client_gate import ensure_client_step
            db.flush()
            for r in db.query(Release).filter(Release.project_id.in_([p.id for p in _client_projects(db, c)] or [0]), Release.status == "UAT").all():
                ensure_client_step(db, r)
    db.commit()
    return _client_user_payload(cu)


@team_router.put("/clients/{client_id}/users/{user_id}/password")
def set_client_user_password(client_id: int, user_id: int, body: ClientPassword, db: Session = Depends(get_db),
                             current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    c = _client_for_team(db, current_tenant, current_user, client_id)
    cu = _client_user(db, c, user_id)
    cu.hashed_password = hash_password(body.password)
    cu.token_version = (cu.token_version or 0) + 1
    db.commit()
    return {"ok": True}


@team_router.delete("/clients/{client_id}/users/{user_id}", status_code=204)
def delete_client_user(client_id: int, user_id: int, db: Session = Depends(get_db),
                       current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    c = _client_for_team(db, current_tenant, current_user, client_id)
    db.delete(_client_user(db, c, user_id))
    db.commit()


def _item_for_team(db: Session, tenant: Tenant, user: User, item_id: int) -> tuple[BacklogItem, Project]:
    it = tenant_scoped(db, BacklogItem, tenant.id).filter(BacklogItem.id == item_id).first()
    if not it:
        raise HTTPException(404, "Item not found")
    project = tenant_scoped(db, Project, tenant.id).filter(Project.id == it.project_id).first()
    return it, project


@team_router.get("/items/{item_id}/client-messages")
def team_client_messages(item_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                         current_tenant: Tenant = Depends(get_current_tenant)):
    it, _ = _item_for_team(db, current_tenant, current_user, item_id)
    cu = db.query(ClientUser).filter(ClientUser.id == it.requested_by_client_user_id).first() if it.requested_by_client_user_id else None
    msgs = db.query(PortalMessage).filter(PortalMessage.item_id == it.id).order_by(PortalMessage.id).all()
    return {
        "is_client_request": is_client_request(it),
        "requested_by": cu.name if cu else ("The client" if is_client_request(it) else None),
        "messages": [_message_payload(m) for m in msgs],
    }


@team_router.post("/items/{item_id}/client-messages", status_code=201)
def team_reply_to_client(item_id: int, body: MessageBody, db: Session = Depends(get_db),
                         current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    it, project = _item_for_team(db, current_tenant, current_user, item_id)
    if not is_client_request(it):
        raise HTTPException(409, "Only requests raised by the client have a client conversation.")
    if not can_manage_project(current_user, project, db):
        raise HTTPException(403, "You can't reply on this project.")
    db.add(PortalMessage(tenant_id=current_tenant.id, item_id=it.id, user_id=current_user.id,
                         author_name=current_user.name, body=body.body.strip()))
    log_activity(db, current_user.id, current_user.name, project.id, "backlog_item", it.id, "client_reply",
                 f"Replied to the client on “{it.title}”", tenant_id=current_tenant.id)
    db.commit()
    return team_client_messages(item_id, db, current_user, current_tenant)


@team_router.get("/projects/{project_id}/demos")
def team_project_demos(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                       current_tenant: Tenant = Depends(get_current_tenant)):
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    rows = db.query(DemoRequest).filter(DemoRequest.project_id == project.id).order_by(DemoRequest.id.desc()).all()
    return [_demo_payload(db, d) for d in rows]


class DemoUpdate(BaseModel):
    action: str  # schedule | propose | complete | cancel
    at: str | None = None
    note: str | None = Field(None, max_length=2000)


@team_router.put("/demos/{demo_id}")
def team_update_demo(demo_id: int, body: DemoUpdate, db: Session = Depends(get_db),
                     current_user: User = Depends(get_current_user), current_tenant: Tenant = Depends(get_current_tenant)):
    d = tenant_scoped(db, DemoRequest, current_tenant.id).filter(DemoRequest.id == demo_id).first()
    if not d:
        raise HTTPException(404, "Demo request not found")
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == d.project_id).first()
    if not can_manage_project(current_user, project, db):
        raise HTTPException(403, "Only the project's managers can answer demo requests.")
    if d.status in ("Completed", "Cancelled"):
        raise HTTPException(409, "This demo is closed.")
    if body.action == "schedule":
        if not body.at:
            raise HTTPException(422, "Choose a time.")
        d.scheduled_at, d.proposed_at, d.status = _valid_time(body.at), None, "Scheduled"
    elif body.action == "propose":
        if not body.at:
            raise HTTPException(422, "Choose the time you propose.")
        d.proposed_at, d.status = _valid_time(body.at), "Proposed"
    elif body.action == "complete":
        if d.status != "Scheduled":
            raise HTTPException(409, "Only a scheduled demo can be marked done.")
        d.status = "Completed"
    elif body.action == "cancel":
        d.status = "Cancelled"
    else:
        raise HTTPException(422, "Action must be schedule, propose, complete or cancel.")
    if body.note is not None:
        d.team_note = body.note.strip() or None
    assert d.status in DEMO_STATUSES
    log_activity(db, current_user.id, current_user.name, project.id, "demo_request", d.id, f"demo_{body.action}",
                 f"Demo for {project.name}: {d.status}", tenant_id=current_tenant.id)
    db.commit()
    return _demo_payload(db, d)


@team_router.get("/releases/{release_id}/client-decisions")
def team_release_client_decisions(release_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                                  current_tenant: Tenant = Depends(get_current_tenant)):
    r = tenant_scoped(db, Release, current_tenant.id).filter(Release.id == release_id).first()
    if not r:
        raise HTTPException(404, "Release not found")
    rows = db.query(PortalReleaseDecision).filter(PortalReleaseDecision.release_id == r.id).order_by(PortalReleaseDecision.id).all()
    return [{"author_name": d.author_name, "decision": d.decision, "comment": d.comment, "created_at": _iso(d.created_at)} for d in rows]


@team_router.get("/projects/{project_id}/client-activity")
def team_project_client_activity(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
                                 current_tenant: Tenant = Depends(get_current_tenant)):
    """Everything the client did on this project: requests, demo requests, release decisions."""
    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    items = (
        db.query(BacklogItem)
        .filter(BacklogItem.project_id == project.id, client_request_filter())
        .order_by(BacklogItem.id.desc())
        .all()
    )
    names = {cu.id: cu.name for cu in db.query(ClientUser).filter(ClientUser.id.in_([i.requested_by_client_user_id for i in items] or [0])).all()}
    requests = []
    for it in items:
        p = _request_payload(db, it)
        p["requested_by"] = names.get(it.requested_by_client_user_id) or "The client"
        requests.append(p)
    decisions = []
    for r in db.query(Release).filter(Release.project_id == project.id).order_by(Release.id.desc()).all():
        for d in db.query(PortalReleaseDecision).filter(PortalReleaseDecision.release_id == r.id).order_by(PortalReleaseDecision.id).all():
            decisions.append({"release_id": r.id, "release": f"v{r.version} {r.name}", "release_status": r.status,
                              "author_name": d.author_name, "decision": d.decision, "comment": d.comment, "created_at": _iso(d.created_at)})
    demos = [_demo_payload(db, d) for d in db.query(DemoRequest).filter(DemoRequest.project_id == project.id).order_by(DemoRequest.id.desc()).all()]
    return {"requests": requests, "demos": demos, "decisions": decisions,
            "can_manage": can_manage_project(current_user, project, db)}
