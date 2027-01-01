"""Server-side checks on a workspace change set, by role — the same rules the screens follow.

The screens already hide what a role can't do; this makes sure a change that
arrives anyway (an old tab, a hand-made request) is refused.

- Company Admin: everything.
- Staff (Project Manager, Team Member, Observer, or a custom role built on one):
  each part of the data belongs to an area (work, plan, releases, risks, decisions,
  reports, clients, users, settings) and needs "edit" there; work on a project
  needs access to that project. Approval gates are never limited by a role:
  release sign-offs and the decisions a gate records stay open to whoever holds
  the gate role on the project. People may always edit their own profile.
- Client: only what the portal does, on their own company's projects — raise
  requests and comment on them, validate requirements, ask for demos, approve or
  send back a UAT release, and mark the portal seen.
"""
from __future__ import annotations

BUILTIN = {
    "Company Admin": dict.fromkeys(["work", "plan", "releases", "risks", "decisions", "reports", "clients", "users", "settings"], "edit"),
    "Project Manager": {"work": "edit", "plan": "edit", "releases": "edit", "risks": "edit", "decisions": "edit", "reports": "view", "clients": "view", "users": "view", "settings": "none"},
    "Team Member": {"work": "edit", "plan": "view", "releases": "view", "risks": "edit", "decisions": "view", "reports": "view", "clients": "none", "users": "view", "settings": "none"},
    "Observer": {"work": "view", "plan": "view", "releases": "view", "risks": "view", "decisions": "view", "reports": "view", "clients": "none", "users": "view", "settings": "none"},
}
AREA_OF = {
    "items": "work", "tasks": "work", "stakeholders": "work",
    "kpis": "plan", "objectives": "plan", "milestones": "plan", "personas": "plan",
    "releases": "releases", "demos": "releases",
    "raid": "risks",
    "decisions": "decisions",
    "reportSettings": "reports", "reportTemplates": "reports", "portfolios": "reports", "reportSchedules": "reports",
    "clients": "clients",
    "users": "users",
    "workspace": "settings", "rules": "settings", "integrations": "settings", "customRoles": "settings",
}
# Anyone signed in may change these (their own activity trail, report views and sends).
FREE = {"activity", "reportPrefs", "sentReports", "reportSnapshots", "reports", "readNotificationsAt"}
SCOPED = {"items", "releases", "demos", "raid", "kpis", "objectives", "milestones", "personas", "stakeholders"}
PROFILE_FIELDS = {"name", "title", "department", "tone"}


def _keys(ops: dict) -> set:
    out = set()
    for part in ("set", "upsert", "remove", "order"):
        out |= set((ops.get(part) or {}).keys())
    return out


def _entries(ops: dict, key: str) -> list[dict]:
    return [e for e in (ops.get("upsert") or {}).get(key, []) if isinstance(e, dict)]


def _perms(data: dict, person: dict) -> dict:
    role = person.get("role")
    cr_id = person.get("customRoleId")
    if cr_id and role != "Company Admin":
        cr = next((r for r in data.get("customRoles") or [] if r.get("id") == cr_id and r.get("active", True)), None)
        if cr and isinstance(cr.get("perms"), dict):
            return {**BUILTIN.get(cr.get("base") or role, BUILTIN["Observer"]), **cr["perms"]}
    return BUILTIN.get(role, BUILTIN["Observer"])


def _project_ids_for(data: dict, person: dict) -> set:
    pid = person.get("id")
    out = set()
    portfolio = set(person.get("portfolioClientIds") or [])
    for p in data.get("projects") or []:
        if pid in (p.get("members") or {}) or p.get("leadId") == pid or p.get("clientId") in portfolio or pid in (p.get("roles") or {}).values():
            out.add(p.get("id"))
    return out


