"""Saved data for the design-built frontend (web/): load, merge, accounts, migration.

The frontend keeps its whole data model in the browser and sends changes as
small operations; this module applies them to the stored document so two
people editing different things never overwrite each other:

    {"set":    {"workspace": {...}},            # whole value for non-list keys
     "upsert": {"items": [{...}, ...]},         # list entries, matched by id
     "remove": {"items": ["i-3", ...]},
     "order":  {"activity": ["a-9", ...]}}      # optional new order of ids

Passwords never stay in a document: a password typed in the app (new user,
reset) is hashed onto the users table and blanked in the stored copy. People
in a workspace are mirrored into users/tenant_memberships so sign-in is real.
"""
from __future__ import annotations

import json
import re
import secrets
from datetime import date, datetime

from sqlalchemy.orm import Session

from app.models.app_doc import AppDoc
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.services.auth import hash_password

WORKSPACE = "workspace"
PLATFORM = "platform"
LIVE_TENANT = "t-opex"  # the design's id for the first (live) workspace
TONES = ["purple", "blue", "orange", "green", "pink", "yellow", "red", "gray"]
NO_MERGE_KEYS = {"currentUserId", "version"}


# ───────────────────────── documents ─────────────────────────

_DEFAULTS: dict | None = None


def defaults(kind: str) -> dict:
    """The design's defaults for a workspace or the console (web/out/defaults.json, written by the build)."""
    global _DEFAULTS
    if _DEFAULTS is None:
        from pathlib import Path

        f = Path(__file__).resolve().parent.parent.parent / "web" / "out" / "defaults.json"
        try:
            _DEFAULTS = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            _DEFAULTS = {}
    return _DEFAULTS.get(kind) or {}


def with_defaults(kind: str, data: dict) -> dict:
    """Saved data with every key it hasn't saved yet taken from the design's defaults."""
    base = {k: v for k, v in defaults(kind).items() if k not in ("currentUserId", "version")}
    return {**base, **data}


def get_doc(db: Session, kind: str, tenant_id: int | None) -> AppDoc | None:
    q = db.query(AppDoc).filter(AppDoc.kind == kind)
    q = q.filter(AppDoc.workspace_id.is_(None)) if tenant_id is None else q.filter(AppDoc.workspace_id == tenant_id)
    return q.first()


def read(doc: AppDoc) -> dict:
    try:
        data = json.loads(doc.data or "{}")
    except ValueError:
        data = {}
    return with_defaults(doc.kind, data)


def write(db: Session, doc: AppDoc, data: dict) -> None:
    doc.data = json.dumps(data, separators=(",", ":"), default=str)
    doc.version = (doc.version or 0) + 1
    db.add(doc)


def ensure_workspace(db: Session, tenant: Tenant) -> AppDoc:
    doc = get_doc(db, WORKSPACE, tenant.id)
    if doc is None:
        doc = AppDoc(kind=WORKSPACE, workspace_id=tenant.id, version=0, data="{}")
        write(db, doc, build_workspace_from_db(db, tenant))
        db.commit()
        db.refresh(doc)
    return doc


def ensure_platform(db: Session) -> AppDoc:
    doc = get_doc(db, PLATFORM, None)
    if doc is None:
        doc = AppDoc(kind=PLATFORM, workspace_id=None, version=0, data="{}")
        write(db, doc, build_platform_from_db(db))
        db.commit()
        db.refresh(doc)
    return doc


