"""Emails for the design-built frontend, worked out from what changed in a save.

Comparing the workspace before and after a change set finds the moments people
must hear about, and sends each through the one email door (Brevo/Resend/SMTP):

- a gate is requested        → the gate-keeper (the project's holder of that gate role)
- a gate is decided          → whoever requested it
- a client approves / asks for changes on a UAT release → the project lead and the gate-keeper
- a client raises a request  → the project lead
- a client asks for a demo   → the project lead; a time is confirmed or proposed → the client
- a client's portal is switched on → the client's contact; a client login is added → that person
- a report is sent           → its recipients (people and email addresses)

No passwords are ever put in an email.
"""
from __future__ import annotations

import html
import logging

from app.config import settings

logger = logging.getLogger(__name__)

GATE_KEEPER = {"Planning": "Product Owner", "In Progress": "Tech Lead", "Testing": "QA Lead", "UAT": "Product Manager",
               "Pre-Release": "DevOps Lead", "Released": "DevOps Lead", "Post-Release": None}


def _by_id(lst) -> dict:
    return {x.get("id"): x for x in (lst or []) if isinstance(x, dict)}


def _email_of(users: dict, uid) -> str | None:
    u = users.get(uid)
    if not u or not u.get("active", True):
        return None
    return (u.get("email") or "").strip() or None


def _link(path: str) -> str:
    return f"{settings.app_url.rstrip('/')}{path}"