def check(data: dict, ops: dict, person: dict | None) -> str | None:
    """None when allowed, else a short reason. person=None is a platform admin (always allowed)."""
    if person is None or person.get("role") == "Company Admin":
        return None
    keys = _keys(ops) - {"currentUserId", "version"}
    if person.get("role") == "Client":
        return _check_client(data, ops, person, keys)
    perms = _perms(data, person)
    mine = _project_ids_for(data, person)
    old = {k: {x.get("id"): x for x in data.get(k) or [] if isinstance(x, dict)} for k in keys if isinstance(data.get(k), list)}

    for key in keys:
        if key in FREE:
            continue
        if key == "users":
            for e in _entries(ops, "users"):
                before = old.get("users", {}).get(e.get("id"))
                own = e.get("id") == person.get("id") and before and all(e.get(f) == before.get(f) for f in e if f not in PROFILE_FIELDS and f != "password")
                if not own and perms.get("users") != "edit":
                    return "Only a Company Admin can add users or change their access."
            if (ops.get("remove") or {}).get("users") and perms.get("users") != "edit":
                return "Only a Company Admin can remove users."
            continue
        if key == "projects":
            for e in _entries(ops, "projects"):
                before = old.get("projects", {}).get(e.get("id"))
                if before is None:
                    if person.get("role") != "Project Manager" or perms.get("work") != "edit":
                        return "Your role can't create projects."
                elif e.get("id") not in mine or perms.get("work") != "edit":
                    return "You don't have access to change this project."
            if (ops.get("remove") or {}).get("projects"):
                return "Only a Company Admin can delete projects."
            continue
        area = AREA_OF.get(key)
        if area is None:
            continue
        if key == "integrations" and _only_usage_counter(data, ops):
            continue
        gate_only = key in ("releases", "decisions") and _only_gate_changes(data, ops, key)
        if perms.get(area) != "edit" and not gate_only:
            return f"Your role ({person.get('role')}) doesn't include changing {area}."
        if key in SCOPED:
            for e in _entries(ops, key):
                before = old.get(key, {}).get(e.get("id"))
                pids = {e.get("projectId"), (before or {}).get("projectId")} - {None}
                if pids - mine:
                    return "You don't have access to that project."
            for rid in (ops.get("remove") or {}).get(key, []):
                before = old.get(key, {}).get(rid)
                if before and before.get("projectId") not in mine:
                    return "You don't have access to that project."
    return None


def _only_usage_counter(data: dict, ops: dict) -> bool:
    """Using Copilot counts AI calls in integrations.ai.used; that isn't a settings change."""
    new = (ops.get("set") or {}).get("integrations")
    if not isinstance(new, dict):
        return False
    if "integrations" not in data:
        return True  # first save of the design's defaults (only the counter moved in the browser)
    old = data.get("integrations") or {}
    strip = lambda v: {**v, "ai": {k: x for k, x in (v.get("ai") or {}).items() if k != "used"}}  # noqa: E731
    return strip(new) == strip(old)


def _only_gate_changes(data: dict, ops: dict, key: str) -> bool:
    """Release and decision changes a gate makes: request, evidence, sign-off, phase move, gate decisions."""
    if (ops.get("remove") or {}).get(key) or (ops.get("set") or {}).get(key):
        return False
    if key == "decisions":
        return all(e.get("source") in ("Gate", "Client") for e in _entries(ops, key))
    gate_fields = {"gate", "evidence", "signoffs", "phase", "phaseHistory", "published"}
    old = {x.get("id"): x for x in data.get("releases") or []}
    for e in _entries(ops, "releases"):
        before = old.get(e.get("id"))
        if before is None:
            return False
        changed = {f for f in set(e) | set(before) if f != "_index" and e.get(f) != before.get(f)}
        if changed - gate_fields:
            return False
    return True


def _check_client(data: dict, ops: dict, person: dict, keys: set) -> str | None:
    client_id = person.get("clientId")
    theirs = {p.get("id") for p in data.get("projects") or [] if p.get("clientId") == client_id}
    allowed = {"items", "demos", "releases", "decisions", "activity", "clients", "readNotificationsAt", "reportPrefs"}
    if keys - allowed:
        return "The client portal can't change that."
    if any((ops.get(p) or {}).get(k) for p in ("remove", "set") for k in ("items", "demos", "releases", "decisions", "clients")):
        return "The client portal can't change that."
    for key in ("items", "demos", "releases", "decisions"):
        for e in _entries(ops, key):
            if key == "decisions":
                if e.get("source") != "Client" or e.get("projectId") not in theirs:
                    return "The client portal can't change that."
            elif e.get("projectId") not in theirs:
                return "That project isn't shared with you."
    for e in _entries(ops, "clients"):
        if e.get("id") != client_id:
            return "The client portal can't change that."
        before = next((c for c in data.get("clients") or [] if c.get("id") == client_id), {})
        if {f for f in set(e) | set(before) if f != "portal" and e.get(f) != before.get(f)}:
            return "The client portal can't change that."
        if {k for k in set(e.get("portal") or {}) | set(before.get("portal") or {}) if k != "lastSeen" and (e.get("portal") or {}).get(k) != (before.get("portal") or {}).get(k)}:
            return "The client portal can't change that."
    return None