def apply_ops(data: dict, ops: dict) -> dict:
    """Apply a change set to a document (see module doc). Returns the new data."""
    out = dict(data)
    for key, value in (ops.get("set") or {}).items():
        if key not in NO_MERGE_KEYS:
            out[key] = value
    for key, items in (ops.get("upsert") or {}).items():
        if key in NO_MERGE_KEYS or not isinstance(items, list):
            continue
        cur = list(out.get(key) or [])
        index = {x.get("id"): i for i, x in enumerate(cur) if isinstance(x, dict)}
        for entry in items:
            if not isinstance(entry, dict) or "id" not in entry:
                continue
            pos = entry.pop("_index", None)
            if entry["id"] in index:
                cur[index[entry["id"]]] = entry
            else:
                at = pos if isinstance(pos, int) and 0 <= pos <= len(cur) else len(cur)
                cur.insert(at, entry)
                index = {x.get("id"): i for i, x in enumerate(cur) if isinstance(x, dict)}
        out[key] = cur
    for key, ids in (ops.get("remove") or {}).items():
        if key in NO_MERGE_KEYS:
            continue
        drop = set(ids or [])
        out[key] = [x for x in (out.get(key) or []) if not (isinstance(x, dict) and x.get("id") in drop)]
    for key, ids in (ops.get("order") or {}).items():
        cur = out.get(key) or []
        rank = {i: n for n, i in enumerate(ids or [])}
        known = [x for x in cur if isinstance(x, dict) and x.get("id") in rank]
        rest = [x for x in cur if not (isinstance(x, dict) and x.get("id") in rank)]
        out[key] = sorted(known, key=lambda x: rank[x["id"]]) + rest
    return out


def public(data: dict) -> dict:
    """A copy safe to send to a browser: no passwords anywhere."""
    out = dict(data)
    for key in ("users", "admins"):
        if isinstance(out.get(key), list):
            out[key] = [{**u, "password": ""} if isinstance(u, dict) else u for u in out[key]]
    return out


# ───────────────────────── accounts ─────────────────────────

def _email(v: str | None) -> str:
    return (v or "").strip().lower()


def _member_role(role: str) -> str:
    return "admin" if role == "Company Admin" else "member"


def _system_role(role: str) -> str:
    return {
        "Company Admin": "tenant_admin",
        "Project Manager": "project_manager",
        "Team Member": "team_member",
        "Observer": "team_member",
        "Client": "client",
    }.get(role, "team_member")


def sync_workspace_people(db: Session, tenant: Tenant, people: list[dict]) -> None:
    """Mirror workspace people into users + memberships; hash any typed password.

    The password on each entry is blanked afterwards (the caller stores the entry).
    An email that belongs to a platform admin or to another company is left alone.
    """
    for u in people:
        email = _email(u.get("email"))
        if not email:
            continue
        user = db.query(User).filter(User.email == email).first()
        if user is None:
            user = User(
                email=email,
                name=(u.get("name") or email).strip(),
                hashed_password=hash_password(u.get("password") or secrets.token_urlsafe(18)),
                system_role=_system_role(u.get("role", "")),
                is_active=bool(u.get("active", True)) and not u.get("locked"),
                job_title=u.get("title") or None,
                department=u.get("department") or None,
                active_tenant_id=tenant.id,
            )
            db.add(user)
            db.flush()
        else:
            m_other = db.query(TenantMembership).filter(TenantMembership.user_id == user.id, TenantMembership.tenant_id != tenant.id).first()
            if (user.system_role == "super_admin" and not user.active_tenant_id) or m_other:
                u["password"] = ""
                continue
            user.name = (u.get("name") or user.name).strip()
            user.is_active = bool(u.get("active", True)) and not u.get("locked")
            user.job_title = u.get("title") or user.job_title
            user.department = u.get("department") or user.department
            if user.system_role != "super_admin":
                user.system_role = _system_role(u.get("role", ""))
            user.active_tenant_id = user.active_tenant_id or tenant.id
            if u.get("password"):
                user.hashed_password = hash_password(u["password"])
                user.token_version = (user.token_version or 0) + 1
        m = db.query(TenantMembership).filter(TenantMembership.user_id == user.id, TenantMembership.tenant_id == tenant.id).first()
        want = _member_role(u.get("role", ""))
        if m is None:
            db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role=want))
        elif m.role != "owner":
            m.role = want
        u["password"] = ""


