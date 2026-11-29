"""AI router — LLM-powered suggestions for vision, features, and field filling."""

import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user, oauth2_scheme
from app.models.ai_interaction import AiInteraction
from app.models.backlog_item import BacklogItem
from app.models.project import Project
from app.models.project_vision import ProjectVision
from app.models.tenant import Tenant
from app.models.user import User
from app.models.user_persona import UserPersona
from app.services import grounding
from app.services.ai import (
    fill_field,
    suggest_features,
    suggest_vision_improvements,
)
from app.services.scope import tenant_scoped
from app.services.settings_service import (
    SETTING_AI_API_KEY,
    SETTING_AI_BASE_URL,
    SETTING_AI_MODEL,
    get_ai_config,
    set_setting,
)
from app.services.tenant import get_current_tenant, require_tenant_role

router = APIRouter(prefix="/api/ai", tags=["ai"])


class VisionSuggestionRequest(BaseModel):
    project_id: int


class FeatureSuggestionRequest(BaseModel):
    project_id: int


class FillFieldRequest(BaseModel):
    item_id: int
    field_name: str
    field_context: str = ""


class AIConfigRequest(BaseModel):
    api_key: str = ""
    base_url: str = ""
    model: str = ""


@router.get("/status")
def ai_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Check if AI is configured for this tenant."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")

    config = get_ai_config(db, current_tenant.id)
    return {
        "configured": bool(config["api_key"]),
        "base_url": config["base_url"],
        "model": config["model"],
    }


