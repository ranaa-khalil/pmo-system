"""Weekly brief service — audience-differentiated automated reporting.

generate_report assembles the SAME grounded data (build_context) for every
audience; the narrative shape varies by profile. The data_hash fingerprint
proves the numbers never differ — only relevance filtering. The send path is
approval-gated: nothing is emailed without the recipient's digest preference,
and every report is persisted as an AiInteraction kind=report.
"""
import hashlib
import json

from sqlalchemy.orm import Session

from app.models.ai_interaction import AiInteraction
from app.models.tenant import Tenant
from app.models.user import User
from app.services.copilot import build_context, summarize_context

# Audience profiles: the report shape per stakeholder role.
# Same data spine, different narrative — numbers never differ.
AUDIENCE_PROFILES = {
    "exec_weekly": {
        "label": "Executive weekly verdict",
        "sections": ["verdict", "what_changed", "risks", "decisions_needed"],
        "style": "one page, verdict up front, money/dates/risk, no phase jargon",
    },
    "pm_weekly": {
        "label": "PM operational weekly",
        "sections": ["gates_pending", "aging_items", "overdue_tasks", "needs_escalation"],
        "style": "operational, gate-aging and items to chase, template vocabulary",
    },
    "approver_gate": {
        "label": "Approver gate digest",
        "sections": ["waiting_on_me", "evidence_summary", "changed_since_last"],
        "style": "gate-only: what's waiting on me + evidence; no status noise",
    },
    "client": {
        "label": "Client status update",
        "sections": ["verdict", "progress", "upcoming", "risks"],
        "style": "client-facing, plain language, progress and next steps, no internal phase jargon",
    },
    "team_daily": {
        "label": "Team daily tasks",
        "sections": ["today_tasks", "sent_back", "blocked"],
        "style": "task-only: today's work, what was sent back, blockers",
    },
}

REPORT_SYSTEM_PROMPT = (
    "You write project reports. Answer only from the provided project data — "
    "never invent records. Match the requested audience shape exactly and keep "
    "the tone {style}. Reply ONLY with JSON using these keys: {sections}."
)


def _call_llm(system_prompt: str, user_prompt: str, tenant_config: dict | None = None, max_tokens: int = 1200) -> str:
    """Thin wrapper so tests can monkeypatch brief._call_llm."""
    from app.services.ai import _call_llm as _ai_call
    return _ai_call(system_prompt, user_prompt, max_tokens=max_tokens, json_mode=True, tenant_config=tenant_config)