def sync_platform_admins(db: Session, admins: list[dict]) -> None:
    for a in admins:
        email = _email(a.get("email"))
        if not email:
            continue
        user = db.query(User).filter(User.email == email).first()
        active = a.get("status") != "Deactivated"
        if user is None:
            user = User(email=email, name=(a.get("name") or email).strip(),
                        hashed_password=hash_password(a.get("password") or secrets.token_urlsafe(18)),
                        system_role="super_admin", is_active=active, active_tenant_id=None)
            db.add(user)
        elif user.system_role == "super_admin":
            user.name = (a.get("name") or user.name).strip()
            user.is_active = active
            if a.get("password"):
                user.hashed_password = hash_password(a["password"])
                user.token_version = (user.token_version or 0) + 1
        a["password"] = ""


def tenant_for(db: Session, platform_tenant_id: str, data: dict | None = None) -> Tenant | None:
    """The real tenant behind a platform-console tenant id (t-opex, t-12, or a mapped one)."""
    if platform_tenant_id == LIVE_TENANT:
        return db.query(Tenant).order_by(Tenant.id).first()
    m = re.fullmatch(r"t-(\d+)", platform_tenant_id or "")
    if m:
        return db.query(Tenant).filter(Tenant.id == int(m.group(1))).first()
    for t in (data or {}).get("tenants", []):
        if t.get("id") == platform_tenant_id and t.get("dbId"):
            return db.query(Tenant).filter(Tenant.id == t["dbId"]).first()
    return None


def platform_id(db: Session, tenant: Tenant) -> str:
    first = db.query(Tenant).order_by(Tenant.id).first()
    return LIVE_TENANT if first and first.id == tenant.id else f"t-{tenant.id}"


def _slug(db: Session, want: str) -> str:
    base = re.sub(r"[^a-z0-9-]+", "-", (want or "workspace").lower()).strip("-")[:24] or "workspace"
    slug, n = base, 2
    while db.query(Tenant).filter(Tenant.slug == slug).first():
        slug = f"{base[:20]}-{n}"
        n += 1
    return slug


def sync_platform_tenants(db: Session, data: dict, new_owner_passwords: dict[str, str]) -> None:
    """Give every console tenant a real company, and its people real accounts.

    A tenant added in the console gets a real Tenant row, an empty workspace with
    its Company Admin in it, and that admin's account (with the typed password).
    Members added to a non-live tenant in the console are mirrored the same way.
    """
    for t in data.get("tenants", []):
        tenant = tenant_for(db, t.get("id"), data)
        if tenant is None:
            tenant = Tenant(name=t.get("name") or "Workspace", slug=_slug(db, t.get("slug") or t.get("name")),
                            plan=(t.get("planId") or "pl-free").replace("pl-", ""), status="active")
            db.add(tenant)
            db.flush()
            t["dbId"] = tenant.id
        tenant.name = t.get("name") or tenant.name
        tenant.status = {"Suspended": "suspended", "Cancelled": "cancelled"}.get(t.get("status"), "active")
        if t.get("id") == LIVE_TENANT:
            continue
        members = [u for u in data.get("users", []) if u.get("tenantId") == t.get("id")]
        doc = get_doc(db, WORKSPACE, tenant.id)
        ws = read(doc) if doc else blank_workspace(t.get("name") or tenant.name)
        people = ws.setdefault("users", [])
        by_email = {_email(p.get("email")): p for p in people}
        changed = doc is None
        for mu in members:
            e = _email(mu.get("email"))
            p = by_email.get(e)
            active = mu.get("status") not in ("Deactivated",)
            locked = mu.get("status") == "Locked"
            if p is None:
                p = {"id": f"u-{secrets.token_hex(4)}", "name": mu.get("name"), "email": mu.get("email"), "password": "",
                     "tone": TONES[len(people) % len(TONES)], "role": mu.get("role") or "Team Member", "title": "", "department": "",
                     "active": active, "locked": locked, "createdAt": date.today().isoformat()}
                people.append(p)
                by_email[e] = p
                changed = True
            elif (p.get("role"), p.get("active"), bool(p.get("locked"))) != (mu.get("role"), active, locked):
                p.update({"role": mu.get("role") or p.get("role"), "active": active, "locked": locked})
                changed = True
            pw = new_owner_passwords.get(e)
            if pw:
                p["password"] = pw
                changed = True
        if changed:
            sync_workspace_people(db, tenant, people)
            if doc is None:
                doc = AppDoc(kind=WORKSPACE, workspace_id=tenant.id, version=0, data="{}")
            write(db, doc, ws)