@router.get("/predictive-flags")
def get_predictive_flags(
    project_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Predictive KPI flags (P3): off-target + deteriorating-trend warnings.

    Derived on read from KPI values + KpiHistory — template-aware kind
    (drift for AI, spend for marketing, capacity for operations). Scoped to
    the user's assigned projects (or one project with ?project_id=).
    """
    from app.services import predictive
    from app.services.copilot import _assigned_project_ids

    if project_id is not None:
        from app.models.project import Project
        project = tenant_scoped(db, Project, current_tenant.id).filter(
            Project.id == project_id,
        ).first()
        if not project:
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="Project not found")
        proj_ids = [project.id]
    else:
        proj_ids = _assigned_project_ids(db, current_user, current_tenant)

    flags = predictive.predictive_flags(db, current_tenant, proj_ids)
    return {"flags": flags, "count": len(flags)}


@router.put("/config")
def update_ai_config(
    req: AIConfigRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
    _user: User = Depends(require_tenant_role("owner", "admin")),
):
    """Update AI configuration for this tenant (owner/admin only)."""
    if req.api_key:
        set_setting(db, current_tenant.id, SETTING_AI_API_KEY, req.api_key)
    if req.base_url:
        set_setting(db, current_tenant.id, SETTING_AI_BASE_URL, req.base_url)
    if req.model:
        set_setting(db, current_tenant.id, SETTING_AI_MODEL, req.model)
    db.commit()

    config = get_ai_config(db, current_tenant.id)
    return {
        "configured": bool(config["api_key"]),
        "base_url": config["base_url"],
        "model": config["model"],
        "message": "AI configuration updated.",
    }


@router.post("/suggest-vision")
def ai_suggest_vision(
    req: VisionSuggestionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Suggest improvements to a project's vision statement."""
    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == req.project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")

    vision = tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == req.project_id).first()

    try:
        return suggest_vision_improvements(
            project_name=project.name,
            project_description=project.description or "",
            current_vision=vision.statement if vision else "",
            objectives=vision.strategic_objectives if vision else "",
            tenant_config=tenant_config,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


@router.post("/suggest-features")
def ai_suggest_features(
    req: FeatureSuggestionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Suggest epics and features for a project."""
    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == req.project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")

    vision = tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == req.project_id).first()
    items = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.project_id == req.project_id).all()

    existing_epics = list(set(i.epic for i in items if i.epic))
    existing_features = [i.title for i in items if i.item_type != "Epic"]

    personas = tenant_scoped(db, UserPersona, current_tenant.id).filter(UserPersona.project_id == req.project_id).all()
    persona_list = [{"name": p.name, "role": p.role or ""} for p in personas]

    try:
        return suggest_features(
            project_name=project.name,
            project_description=project.description or "",
            vision=vision.statement if vision else "",
            existing_epics=existing_epics,
            existing_features=existing_features,
            personas=persona_list,
            tenant_config=tenant_config,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


@router.post("/fill-field")
def ai_fill_field(
    req: FillFieldRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Fill an empty field on a backlog item using AI."""
    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    item = tenant_scoped(db, BacklogItem, current_tenant.id).filter(BacklogItem.id == req.item_id).first()
    if not item:
        raise HTTPException(404, "Backlog item not found")

    project = tenant_scoped(db, Project, current_tenant.id).filter(Project.id == item.project_id).first()
    vision = tenant_scoped(db, ProjectVision, current_tenant.id).filter(ProjectVision.project_id == item.project_id).first()

    try:
        return fill_field(
            item_title=item.title,
            item_type=item.item_type or "",
            field_name=req.field_name,
            field_context=req.field_context,
            project_name=project.name if project else "",
            vision=vision.statement if vision else "",
            existing_description=item.description or "",
            tenant_config=tenant_config,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


# ── PMO Copilot: grounded chat + action proposals ────────────────────────

class CopilotChatRequest(BaseModel):
    question: str
    project_id: int | None = None
    history: list[dict] | None = None
    # Rethink slice 2: optional intent override — auto (default) lets the
    # server's rules-first router pick fast vs reasoned; "lookup" forces the
    # deterministic fast path; "reasoned" forces the LLM writer.
    mode: str = "auto"


class CopilotProposeRequest(BaseModel):
    intent: str
    project_id: int | None = None
    operations: list[dict] | None = None


@router.post("/copilot/chat")
def copilot_chat_endpoint(
    req: CopilotChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Grounded, read-only Q&A over the user's data. Sources returned with every answer."""
    from app.services import copilot as copilot_service
    from app.services.plan_enforcement import has_feature, require_feature

    # Mode resolves FIRST so the Free-plan carve-out can key on it: the
    # deterministic fast path (copilot_lookup) costs ZERO LLM tokens, so
    # cheap plans get generous free lookups under a bounded daily budget
    # (require_lookup_budget) instead of the ai_assistant feature gate.
    try:
        mode = copilot_service.resolve_mode(req.question, req.mode)
    except ValueError as e:
        raise HTTPException(400, str(e))

    tenant_config = get_ai_config(db, current_tenant.id)

    if mode == "lookup" and not has_feature(current_tenant.plan, "ai_assistant"):
        from app.services.plan_enforcement import require_lookup_budget
        require_lookup_budget(current_tenant.id)
        return copilot_service.copilot_lookup(
            db, current_user, current_tenant, req.question,
            project_id=req.project_id, forced=(req.mode == "lookup"),
        )

    require_feature(current_tenant.plan, "ai_assistant")
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    try:
        return copilot_service.copilot_chat(
            db, current_user, current_tenant, req.question, tenant_config,
            project_id=req.project_id,
            history=req.history,
            mode=req.mode,
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        import logging
        import traceback
        logging.getLogger("pmo.ai").error(
            "copilot_chat failed: %s: %s\n%s", type(e).__name__, e, traceback.format_exc()
        )
        raise HTTPException(502, f"AI request failed: {str(e)}")


async def _stream_request_ctx(
    request: Request,
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> tuple[Session, User, Tenant]:
    """ONE async dependency replacing the sync auth trio for the SSE stream.

    The sync deps (get_db + get_current_user + get_current_tenant) each run
    in the AnyIO threadpool: under heavy concurrency their connection-pool
    checkouts pin every worker token while their sessions hold pool
    connections, and the two waits deadlock against each other for the full
    30s pool timeout (measured under 120 concurrent streams: limiter 40/40
    borrowed + pool 30/30 checked out — every sync endpoint in the app
    wedged). This dependency runs the SAME functions in ONE short blocking
    call on the dedicated DB executor (llm.run_db_thread): no AnyIO token is
    ever held while waiting for a pool connection, and no connection holder
    ever waits for a token — the deadlock is structurally impossible.
    """
    from app.services.llm import run_db_thread
    from app.services.tenant import resolve_tenant_for_user

    def _load():
        # The connection is checked out (on the first query) and released
        # inside one blocking call on the DB executor — never across a
        # threadpool-token wait.
        user = get_current_user(token, db)
        tenant = resolve_tenant_for_user(db, user, request=request)
        # Force-load the ids the endpoint and the stream read first:
        # resolve_tenant_for_user may commit (lazy tenant pinning), which
        # expires loaded attributes.
        _ = user.id, tenant.id
        return user, tenant

    current_user, current_tenant = await run_db_thread(_load)
    return db, current_user, current_tenant


@router.post("/copilot/chat/stream")
async def copilot_chat_stream_endpoint(
    req: CopilotChatRequest,
    auth: tuple[Session, User, Tenant] = Depends(_stream_request_ctx),
):
    """SSE stream of the grounded Q&A (Rethink phase 3) — ASYNC (the SSE
    scaling fix): an open stream runs on the event loop and holds NO
    threadpool thread and NO request-scoped DB session.

    Fast path / lookup mode: 200 JSON immediately — the path is instant, no
    SSE (the client renders it identically to the non-streaming contract).
    Reasoned path: text/event-stream — token events as the writer generates,
    a tool event per tool round, then ONE terminal event (final | degraded)
    carrying the full structured payload (mode, bundles_used, tools_used,
    degraded, references) so the client finishes identically to the
    non-streaming contract. A mid-stream LLM failure emits the degraded
    digest — never a broken half answer.

    Session handling: grounding bundles + the scope resolve BEFORE the
    response starts (on the request session, off the event loop); the session
    is then released, and the generator reopens a SHORT-LIVED session only
    for a tool round / the terminal persist."""
    db, current_user, current_tenant = auth
    from app.services import copilot as copilot_service
    from app.services.llm import enforce_ai_quota
    from app.services.plan_enforcement import require_feature

    require_feature(current_tenant.plan, "ai_assistant")

    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    # The quota gate runs BEFORE the stream starts: a 403 is a deliberate
    # hard stop with clean status semantics, not a mid-stream break.
    enforce_ai_quota(tenant_config)

    try:
        mode = copilot_service.resolve_mode(req.question, req.mode)
    except ValueError as e:
        raise HTTPException(400, str(e))

    if mode == "lookup":
        # Fast path is instant — plain 200 JSON, no SSE. The sync DB work
        # stays off the event loop. asyncio.to_thread (the default executor)
        # on purpose: an AnyIO worker token held while a request waits on a
        # full connection pool would deadlock the pool against the threadpool
        # (see _prefetch below).
        def _lookup():
            proj_ids = grounding.resolve_project_ids(
                db, current_user, current_tenant, req.project_id)
            return copilot_service.copilot_lookup(
                db, current_user, current_tenant, req.question,
                project_id=req.project_id, proj_ids=proj_ids,
                forced=(req.mode == "lookup"),
            )

        return JSONResponse(status_code=200, content=await asyncio.to_thread(_lookup))

    def _prefetch():
        # Grounding is fetched BEFORE the response starts. Force-load the ids
        # the generator reads first: resolve_tenant_for_user may commit (lazy
        # tenant pinning) and expire loaded attrs — a detached expired
        # attribute would otherwise raise mid-stream.
        user_id, tenant_id = current_user.id, current_tenant.id
        assert user_id is not None and tenant_id is not None
        proj_ids = grounding.resolve_project_ids(
            db, current_user, current_tenant, req.project_id)
        bundles, ctx = copilot_service.prepare_grounding(
            db, current_user, current_tenant, req.question, proj_ids,
            project_id=req.project_id,
        )
        return proj_ids, bundles, ctx

    # asyncio.to_thread — the loop's DEFAULT executor, NOT the AnyIO
    # threadpool: the sync auth dependencies hold an AnyIO worker token while
    # a queued request waits on the connection pool, so running the prefetch
    # on that same pool would deadlock (workers wait for connections while
    # connections wait for a free worker to release them). The default
    # executor is independent, so the prefetch always runs and releases.
    proj_ids, bundles, ctx = await asyncio.to_thread(_prefetch)
    # The request session is released before the stream starts: no pooled
    # connection is held for the stream's duration (the generator's per-round
    # sessions are separate and short-lived).
    db.close()

    return StreamingResponse(
        copilot_service.copilot_chat_stream(
            current_user, current_tenant, req.question, tenant_config,
            bundles=bundles, ctx=ctx, proj_ids=proj_ids,
            project_id=req.project_id, history=req.history,
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/copilot/propose")
def copilot_propose_endpoint(
    req: CopilotProposeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Draft a write proposal. Executes nothing until confirmed."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")

    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"] and not req.operations:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    from app.services import copilot as copilot_service
    try:
        return copilot_service.copilot_propose(
            db, current_user, current_tenant, req.intent,
            operations=req.operations, tenant_config=tenant_config,
            project_id=req.project_id,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


@router.post("/copilot/proposals/{proposal_id}/confirm")
def copilot_confirm_endpoint(
    proposal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Execute a pending proposal as the user. Every op re-checks the user's rights."""
    from app.services import copilot as copilot_service
    result = copilot_service.confirm_proposal(db, current_user, current_tenant, proposal_id)
    if "error" in result:
        raise HTTPException(result["status"], result["error"])
    return result


@router.post("/copilot/proposals/{proposal_id}/reject")
def copilot_reject_endpoint(
    proposal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Reject a pending proposal without executing anything."""
    from app.services import copilot as copilot_service
    result = copilot_service.reject_proposal(db, current_user, current_tenant, proposal_id)
    if "error" in result:
        raise HTTPException(result["status"], result["error"])
    return result


# ── Today Brief narrative (Rethink MVP #3) ────────────────────────────────
# build_today computes the needs-you aggregate + verdict DETERMINISTICALLY;
# the LLM only narrates (3 sentences: verdict, what moved, what's at risk).
# LLM down, unconfigured or over quota → degraded=true and the client renders
# the deterministic card alone (the one-call intake verbatim-fallback house
# pattern: the LLM never blocks a user flow).


@router.post("/today-brief/narrative")
def today_brief_narrative_endpoint(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """ONE AI narrative call over the deterministic needs-you aggregate.

    Deterministic floor: verdict + lines always come from build_today; the
    narrative is additive and degrades to "" (the card alone) whenever the
    LLM is unavailable."""
    from app.services.llm import FALLBACK_TEXT
    from app.services.plan_enforcement import require_feature
    from app.services.today import build_today

    require_feature(current_tenant.plan, "ai_assistant")

    today = build_today(db, current_tenant, current_user)
    briefing = today.get("briefing") or {}
    verdict = briefing.get("verdict", "on_track")
    lines = briefing.get("lines", [])
    counts = today.get("counts", {})

    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        return {
            "narrative": "",
            "verdict": verdict,
            "lines": lines,
            "degraded": True,
            "needs_you_count": today.get("total_needs_you", 0),
        }

    system = (
        "You write a 3-sentence daily brief for a project manager. Sentence 1: "
        "the verdict (on track / needs attention / at risk) with the counts. "
        "Sentence 2: what needs them most — the top of the list. Sentence 3: "
        "what is at risk if it is not worked today. Answer only from the "
        "provided data — never invent records. Plain prose, no markdown, no "
        "lists, exactly 3 sentences."
    )
    rows = today.get("needs_you") or []
    row_lines = "\n".join(
        f"- {r['title']} ({r['project']}) — {r['why']}" for r in rows[:8]
    ) or "- nothing needs you"
    user_prompt = (
        f"TODAY'S AGGREGATE: verdict={verdict}, "
        f"{today.get('total_needs_you', 0)} things need the user "
        f"(approvals {counts.get('approval', 0)}, blocked {counts.get('blocked', 0)}, "
        f"overdue {counts.get('overdue', 0)}).\n"
        f"TOP OF THE LIST:\n{row_lines}"
    )

    from app.services.ai import _call_llm as ai_call
    from app.services.copilot import BRIEFING_FEATURE
    try:
        # Per-capability metering: the narrative burn is labeled
        # copilot.briefing (distinct from the copilot.reasoned chat writer).
        narrative = (ai_call(system, user_prompt, tenant_config=tenant_config, max_tokens=200, feature=BRIEFING_FEATURE) or "").strip()
    except HTTPException:
        # Quota exceeded (403 at the ONE door) → the deterministic card alone
        narrative = ""
    degraded = not narrative or narrative == FALLBACK_TEXT or "AI service unavailable" in narrative

    if narrative and not degraded:
        db.add(AiInteraction(
            tenant_id=current_tenant.id,
            user_id=current_user.id,
            kind="today_brief",
            question="today narrative",
            answer=narrative,
            sources=json.dumps({"verdict": verdict, "counts": counts}),
            status="generated",
        ))
        db.commit()

    return {
        "narrative": "" if degraded else narrative,
        "verdict": verdict,
        "lines": lines,
        "degraded": degraded,
        "needs_you_count": today.get("total_needs_you", 0),
    }


# ── Conversational project intake ────────────────────────────────────────

class IntakeStructureRequest(BaseModel):
    kickoff: str
    project_id: int | None = None
    project_name: str | None = None


class IntakeVerdictRequest(BaseModel):
    title: str
    description: str = ""
    project_id: int | None = None


class IntakeApplyRequest(BaseModel):
    draft: dict | None = None
    draft_id: int | None = None
    project_id: int | None = None


class IntakeCaptureRequest(BaseModel):
    notes: str
    source: str = "meeting"
    project_id: int | None = None


def _intake_project(db: Session, current_tenant: Tenant, project_id: int | None) -> Project | None:
    """Resolve the intake target project inside the current tenant."""
    if project_id is None:
        return None
    return tenant_scoped(db, Project, current_tenant.id).filter(
        Project.id == project_id,
    ).first()


@router.post("/intake/structure")
def intake_structure_endpoint(
    req: IntakeStructureRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Kickoff text → structured draft (epics, features, personas, KPIs). No writes."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")

    if not req.kickoff or not req.kickoff.strip():
        raise HTTPException(400, "Kickoff text is required.")

    project = _intake_project(db, current_tenant, req.project_id)
    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    from app.services import intake as intake_service
    try:
        return intake_service.structure_intake(
            db, current_user, current_tenant, req.kickoff,
            project_name=req.project_name or (project.name if project else ""),
            tenant_config=tenant_config,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


@router.post("/intake/verdict")
def intake_verdict_endpoint(
    req: IntakeVerdictRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Feature verdict: exists / fits an epic / new — with sibling duplicate check."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")

    project = _intake_project(db, current_tenant, req.project_id)
    if not project:
        raise HTTPException(400, "A valid project_id is required for a feature verdict.")
    if not req.title or not req.title.strip():
        raise HTTPException(400, "Feature title is required.")

    tenant_config = get_ai_config(db, current_tenant.id)
    if not tenant_config["api_key"]:
        raise HTTPException(400, "AI is not configured. Set the API key in Settings.")

    from app.services import intake as intake_service
    try:
        return intake_service.feature_verdict(
            db, current_tenant, project, req.title.strip(), req.description,
            tenant_config=tenant_config,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)}")


@router.post("/intake/apply")
def intake_apply_endpoint(
    req: IntakeApplyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """THE ONLY intake write path. Applies a reviewed draft to the project."""
    project = _intake_project(db, current_tenant, req.project_id)
    if not project:
        raise HTTPException(400, "A valid project_id is required to apply intake.")

    draft = req.draft
    if draft is None and req.draft_id is not None:
        row = tenant_scoped(db, AiInteraction, current_tenant.id).filter(
            AiInteraction.id == req.draft_id,
            AiInteraction.user_id == current_user.id,
            AiInteraction.kind == "intake_draft",
        ).first()
        if not row:
            raise HTTPException(409, "Draft not found in this tenant — it may belong to another tenant or user.")
        try:
            draft = json.loads(row.answer or "{}")
        except ValueError:
            raise HTTPException(409, "Draft content is invalid.")
        draft["draft_id"] = row.id

    if not draft or not isinstance(draft, dict):
        raise HTTPException(400, "A draft (inline or by draft_id) is required.")

    from app.services import intake as intake_service
    try:
        result = intake_service.apply_intake(db, current_user, current_tenant, project, draft)
    except Exception as e:
        raise HTTPException(502, f"Intake apply failed: {str(e)}")
    return result


@router.post("/intake/capture")
def intake_capture_endpoint(
    req: IntakeCaptureRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Capture ongoing notes (meetings, chats) as source-anchored records."""
    if not req.notes or not req.notes.strip():
        raise HTTPException(400, "Notes are required.")
    project = _intake_project(db, current_tenant, req.project_id)

    from app.services import intake as intake_service
    interaction = intake_service.capture_ongoing(
        db, current_user, current_tenant,
        project or _fallback_project(db, current_tenant),
        req.notes.strip(), source=req.source,
    )
    return {"capture_id": interaction.id, "status": "captured"}


# ── ONE-CALL intake (Slice 3b — the capture box) ─────────────────────────

class IntakeOneCallRequest(BaseModel):
    notes: str
    source: str = "capture box"
    project_id: int | None = None
    destination: str = "work_item"  # work_item | my_task


class IntakeConfirmOneCallRequest(BaseModel):
    draft_id: int
    keys: list[str] | None = None
    project_id: int | None = None
    destination: str = "work_item"


class IntakeDismissRequest(BaseModel):
    draft_id: int


_INTAKE_ERROR_STATUS = {
    "draft_not_found": (404, "Draft not found in this tenant — it may belong to another tenant or user."),
    "draft_invalid": (409, "Draft content is invalid."),
}


@router.post("/intake")
def intake_one_call_endpoint(
    req: IntakeOneCallRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """ONE collapsed intake call: capture → structure → verdict → apply-prep.

    Internally runs the 4-call chain (the old /intake/* endpoints stay for the
    Copilot flow) and returns ONE Confirm payload: draft items + dedupe
    warnings + source tag. The LLM never blocks the capture — unavailable,
    slow or erroring falls back to the line saved VERBATIM as a
    Requirements-phase draft flagged needs structuring. A line with no project
    lands in the tenant parking lot (project_id null). Nothing executes before
    the human Confirm tap (POST /api/ai/intake/confirm)."""
    if not req.notes or not req.notes.strip():
        raise HTTPException(400, "Capture text is required.")
    project = _intake_project(db, current_tenant, req.project_id)
    tenant_config = get_ai_config(db, current_tenant.id)

    from app.services import intake as intake_service
    try:
        return intake_service.one_call_intake(
            db, current_user, current_tenant, req.notes.strip(),
            source=req.source or "capture box",
            project=project,
            destination=req.destination or "work_item",
            tenant_config=tenant_config,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/intake/confirm")
def intake_confirm_endpoint(
    req: IntakeConfirmOneCallRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Confirm the checked capture-box drafts — the human tap that lands them
    in Requirements (parking-lot drafts need a filed project first)."""
    project = _intake_project(db, current_tenant, req.project_id)
    from app.services import intake as intake_service
    try:
        return intake_service.confirm_intake(
            db, current_user, current_tenant, req.draft_id,
            keys=req.keys, project=project,
            destination=req.destination or "work_item",
        )
    except LookupError as e:
        code, detail = _INTAKE_ERROR_STATUS.get(str(e), (404, str(e)))
        raise HTTPException(code, detail)
    except ValueError as e:
        if str(e) == "draft_already_applied":
            raise HTTPException(409, "This capture draft was already applied.")
        if str(e) == "project_required":
            raise HTTPException(
                400,
                "Pick a project to file it — parking-lot items need a project before they land in Requirements.",
            )
        raise HTTPException(400, str(e))


@router.post("/intake/dismiss")
def intake_dismiss_endpoint(
    req: IntakeDismissRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Dismiss a capture-box draft — marks it rejected, nothing executes."""
    from app.services import intake as intake_service
    try:
        return intake_service.dismiss_intake(db, current_user, current_tenant, req.draft_id)
    except LookupError:
        raise HTTPException(404, "Draft not found in this tenant — it may belong to another tenant or user.")


# ── Interview engine (guided Q&A for create flows) ───────────────────────

class InterviewStartRequest(BaseModel):
    flow: str = "project"
    project_id: int | None = None


class InterviewAnswerRequest(BaseModel):
    question_id: str
    answer: str = ""


class InterviewSkipRequest(BaseModel):
    question_id: str


class InterviewApplyRequest(BaseModel):
    edits: dict | None = None


def _interview_error(result: dict):
    if "error" in result:
        raise HTTPException(result.get("status", 400), result["error"])
    return result


@router.post("/interview/{flow}/start")
def interview_start_endpoint(
    flow: str,
    req: InterviewStartRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Open a guided interview: first question with its smart default."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.services import interview as interview_service
    try:
        return interview_service.start_interview(
            db, current_user, current_tenant, flow=flow,
            project_id=(req.project_id if req else None),
        )
    except ValueError:
        raise HTTPException(400, f"Unknown interview flow: {flow}")
    except Exception as e:
        raise HTTPException(502, f"Interview start failed: {str(e)}")


@router.post("/interview/{session_id}/answer")
def interview_answer_endpoint(
    session_id: int,
    req: InterviewAnswerRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Answer the current question; advances or returns a capped follow-up."""
    from app.services import interview as interview_service
    try:
        return _interview_error(interview_service.submit_answer(
            db, current_user, current_tenant, session_id, req.question_id, req.answer,
        ))
    except PermissionError:
        raise HTTPException(404, "Interview session not found in this tenant.")
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/interview/{session_id}/skip")
def interview_skip_endpoint(
    session_id: int,
    req: InterviewSkipRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Skip = accept the smart default and advance."""
    from app.services import interview as interview_service
    try:
        return _interview_error(interview_service.skip_question(
            db, current_user, current_tenant, session_id, req.question_id,
        ))
    except PermissionError:
        raise HTTPException(404, "Interview session not found in this tenant.")
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/interview/{session_id}/back")
def interview_back_endpoint(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Back = undo the last answered/skipped question and re-ask it."""
    from app.services import interview as interview_service
    try:
        return _interview_error(interview_service.back_question(
            db, current_user, current_tenant, session_id,
        ))
    except PermissionError:
        raise HTTPException(404, "Interview session not found in this tenant.")
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/interview/{session_id}/state")
def interview_state_endpoint(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Resume: returns the persisted interview state (question, progress, answers)."""
    from app.services import interview as interview_service
    try:
        return interview_service.current_state(db, current_user, current_tenant, session_id)
    except PermissionError:
        raise HTTPException(404, "Interview session not found in this tenant.")
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/interview/{session_id}/finish")
def interview_finish_endpoint(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Assemble the final draft. Apply (the only write) happens separately."""
    from app.services import interview as interview_service
    try:
        return interview_service.finish_interview(db, current_user, current_tenant, session_id)
    except PermissionError:
        raise HTTPException(404, "Interview session not found in this tenant.")
    except ValueError as e:
        msg = str(e)
        if msg == "interview_incomplete":
            raise HTTPException(409, "Interview is not finished — answer or skip the remaining questions first.")
        raise HTTPException(400, msg)


@router.post("/interview/{session_id}/apply")
def interview_apply_endpoint(
    session_id: int,
    req: InterviewApplyRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Apply a reviewed risk/escalation/release interview draft. The ONLY write
    path for those flows — project drafts keep using /intake/apply."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.services import interview as interview_service
    try:
        return interview_service.apply_interview_draft(
            db, current_user, current_tenant, session_id,
            edits=(req.edits if req else None),
        )
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ValueError as e:
        msg = str(e)
        mapping = {
            "already_applied": (409, "This interview draft was already applied."),
            "project_not_found": (404, "Project not found in this tenant."),
            "approval_not_found": (404, "Approval not found in this tenant — pick one in the review panel."),
            "version_required": (400, "A version number is required to apply the release draft."),
            "flow_not_applyable": (400, "This interview flow is not applyable here."),
        }
        code, detail = mapping.get(msg, (400, msg))
        raise HTTPException(code, detail)


def _fallback_project(db: Session, tenant: Tenant) -> Project | None:
    """First project in the tenant, used when no project_id is given for capture."""
    return tenant_scoped(db, Project, tenant.id).order_by(Project.id).first()


# ── Self-proposing automation (P4.2) ─────────────────────────────────────

@router.get("/automation/rules")
def list_automation_rules(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """All automation rules for the tenant (mined + template + manual)."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.models.automation_rule import AutomationRule
    rules = (
        tenant_scoped(db, AutomationRule, current_tenant.id)
        .order_by(AutomationRule.id.desc())
        .all()
    )
    return {
        "rules": [
            {
                "id": r.id, "name": r.name, "description": r.description,
                "trigger": r.trigger, "conditions": r.conditions,
                "actions": r.actions, "source": r.source,
                "evidence": r.evidence, "enabled": r.enabled,
                "fire_count": r.fire_count, "last_fired_at": r.last_fired_at,
            }
            for r in rules
        ]
    }




@router.post("/automation/rules")
def create_automation_rule(
    req: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Create an automation rule manually (the 'When this happens → then do that' builder)."""
    from app.services.plan_enforcement import require_feature

    require_feature(current_tenant.plan, "ai_assistant")
    from app.models.automation_rule import RULE_ACTIONS, RULE_TRIGGERS, AutomationRule

    trigger = (req.get("trigger") or "").strip()
    if trigger not in RULE_TRIGGERS:
        raise HTTPException(400, f"Unknown trigger. Must be one of: {RULE_TRIGGERS}")
    actions = req.get("actions") or []
    if not isinstance(actions, list) or not actions:
        raise HTTPException(422, "At least one action is required")
    for a in actions:
        if not isinstance(a, dict) or a.get("type") not in RULE_ACTIONS:
            raise HTTPException(400, f"Unknown action type. Must be one of: {RULE_ACTIONS}")
    rule = AutomationRule(
        tenant_id=current_tenant.id,
        name=(req.get("name") or "Manual rule")[:200],
        description=(req.get("description") or "")[:1000],
        trigger=trigger,
        conditions=req.get("conditions") or {},
        actions=actions,
        source="manual",
        enabled=True,
        created_by=current_user.id,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return {
        "id": rule.id, "name": rule.name, "description": rule.description,
        "trigger": rule.trigger, "conditions": rule.conditions,
        "actions": rule.actions, "source": rule.source,
        "enabled": rule.enabled, "fire_count": rule.fire_count,
    }


@router.post("/automation/scan")
def automation_scan(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Mine ActivityLog/approval/task patterns → propose rules + coverage scan."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.services.automation_mining import coverage_scan, mine_rules
    proposed = mine_rules(db, current_tenant)
    coverage = coverage_scan(db, current_tenant)
    return {
        "proposed": [
            {
                "id": r.id, "name": r.name, "trigger": r.trigger,
                "conditions": r.conditions, "actions": r.actions,
                "evidence": r.evidence, "enabled": r.enabled,
            }
            for r in proposed
        ],
        "coverage": coverage,
    }


@router.post("/automation/rules/{rule_id}/enable")
def enable_automation_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Human one-click enable — the only way a rule goes live."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.models.automation_rule import AutomationRule
    rule = (
        tenant_scoped(db, AutomationRule, current_tenant.id)
        .filter(AutomationRule.id == rule_id)
        .first()
    )
    if not rule:
        raise HTTPException(404, "Rule not found in this tenant.")
    rule.enabled = True
    from app.models.activity_log import ActivityLog
    db.add(ActivityLog(
        tenant_id=current_tenant.id, user_id=current_user.id,
        entity_type="automation_rule", entity_id=rule.id, action="updated",
        summary=f"Automation rule '{rule.name}' enabled by {current_user.name}",
    ))
    db.commit()
    db.refresh(rule)
    return {"id": rule.id, "enabled": rule.enabled}


@router.post("/automation/rules/{rule_id}/disable")
def disable_automation_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Turn a rule off without deleting it (proposals/evidence survive)."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.models.automation_rule import AutomationRule
    rule = (
        tenant_scoped(db, AutomationRule, current_tenant.id)
        .filter(AutomationRule.id == rule_id)
        .first()
    )
    if not rule:
        raise HTTPException(404, "Rule not found in this tenant.")
    rule.enabled = False
    from app.models.activity_log import ActivityLog
    db.add(ActivityLog(
        tenant_id=current_tenant.id, user_id=current_user.id,
        entity_type="automation_rule", entity_id=rule.id, action="updated",
        summary=f"Automation rule '{rule.name}' disabled by {current_user.name}",
    ))
    db.commit()
    db.refresh(rule)
    return {"id": rule.id, "enabled": rule.enabled}


@router.delete("/automation/rules/{rule_id}")
def delete_automation_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_tenant: Tenant = Depends(get_current_tenant),
):
    """Remove an automation rule."""
    from app.services.plan_enforcement import require_feature
    require_feature(current_tenant.plan, "ai_assistant")
    from app.models.automation_rule import AutomationRule
    rule = (
        tenant_scoped(db, AutomationRule, current_tenant.id)
        .filter(AutomationRule.id == rule_id)
        .first()
    )
    if not rule:
        raise HTTPException(404, "Rule not found in this tenant.")
    name = rule.name
    db.delete(rule)
    db.commit()
    return {"deleted": name}