def events(old: dict, new: dict, actor_name: str = "") -> list[tuple[str, str, str]]:  # noqa: C901 — a flat list of rules
    """[(to, subject, text)] for one save."""
    out: list[tuple[str, str, str]] = []
    users = _by_id(new.get("users"))
    projects = _by_id(new.get("projects"))
    clients = _by_id(new.get("clients"))
    ws_name = (new.get("workspace") or {}).get("name") or "Obelion PMO"

    def send(to, subject, text):
        if to:
            out.append((to, subject, text))

    def lead_of(pid):
        p = projects.get(pid) or {}
        return _email_of(users, p.get("leadId"))

    def keeper_of(rel):
        role = GATE_KEEPER.get(rel.get("phase"))
        p = projects.get(rel.get("projectId")) or {}
        return role, _email_of(users, (p.get("roles") or {}).get(role)) if role else None

    # Gates
    old_rel = _by_id(old.get("releases"))
    for rid, r in _by_id(new.get("releases")).items():
        o = old_rel.get(rid) or {}
        pname = (projects.get(r.get("projectId")) or {}).get("name", "")
        link = _link(f"/projects/{r.get('projectId')}?tab=releases")
        if r.get("gate") and not o.get("gate"):
            role, to = keeper_of(r)
            send(to, f"Approval needed: {pname} v{r.get('version')} to leave {r.get('phase')}",
                 f"{actor_name or 'Someone'} asked you, as {role}, to approve {pname} v{r.get('version')} leaving {r.get('phase')}.\n\nReview the evidence and approve or send it back:\n{link}")
        new_signoffs = [s for s in (r.get("signoffs") or []) if s.get("id") not in {x.get("id") for x in (o.get("signoffs") or [])}]
        for s in new_signoffs:
            asked = (o.get("gate") or {}).get("requestedBy")
            to = _email_of(users, asked)
            if asked and asked == s.get("userId"):
                continue
            who = (users.get(s.get("userId")) or {}).get("name", "The gate-keeper")
            outcome = "approved" if s.get("outcome") == "Approved" else "sent back"
            send(to, f"{pname} v{r.get('version')}: gate {outcome}",
                 f"{who} ({s.get('role')}) {outcome} {pname} v{r.get('version')} ({s.get('from')} → {s.get('to')}).{(' Note: ' + s['note']) if s.get('note') else ''}\n\n{link}")

    # Client decisions on UAT releases (recorded as Client decisions)
    old_dec = _by_id(old.get("decisions"))
    for did, d in _by_id(new.get("decisions")).items():
        if did in old_dec or d.get("source") != "Client":
            continue
        pid = d.get("projectId")
        pname = (projects.get(pid) or {}).get("name", "")
        rel = _by_id(new.get("releases")).get(d.get("releaseId")) or {}
        tos = {lead_of(pid)}
        if rel:
            tos.add(keeper_of(rel)[1])
        for to in tos:
            send(to, f"{pname}: {d.get('title')}", f"{d.get('title')}.\n{d.get('rationale') or ''}\n\n{_link(f'/projects/{pid}?tab=releases')}")

    # Client requests
    old_items = _by_id(old.get("items"))
    for iid, it in _by_id(new.get("items")).items():
        if iid in old_items or it.get("source") != "Client request":
            continue
        pid = it.get("projectId")
        pname = (projects.get(pid) or {}).get("name", "")
        send(lead_of(pid), f"New client request on {pname}: {it.get('title')}",
             f"The client raised a request in the portal:\n\n{it.get('title')}\n{it.get('description') or ''}\n\n{_link(f'/projects/{pid}?tab=work')}")

    # Demos
    old_demos = _by_id(old.get("demos"))
    for did, dm in _by_id(new.get("demos")).items():
        o = old_demos.get(did)
        pid = dm.get("projectId")
        pname = (projects.get(pid) or {}).get("name", "")
        if o is None:
            send(lead_of(pid), f"Demo requested on {pname}", f"The client asked for a demo:\n\n{dm.get('scope')}\n\nPreferred times: {', '.join(dm.get('slots') or []) or 'not given'}\n\n{_link(f'/projects/{pid}?tab=releases')}")
        elif o.get("status") != dm.get("status") and dm.get("status") in ("Scheduled", "New time proposed"):
            when = dm.get("scheduledAt") if dm.get("status") == "Scheduled" else dm.get("proposedAt")
            verb = "is confirmed for" if dm.get("status") == "Scheduled" else "has a new proposed time:"
            send(_email_of(users, dm.get("requestedBy")), f"Your {pname} demo {('is confirmed' if dm.get('status') == 'Scheduled' else 'has a new proposed time')}",
                 f"Your demo for {pname} {verb} {(when or '').replace('T', ' ')}.\n\nOpen the client portal to see it:\n{_link('/portal')}")

    # Client portal switched on, and client logins added
    old_clients = _by_id(old.get("clients"))
    for cid, c in clients.items():
        was = ((old_clients.get(cid) or {}).get("portal") or {}).get("enabled")
        if (c.get("portal") or {}).get("enabled") and not was:
            send((c.get("contactEmail") or "").strip() or None, f"Your {ws_name} client portal is ready",
                 f"{('Hello ' + c['contactName'] + ',') if c.get('contactName') else 'Hello,'}\n\n{ws_name} opened a client portal for {c.get('name')}: project progress, releases waiting for your approval, requests, demos and reports.\n\nSign in with the account your project team set up for you:\n{_link('/login')}")
    old_users = _by_id(old.get("users"))
    for uid, u in users.items():
        if uid in old_users or u.get("role") != "Client" or not u.get("active", True):
            continue
        c = clients.get(u.get("clientId")) or {}
        send((u.get("email") or "").strip() or None, f"You have access to the {ws_name} client portal",
             f"{('Hello ' + u['name'] + ',') if u.get('name') else 'Hello,'}\n\nYou can now follow {c.get('name') or 'your'} projects with {ws_name}. Sign in with this email address and the password your project team gave you:\n{_link('/login')}")

    # Reports sent
    old_sent = _by_id(old.get("sentReports"))
    for sid, rep in _by_id(new.get("sentReports")).items():
        if sid in old_sent:
            continue
        subject = f"{rep.get('templateName') or 'Report'}: {rep.get('scopeLabel') or ''} · {(rep.get('period') or {}).get('label', '')}".strip(" ·:")
        text = "\n\n".join(x for x in [rep.get("message"), rep.get("narrative") or rep.get("body"), f"Open the report:\n{_link(f'/reports/sent/{sid}')}"] if x)
        for rc in rep.get("recipients") or []:
            to = _email_of(users, rc.get("id")) if rc.get("kind") == "user" else (rc.get("id") or "").strip()
            if to and "@" in to:
                if (users.get(rc.get("id")) or {}).get("role") == "Client":
                    text_c = text.replace(_link(f"/reports/sent/{sid}"), _link("/portal"))
                    send(to, subject, text_c)
                else:
                    send(to, subject, text)
    # One email per person per subject
    seen, unique = set(), []
    for m in out:
        key = (m[0].lower(), m[1])
        if key not in seen:
            seen.add(key)
            unique.append(m)
    return unique


def deliver(messages: list[tuple[str, str, str]], tenant_id: int | None = None) -> None:
    """Send the emails (run after the response, in the background)."""
    if not messages:
        return
    from app.database import SessionLocal
    from app.services.email import send_email

    db = SessionLocal()
    try:
        for to, subject, text in messages:
            body_html = "<div style=\"font-family:-apple-system,Segoe UI,Inter,sans-serif;font-size:14px;line-height:1.6;color:#1f1f1f\">" + \
                "<br>".join(html.escape(line) for line in text.splitlines()) + "</div>"
            try:
                send_email(db=db, tenant_id=tenant_id, to_email=to, subject=subject, body=text, html=body_html)
            except Exception as e:  # pragma: no cover — one bad address never stops the rest
                logger.warning("email to %s failed: %s", to, e)
    finally:
        db.close()