def blank_workspace(name: str) -> dict:
    """A new company's workspace; the frontend fills in the design's defaults."""
    return {"workspace": {"name": name}, "users": [], "clients": [], "projects": [], "releases": [], "items": [],
            "kpis": [], "objectives": [], "milestones": [], "personas": [], "stakeholders": [], "decisions": [],
            "tasks": [], "raid": [], "reports": [], "activity": [], "demos": [], "portfolios": [], "sentReports": [],
            "reportSchedules": [], "reportSnapshots": [], "reportPrefs": {}, "readNotificationsAt": None}


# ───────────────────────── migration from the old tables ─────────────────────────

def _iso(v) -> str | None:
    if v is None:
        return None
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    return str(v)


def _day(v) -> str:
    s = _iso(v) or ""
    return s[:10]


def _js(v, default):
    if v is None or v == "":
        return default
    if isinstance(v, (list, dict)):
        return v
    try:
        return json.loads(v)
    except (ValueError, TypeError):
        return default


ITEM_PHASES = ["Requirements", "Design", "Development", "Testing", "Ready for UAT"]
RELEASE_PHASES = ["Planning", "In Progress", "Testing", "UAT", "Pre-Release", "Released", "Post-Release"]
RACI = ["Product Manager", "Product Owner", "Tech Lead", "QA Lead", "DevOps Lead"]