def _data_fingerprint(ctx: dict) -> str:
    """Stable hash of the grounded data — identical across audiences."""
    canonical = json.dumps(ctx, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()[:16]


def generate_report(
    db: Session,
    tenant: Tenant,
    project,
    audience: str = "exec_weekly",
    user: User | None = None,
    tenant_config: dict | None = None,
) -> dict:
    """Generate a report for ONE audience from the SAME grounded data.

    Returns {audience, content, markdown, sections, data_hash, report_id}.
    """
    profile = AUDIENCE_PROFILES.get(audience)
    if not profile:
        raise ValueError(f"Unknown audience: {audience}. Known: {sorted(AUDIENCE_PROFILES)}")

    ctx = build_context(db, user, tenant, project_id=project.id)
    data_hash = _data_fingerprint(ctx)

    system = REPORT_SYSTEM_PROMPT.format(style=profile["style"], sections=", ".join(profile["sections"]))
    user_prompt = (
        f"PROJECT: {project.name}\n\n"
        f"PROJECT DATA:\n{summarize_context(ctx)}\n\n"
        f"Write the {profile['label']} using exactly these sections: "
        f"{', '.join(profile['sections'])}."
    )
    raw = _call_llm(system, user_prompt, tenant_config)
    from app.services.ai import _extract_json
    content = _extract_json(raw) or {}

    markdown = render_markdown(project, profile, content)
    sections = list(content.keys())

    interaction = AiInteraction(
        tenant_id=tenant.id,
        user_id=user.id if user else None,
        project_id=project.id,
        kind="report",
        question=f"{audience} report — week ending {__import__('datetime').date.today().isoformat()}",
        answer=json.dumps({"content": content, "audience": audience}),
        sources=json.dumps({"data_hash": data_hash, "sections": profile["sections"]}),
        status="generated",
    )
    db.add(interaction)
    db.commit()
    db.refresh(interaction)

    return {
        "audience": audience,
        "content": content,
        "markdown": markdown,
        "sections": sections,
        "data_hash": data_hash,
        "report_id": interaction.id,
    }


def render_snapshot_markdown(report: dict) -> str:
    """Markdown rendering of the deterministic status-report snapshot.

    The send path emails THIS, never json.dumps output: stakeholders get
    readable sections (backlog progress, releases, open risks, milestones)
    regardless of whether the send carried an edited Draft Desk draft or
    the deterministic snapshot.
    """
    project = report.get("project") or {}
    lines = [f"# Status report — {project.get('name', 'Project')}", ""]
    generated = report.get("generated_at")
    by = report.get("generated_by")
    meta = []
    if generated:
        meta.append(str(generated))
    if by:
        meta.append(f"by {by}")
    if meta:
        lines.append("*" + " · ".join(meta) + "*")
        lines.append("")

    backlog = report.get("backlog") or {}
    if backlog:
        lines.append("## Backlog progress")
        lines.append(
            f"- {backlog.get('done', 0)}/{backlog.get('total', 0)} items done "
            f"({backlog.get('progress', 0)}%)"
        )
        by_phase = backlog.get("by_phase") or {}
        if by_phase:
            lines.append("- By phase: " + ", ".join(f"{p} {n}" for p, n in by_phase.items()))
        lines.append("")

    releases = report.get("releases") or []
    if releases:
        lines.append("## Releases")
        for r in releases:
            name = f" — {r['name']}" if r.get("name") else ""
            lines.append(f"- {r.get('version', '')}{name} ({r.get('status', '')})")
        lines.append("")

    risks = report.get("open_risks") or []
    if risks:
        lines.append("## Open risks")
        for r in risks:
            lines.append(f"- {r.get('title', '')} ({r.get('severity', '')}, {r.get('status', '')})")
        lines.append("")

    milestones = report.get("milestones") or []
    if milestones:
        lines.append("## Milestones")
        for m in milestones:
            target = f", target {m['target_date']}" if m.get("target_date") else ""
            lines.append(f"- {m.get('title', '')}{target} ({m.get('status', '')})")
        lines.append("")

    return "\n".join(lines).strip()


# Degraded-fallback statuses: work the client-facing floor treats as shipped.
CLIENT_DONE_STATUSES = ("Done", "Approved")
# Internal statuses the evidence floor counts as still open at the gate.
EVIDENCE_OPEN_STATUSES = ("In Progress", "Blocked")


def _upcoming_milestones(db: Session, tenant: Tenant, project, limit: int = 6) -> list[dict]:
    """Milestones still ahead, target date first — the client floor's dates."""
    from app.models.milestone import Milestone
    from app.models.roadmap import Roadmap
    from app.services.scope import tenant_scoped

    rows = (
        tenant_scoped(db, Milestone, tenant.id)
        .join(Roadmap, Milestone.roadmap_id == Roadmap.id)
        .filter(Roadmap.project_id == project.id)
        .order_by(Milestone.target_date)
        .all()
    )
    out = []
    for m in rows:
        if not m.title or (m.status or "").lower() in ("done", "completed"):
            continue
        out.append({"title": m.title, "target_date": str(m.target_date) if m.target_date else None})
    return out[:limit]


def _client_progress_markdown(db: Session, tenant: Tenant, project) -> str:
    """Degraded fallback for the client audience: progress + upcoming only.

    The client profile (AUDIENCE_PROFILES) is plain language — no by-phase
    counts, no internal statuses. What shipped, what's in the works, and the
    dates ahead. Same tenant_scoped seam as the grounding bundles.
    """
    from app.models.backlog_item import BacklogItem
    from app.services.scope import tenant_scoped

    items = tenant_scoped(db, BacklogItem, tenant.id).filter(
        BacklogItem.project_id == project.id,
    ).order_by(BacklogItem.id).all()
    done_items = [i for i in items if i.status in CLIENT_DONE_STATUSES]
    in_flight = [i for i in items if i.status not in CLIENT_DONE_STATUSES]
    progress = round(len(done_items) / len(items) * 100) if items else 0

    lines = [f"# Client update — {project.name}", ""]
    lines.append(f"- {len(done_items)} of {len(items)} items complete ({progress}%)")
    if done_items:
        lines += ["", "## What shipped"]
        lines += [f"- {i.title}" for i in done_items[-8:]]
    if in_flight:
        lines += ["", "## In the works"]
        lines += [f"- {i.title}" for i in in_flight[:8]]
    milestones = _upcoming_milestones(db, tenant, project)
    if milestones:
        lines += ["", "## What's next"]
        for m in milestones:
            target = f", target {m['target_date']}" if m.get("target_date") else ""
            lines.append(f"- {m['title']}{target}")
    return "\n".join(lines).strip()


def _evidence_summary_markdown(db: Session, tenant: Tenant, project) -> str:
    """Degraded fallback for the approver_gate audience: the deterministic
    evidence summary.

    Mirrors evidence.draft_evidence's grounding without the LLM: what's
    waiting on sign-off + the gate's deliverables + the release's real
    backlog state. Gate-only — no status noise beyond the gate itself.
    """
    from app.models.approval import ApprovalRequest
    from app.models.backlog_item import BacklogItem
    from app.services.lifecycle import gate_deliverables, gate_roles
    from app.services.scope import tenant_scoped

    pending = tenant_scoped(db, ApprovalRequest, tenant.id).filter(
        ApprovalRequest.project_id == project.id,
        ApprovalRequest.status == "Pending",
    ).order_by(ApprovalRequest.id).all()
    items = tenant_scoped(db, BacklogItem, tenant.id).filter(
        BacklogItem.project_id == project.id,
    ).order_by(BacklogItem.id).all()
    open_items = [i for i in items if i.status in EVIDENCE_OPEN_STATUSES]

    lines = [f"# Gate evidence — {project.name}", ""]
    if pending:
        lines.append("## Awaiting sign-off")
        for a in pending:
            role = gate_roles(project.project_type).get(a.target_phase or "", "approver")
            lines.append(f"- {a.title} — {a.target_phase or 'phase unspecified'} (awaiting {role})")
            for d in gate_deliverables(project.project_type).get(a.target_phase or "", []):
                lines.append(f"  - {d}")
    else:
        lines.append("## No gate approvals pending")
    lines += ["", f"## Release backlog state ({len(items)} items, {len(open_items)} open)"]
    if items:
        lines += [f"- {i.title} [{i.item_type or 'Feature'}] — {i.current_phase}, {i.status}" for i in items[:20]]
    else:
        lines.append("(empty backlog)")
    return "\n".join(lines).strip()


def draft_report(
    db: Session,
    tenant: Tenant,
    project,
    audience: str,
    user: User | None = None,
    tenant_config: dict | None = None,
    fallback_markdown: str | None = None,
) -> dict:
    """Draft Desk draft for ONE audience — LLM narrative with a deterministic floor.

    Tries generate_report (the LLM path over the data spine). When the LLM is
    down, unconfigured or over quota the fallback is the deterministic
    snapshot rendered as markdown, flagged degraded — the Draft Desk never
    blocks on the LLM (FR-AI12: deterministic fallback for read-only
    surfaces, labeled "computed without narrative").
    """
    try:
        report = generate_report(
            db, tenant, project, audience=audience, user=user, tenant_config=tenant_config,
        )
    except Exception:  # noqa: BLE001 — the draft never blocks on the LLM
        report = None

    if report and report.get("sections"):
        report["degraded"] = False
        return report

    # LLM down / unconfigured / over quota → deterministic markdown draft.
    # Audience-aware: the client profile forbids internal jargon (no by-phase
    # counts, no internal statuses) and the approver gate profile is gate-only
    # — the generic snapshot would serve both the same internal numbers.
    data_hash = _data_fingerprint({"project_id": project.id, "audience": audience})
    generic = fallback_markdown or render_markdown(project, AUDIENCE_PROFILES[audience], {})
    markdown = generic
    if audience == "client":
        try:
            markdown = _client_progress_markdown(db, tenant, project)
        except Exception:  # noqa: BLE001 — the degraded floor never blocks
            markdown = generic
    elif audience == "approver_gate":
        try:
            markdown = _evidence_summary_markdown(db, tenant, project)
        except Exception:  # noqa: BLE001 — the degraded floor never blocks
            markdown = generic
    return {
        "audience": audience,
        "content": {},
        "markdown": markdown,
        "sections": [],
        "data_hash": data_hash,
        "report_id": None,
        "degraded": True,
    }


def render_markdown(project, profile: dict, content: dict) -> str:
    """Markdown rendering of a report — docx generation reuses these sections."""
    lines = [f"# {profile['label']} — {project.name}", ""]
    for section in profile["sections"]:
        value = content.get(section)
        if not value:
            continue
        lines.append(f"## {section.replace('_', ' ').title()}")
        if isinstance(value, list):
            lines.extend(f"- {item}" for item in value)
        else:
            lines.append(str(value))
        lines.append("")
    return "\n".join(lines).strip()


def send_report(
    db: Session,
    tenant: Tenant,
    report: dict,
    recipient: User,
    digest_preference: bool = False,
) -> dict:
    """Approval-gated send: nothing is emailed without the recipient's digest
    preference. The email is queued via email.py's send_email (never sent
    live here)."""
    if not digest_preference:
        return {
            "sent": False,
            "reason": "Recipient has no digest preference — reports are not sent without approval.",
        }

    body = report.get("markdown", "")
    html = f"<pre style=\"font-family:inherit;white-space:pre-wrap\">{body}</pre>"
    result = _queue_email(
        db=db,
        tenant=tenant,
        recipient=recipient,
        subject=f"[PMO] {AUDIENCE_PROFILES[report['audience']]['label']} — {report.get('project_name', '')}".strip(),
        body=body,
        html=html,
    )
    return {"sent": True, "queued": result}


def _queue_email(db=None, tenant=None, recipient=None, subject="", body="", html=""):
    """Thin wrapper so tests can monkeypatch brief._queue_email.

    Production wires this to app/services/email.send_email (Resend first,
    SMTP fallback — the retired email_service module's dispatch door is
    re-homed there, Rethink v2 Phase F3).
    """
    from app.services import email
    return email.send_email(
        db=db, tenant_id=tenant.id, to_email=recipient.email,
        subject=subject, body=body, html=html,
    )