def build_workspace_from_db(db: Session, tenant: Tenant) -> dict:  # noqa: C901 — one straight mapping
    from app.models.backlog_item import BacklogItem
    from app.models.client import Client
    from app.models.portal import ClientUser
    from app.models.project import Project

    def q(model):
        return db.query(model).filter(model.tenant_id == tenant.id)

    ws = blank_workspace(tenant.name)

    # People
    members = db.query(TenantMembership).filter(TenantMembership.tenant_id == tenant.id).all()
    uid = {}
    clients = q(Client).all()
    for i, m in enumerate(members):
        u = db.query(User).filter(User.id == m.user_id).first()
        if not u or u.system_role == "client":
            continue  # client logins are listed from client_users below
        uid[u.id] = f"u-{u.id}"
        if m.role in ("owner", "admin"):
            role = "Company Admin"
        elif u.system_role in ("project_manager", "account_manager"):
            role = "Project Manager"
        else:
            role = "Team Member"
        entry = {"id": uid[u.id], "name": u.name, "email": u.email, "password": "", "tone": TONES[i % len(TONES)],
                 "role": role, "title": u.job_title or "", "department": u.department or "", "active": bool(u.is_active),
                 "createdAt": _day(u.created_at)}
        if u.system_role == "account_manager":
            entry["portfolioClientIds"] = [f"c-{c.id}" for c in clients if c.account_manager_id == u.id]
        if m.custom_role_id:
            entry["customRoleId"] = f"cr-{m.custom_role_id}"
        ws["users"].append(entry)
    client_people = {}
    try:
        for cu in q(ClientUser).all():
            pid = f"cu-{cu.id}"
            client_people.setdefault(cu.client_id, []).append(pid)
            ws["users"].append({"id": pid, "name": cu.name, "email": cu.email, "password": "", "tone": "blue", "role": "Client",
                                "title": "", "department": "", "active": bool(cu.is_active), "clientId": f"c-{cu.client_id}",
                                "createdAt": _day(cu.created_at)})
            # Client logins become real accounts with their existing password.
            user = db.query(User).filter(User.email == _email(cu.email)).first()
            if user is None:
                user = User(email=_email(cu.email), name=cu.name, hashed_password=cu.hashed_password, system_role="client",
                            is_active=bool(cu.is_active), active_tenant_id=tenant.id)
                db.add(user)
                db.flush()
                db.add(TenantMembership(user_id=user.id, tenant_id=tenant.id, role="member"))
    except Exception:  # pragma: no cover — older schema without client logins
        db.rollback()

    # Clients
    for c in clients:
        share = _js(c.portal_share, {})
        ws["clients"].append({
            "id": f"c-{c.id}", "name": c.name, "contactName": c.contact_name or "", "contactEmail": c.contact_email or "",
            "industry": c.industry or "", "accountManagerId": uid.get(c.account_manager_id),
            "portal": {"enabled": bool(c.portal_enabled), "issuedAt": _day(c.portal_invite_sent_at) or None,
                       "lastSeen": _iso(c.portal_last_signed_in_at),
                       "share": {k: bool(share.get(k, True)) for k in ("progress", "uat", "requirements", "reports", "decisions", "requests", "demos")}},
        })

    # Projects (+ RACI roles, members, vision, environments)
    from app.models.role import Role
    from app.models.role_assignment import RoleAssignment
    try:
        from app.models.project_vision import ProjectVision
    except Exception:  # pragma: no cover
        ProjectVision = None
    projects = q(Project).all()
    for n, p in enumerate(projects):
        roles = dict.fromkeys(RACI)
        members_map = {}
        for ra in db.query(RoleAssignment).filter(RoleAssignment.project_id == p.id).all():
            role = db.query(Role).filter(Role.id == ra.role_id).first()
            who = uid.get(ra.user_id)
            if role and who and role.name in roles:
                roles[role.name] = who
            if who:
                members_map.setdefault(who, "Team Member")
        if p.project_manager_id and uid.get(p.project_manager_id):
            members_map[uid[p.project_manager_id]] = "Project Manager"
        for cp in client_people.get(p.client_id, []):
            members_map[cp] = "Client"
        vision = ""
        if ProjectVision is not None:
            v = db.query(ProjectVision).filter(ProjectVision.project_id == p.id).first()
            vision = (v.statement or "") if v else ""
        envs = [{"id": f"env-{p.id}-{k}", "name": name, "url": url, "status": "Healthy"}
                for k, name, url in (("dev", "Development", p.dev_url), ("uat", "UAT", p.uat_url), ("prod", "Production", p.prod_url)) if url]
        lead = uid.get(p.project_manager_id) or next((x["id"] for x in ws["users"] if x["role"] == "Company Admin"), "")
        entry = {
            "id": f"p-{p.id}", "name": p.name, "letter": (p.name or "P").strip()[:1].upper(), "tone": TONES[n % len(TONES)],
            "clientId": f"c-{p.client_id}", "leadId": lead,
            "status": {"On Hold": "On hold", "On hold": "On hold", "Completed": "Completed"}.get(p.status, "Active"),
            "description": p.description or "", "vision": vision, "startVersion": p.version_prefix or "1.0.0", "roles": roles,
            "github": {"connected": bool(p.github_repo), "repo": p.github_repo or "", "board": "", "prefix": "", "exportPhase": None,
                       "labels": "", "includeAcceptance": True, "lastSync": None},
            "resources": [], "environments": envs, "createdAt": _day(p.created_at), "members": members_map,
        }
        if any(e["name"] == "UAT" for e in envs):
            entry["uatEnvId"] = f"env-{p.id}-uat"
        ws["projects"].append(entry)

    # Releases
    from app.models.release import Release, ReleaseItem
    rel_of_item = {}
    for r in q(Release).all():
        for ri in db.query(ReleaseItem).filter(ReleaseItem.release_id == r.id).all():
            rel_of_item[ri.backlog_item_id] = f"r-{r.id}"
        phase = r.status if r.status in RELEASE_PHASES else ("Released" if (r.status or "").lower() == "released" else "Planning")
        ws["releases"].append({
            "id": f"r-{r.id}", "projectId": f"p-{r.project_id}", "version": r.version, "name": r.name or "", "phase": phase,
            "targetDate": _day(r.target_date), "milestoneId": f"m-{r.milestone_id}" if r.milestone_id else None, "gate": None,
            "evidence": {}, "signoffs": [], "notes": r.release_notes or r.description or "",
            "scope": {"frozenAt": _iso(r.scope_frozen_at), "by": uid.get(r.scope_frozen_by, ""), "itemIds": []} if r.scope_frozen_at else None,
            "measurement": None, "phaseHistory": [{"phase": phase, "enteredAt": _iso(r.updated_at or r.created_at), "sendBacks": []}],
            "published": phase != "Planning",
        })

    # Pending gate requests (and past sign-offs) on releases
    from app.models.approval import ApprovalRequest, ApprovalStep
    rel_by_id = {r["id"]: r for r in ws["releases"]}
    for ar in q(ApprovalRequest).filter(ApprovalRequest.release_id.isnot(None)).order_by(ApprovalRequest.id).all():
        rel = rel_by_id.get(f"r-{ar.release_id}")
        if not rel:
            continue
        if ar.status == "Pending":
            rel["gate"] = {"requestedAt": _iso(ar.created_at), "requestedBy": uid.get(ar.requested_by, "")}
        for st in db.query(ApprovalStep).filter(ApprovalStep.request_id == ar.id, ApprovalStep.status.in_(("Approved", "Rejected"))).all():
            if st.role_name not in RACI:
                continue
            rel["signoffs"].append({"id": f"so-{st.id}", "from": rel["phase"], "to": ar.target_phase or rel["phase"], "role": st.role_name,
                                    "userId": uid.get(st.approver_id, ""), "at": _iso(st.decided_at or st.created_at),
                                    "outcome": "Approved" if st.status == "Approved" else "Sent back", "note": st.comment or ""})

    # Work items (+ comments and client conversation)
    from app.models.comment import Comment
    try:
        from app.models.portal import PortalMessage
    except Exception:  # pragma: no cover
        PortalMessage = None
    abbr = {p.id: re.sub(r"[^A-Z]", "", (p.name or "P").split()[0].upper())[:6] or "P" for p in projects}
    counters = {}
    for it in q(BacklogItem).order_by(BacklogItem.id).all():
        counters[it.project_id] = counters.get(it.project_id, 0) + 1
        comments = [{"id": f"cm-{c.id}", "userId": uid.get(c.user_id, ""), "at": _iso(c.created_at), "text": c.body}
                    for c in db.query(Comment).filter(Comment.item_id == it.id).all()]
        if PortalMessage is not None:
            for pm in db.query(PortalMessage).filter(PortalMessage.item_id == it.id).all():
                who = uid.get(pm.user_id) or (f"cu-{pm.client_user_id}" if pm.client_user_id else "")
                comments.append({"id": f"pm-{pm.id}", "userId": who, "at": _iso(pm.created_at), "text": pm.body, "toClient": True})
        acc = _js(it.acceptance_criteria, None)
        if not isinstance(acc, list):
            acc = [x.strip("-• ").strip() for x in (it.acceptance_criteria or "").splitlines() if x.strip()]
        status = {"In Progress": "In progress", "Blocked": "Blocked", "Done": "Done", "Completed": "Done"}.get(it.status, "Todo")
        item_type = it.item_type if it.item_type in ("Epic", "Feature", "Story", "Bug", "Chore") else "Feature"
        rv, av = {}, {}
        if it.req_validated_at:
            rv["po"] = {"by": uid.get(it.req_validated_by, ""), "at": _iso(it.req_validated_at)}
        if it.req_client_at:
            rv["client"] = {"by": it.req_client_by or "Client", "at": _iso(it.req_client_at)}
        if it.criteria_validated_at:
            av["po"] = {"by": uid.get(it.criteria_validated_by, ""), "at": _iso(it.criteria_validated_at)}
        if it.criteria_client_at:
            av["client"] = {"by": it.criteria_client_by or "Client", "at": _iso(it.criteria_client_at)}
        entry = {
            "id": f"i-{it.id}", "projectId": f"p-{it.project_id}", "code": f"{abbr.get(it.project_id, 'P')}-{counters[it.project_id]}",
            "type": item_type, "title": it.title, "description": it.description or "", "acceptance": acc,
            "phase": it.current_phase if it.current_phase in ITEM_PHASES else ("Ready for UAT" if it.current_phase in RELEASE_PHASES else "Requirements"),
            "status": status, "priority": it.priority if it.priority in ("Critical", "High", "Medium", "Low") else "Medium",
            "releaseId": rel_of_item.get(it.id), "ownerId": uid.get(it.assigned_to), "epicId": f"i-{it.parent_item_id}" if it.parent_item_id else None,
            "personaId": None, "kpiId": f"k-{it.kpi_id}" if it.kpi_id else None, "points": it.story_points,
            "tags": [], "dependsOn": [], "source": "Client request" if (it.source or "").lower().startswith("client") or it.requested_by_client_user_id else "Internal",
            "github": {"number": it.github_issue_number, "state": "closed" if (it.github_state or "") == "closed" else "open"} if it.github_issue_number else None,
            "comments": comments, "createdAt": _iso(it.created_at),
        }
        if rv:
            entry["reqValidation"] = rv
        if av:
            entry["acValidation"] = av
        if it.requirement_ready_override is not None:
            entry["readyOverride"] = bool(it.requirement_ready_override)
        ws["items"].append(entry)

    # KPIs, milestones, stakeholders, tasks, risks, decisions, demos, activity
    from app.models.kpi import KPI as Kpi
    for k in q(Kpi).all():
        ws["kpis"].append({"id": f"k-{k.id}", "projectId": f"p-{k.project_id}", "name": k.name, "unit": k.unit or "",
                           "current": float(k.current_value or 0), "target": float(k.target_value or 0),
                           "direction": "lower" if (k.direction or "").lower().startswith("lower") else "higher", "objectiveId": None})
    from app.models.milestone import Milestone
    from app.models.roadmap import Roadmap
    for m in q(Milestone).all():
        rm = db.query(Roadmap).filter(Roadmap.id == m.roadmap_id).first()
        if not rm:
            continue
        ws["milestones"].append({"id": f"m-{m.id}", "projectId": f"p-{rm.project_id}", "title": m.title, "date": _day(m.target_date),
                                 "done": (m.status or "") in ("Completed", "Done"), "baseline": _day(m.target_date), "published": True})
    from app.models.stakeholder import Stakeholder
    for s in q(Stakeholder).all():
        ws["stakeholders"].append({"id": f"s-{s.id}", "projectId": f"p-{s.project_id}", "name": s.name, "company": s.company or "",
                                   "role": s.role_name or "", "raci": "Consulted" if (s.raci_type or "").startswith("C") else "Informed", "email": s.email or ""})
    from app.models.user_task import UserTask
    for t in q(UserTask).all():
        ws["tasks"].append({"id": f"t-{t.id}", "title": t.title, "projectId": f"p-{t.project_id}" if t.project_id else None,
                            "assigneeId": uid.get(t.assigned_to, ""), "status": {"In Progress": "In progress", "Done": "Done", "Completed": "Done"}.get(t.status, "Pending"),
                            "priority": t.priority if t.priority in ("Critical", "High", "Medium", "Low") else "Medium", "due": _day(t.due_date)})
    from app.models.risk import Risk
    for r in q(Risk).all():
        ws["raid"].append({"id": f"rd-{r.id}", "projectId": f"p-{r.project_id}", "type": (r.kind or "Risk").title() if (r.kind or "Risk").title() in ("Risk", "Assumption", "Issue", "Dependency") else "Risk",
                           "title": r.title, "severity": r.severity if r.severity in ("Low", "Medium", "High", "Critical") else "Medium",
                           "probability": r.probability if r.probability in ("Rare", "Unlikely", "Possible", "Likely", "Almost certain") else "Possible",
                           "status": r.status if r.status in ("Open", "Mitigating", "Closed") else "Open", "ownerId": uid.get(r.owner_id),
                           "mitigation": r.mitigation or "", "raisedAt": _day(r.date_raised or r.created_at)})
    try:
        from app.models.decision_record import DecisionRecord
        for n, d in enumerate(q(DecisionRecord).order_by(DecisionRecord.id).all(), start=1):
            ws["decisions"].append({"id": f"d-{d.id}", "number": n, "projectId": f"p-{d.project_id}" if d.project_id else None,
                                    "title": d.title, "rationale": d.rationale or d.decision or "", "alternatives": _js(d.alternatives, []) or [],
                                    "decidedBy": uid.get(d.made_by, ""), "date": _day(d.made_at), "source": d.source if d.source in ("Manual", "Gate", "AI", "Client") else "Manual",
                                    "supersedes": f"d-{d.chained_from_id}" if d.chained_from_id else None, "supersededBy": None,
                                    "releaseId": f"r-{d.release_id}" if d.release_id else None})
    except Exception:  # pragma: no cover
        db.rollback()
    try:
        from app.models.portal import DemoRequest
        for dm in q(DemoRequest).all():
            ws["demos"].append({"id": f"dm-{dm.id}", "projectId": f"p-{dm.project_id}", "requestedBy": f"cu-{dm.client_user_id}" if dm.client_user_id else "",
                                "createdAt": _iso(dm.created_at), "scope": dm.scope, "releaseId": None, "itemIds": [],
                                "slots": [s[:16] for s in _js(dm.preferred_times, [])], "durationMin": 60, "format": "Online",
                                "status": {"Proposed": "New time proposed"}.get(dm.status, dm.status if dm.status in ("Requested", "Scheduled", "Done", "Cancelled") else "Requested"),
                                "scheduledAt": (_iso(dm.scheduled_at) or "")[:16] or None, "proposedAt": (_iso(dm.proposed_at) or "")[:16] or None,
                                "link": "", "history": [{"at": _iso(dm.created_at), "by": f"cu-{dm.client_user_id}" if dm.client_user_id else "", "text": "Requested a demo"}]})
    except Exception:  # pragma: no cover
        db.rollback()
    from app.models.activity_log import ActivityLog
    for a in q(ActivityLog).order_by(ActivityLog.id.desc()).limit(300).all():
        ws["activity"].append({"id": f"a-{a.id}", "at": _iso(a.created_at), "actorId": uid.get(a.user_id, ""),
                               "projectId": f"p-{a.project_id}" if a.project_id else None, "text": a.summary or a.action or ""})
    return ws


def build_platform_from_db(db: Session) -> dict:
    """Real tenants and platform admins; the frontend adds the design's plans and settings."""
    tenants = db.query(Tenant).order_by(Tenant.id).all()
    out_t, out_u = [], []
    for t in tenants:
        tid = platform_id(db, t)
        plan = (t.plan or "free").lower()
        out_t.append({
            "id": tid, "name": t.name, "slug": t.slug or tid, "status": {"suspended": "Suspended", "cancelled": "Cancelled", "trial": "Trial"}.get((t.status or "").lower(), "Active"),
            "planId": f"pl-{plan}" if plan in ("free", "team", "business", "enterprise") else "pl-team", "cycle": "Monthly",
            "renewalDate": None, "trialEndsAt": None, "billingRef": "", "billingNotes": "", "createdAt": _day(t.created_at),
            "lastActiveAt": date.today().isoformat(),
            "usage": {"users": 0, "projects": 0, "clients": 0, "releases": 0, "backlogItems": 0, "aiCalls": 0, "storageGb": 0, "portals": 0},
            "limitOverrides": {}, "featureOverrides": {},
            "branding": {"appName": t.name, "color": "#00463c", "hidePoweredBy": False, "logo": None},
            "integrations": {"githubOrg": None, "aiProvider": "Platform default", "aiModel": "Platform default", "emailFrom": "Platform default"},
            **({"demo": True} if tid == LIVE_TENANT else {"dbId": t.id}),
        })
    admins = []
    for u in db.query(User).filter(User.system_role == "super_admin").all():
        if db.query(TenantMembership).filter(TenantMembership.user_id == u.id).first():
            continue
        admins.append({"id": f"a-{u.id}", "name": u.name, "email": u.email, "password": "", "role": "Super admin",
                       "status": "Active" if u.is_active else "Deactivated", "lastActiveAt": None})
    return {"tenants": out_t, "users": out_u, "admins": admins, "audit": [], "apiKeys": [], "support": None}
