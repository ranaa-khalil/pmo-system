"""Tests for the SSE async-scaling wave — the scaling P1 fix.

The copilot SSE stream used to pin a threadpool thread + the request-scoped
DB session per viewer (a sync generator consumed via iterate_in_threadpool).
The async wave keeps the SSE protocol IDENTICAL while:

1. stream_llm_async — the ONE LLM door's async shape (httpx.AsyncClient):
   same quota gate, ~20s timeout, one retry before the first delta, one
   metering row; request shape + metering SHARED with stream_llm.
2. reasoned_events_async — the async writer loop: the same event protocol
   (token/tool/final/degraded via the _AnswerDeltas extractor, the degraded
   fallback) with SHORT-LIVED DB sessions per round, never held across an
   LLM await.
3. The endpoint is async: grounding is pre-fetched and the request session
   is RELEASED before the first token event.
"""
import asyncio
import json
import threading
from datetime import date, timedelta

import httpx
import pytest
from fastapi import HTTPException

import app.models  # noqa: F401 — register all models with Base
from app.models.llm_usage import LlmUsage
from app.models.project import Project
from app.models.tenant import Tenant, TenantMembership
from app.models.user import User
from app.models.user_task import UserTask
from app.services import copilot as copilot_service
from app.services import grounding
from app.services import tools as tools_service
from app.services.llm import LLMStreamError

# ════════════════════ Fake async upstream (httpx.AsyncClient) ════════════════════

# OpenAI-compatible SSE chunks: two deltas, then a usage chunk, then [DONE].
_OK_LINES = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}',
    'data: {"choices":[{"delta":{"content":"lo"}}]}',
    'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":11,"completion_tokens":7}}',
    "data: [DONE]",
]

# A strict-JSON writer reply streamed in deltas — the _AnswerDeltas extractor
# turns these into the readable tokens ["Answer ", "part ", "one."]. The
# final chunk carries the provider usage payload (the streamed metering).
_ANSWER_LINES = [
    'data: {"choices":[{"delta":{"content":"{\\"answer\\": \\"Answer "}}]}',
    'data: {"choices":[{"delta":{"content":"part "}}]}',
    'data: {"choices":[{"delta":{"content":"one.\\", \\"sources\\": []}"}}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}',
    "data: [DONE]",
]


class _FakeAsyncResp:
    """httpx response stand-in: async SSE lines, optional mid-stream break."""

    def __init__(self, lines, break_after=None):
        self.status_code = 200
        self._lines = lines
        self._break_after = break_after

    async def aiter_lines(self):
        for i, line in enumerate(self._lines):
            if self._break_after is not None and i >= self._break_after:
                raise RuntimeError("connection reset")
            yield line


class _FakeAsyncCtx:
    def __init__(self, resp):
        self._resp = resp

    async def __aenter__(self):
        return self._resp

    async def __aexit__(self, *exc):
        return False


class _FakeAsyncClient:
    """httpx.AsyncClient stand-in: constructed once per attempt by the door."""

    def __init__(self, resp=None, **kwargs):
        self._resp = resp if resp is not None else _FakeAsyncResp(_OK_LINES)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    def stream(self, method, url, **kwargs):
        return _FakeAsyncCtx(self._resp)


async def _collect(agen):
    """Drain a plain async generator into a list."""
    return [item async for item in agen]


async def _collect_events(agen):
    """Drain the async event generator into [(event, data), ...]."""
    return [(event, data) async for event, data in agen]


def _parse_sse(text: str) -> list[tuple[str, dict]]:
    """Parse an SSE body into [(event, data), ...]."""
    events = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        event, data = "message", ""
        for line in block.split("\n"):
            if line.startswith("event:"):
                event = line[len("event:"):].strip()
            elif line.startswith("data:"):
                data += line[len("data:"):].strip()
        if data:
            events.append((event, json.loads(data)))
    return events


# ════════════════════ Fixtures ════════════════════


@pytest.fixture()
def sse_world(db):
    """Tenant + super-admin + project + overdue task — the grounding world."""
    tenant = Tenant(name="SSE Co", slug="sse-co", plan="enterprise")
    db.add(tenant)
    db.commit()
    db.refresh(tenant)

    admin = db.query(User).filter(User.email == "test@pmo.test").first()
    if not admin:
        admin = User(email="test@pmo.test", name="Admin", hashed_password="x",
                     system_role="super_admin")
        db.add(admin)
        db.commit()
    admin.active_tenant_id = tenant.id
    db.add(TenantMembership(user_id=admin.id, tenant_id=tenant.id, role="owner"))
    db.commit()
    db.refresh(admin)

    project = Project(name="SSE Cloud", client_id=1, tenant_id=tenant.id,
                      project_manager_id=admin.id)
    db.add(project)
    db.commit()
    db.refresh(project)

    overdue = UserTask(
        tenant_id=tenant.id, project_id=project.id, assigned_to=admin.id,
        title="SSE overdue task",
        due_date=date.today() - timedelta(days=4), status="Pending",
    )
    db.add(overdue)
    db.commit()
    db.refresh(overdue)
    return {"tenant": tenant, "admin": admin, "project": project, "overdue": overdue}


@pytest.fixture()
def ai_configured(monkeypatch):
    """Mock the per-tenant AI config (no live calls). Patch the router namespace."""
    import app.routers.ai as ai_router

    monkeypatch.setattr(ai_router, "get_ai_config",
                        lambda db, tid: {"api_key": "k", "base_url": "u", "model": "m"})


def _prepared(db, world, question="what should I do next?"):
    """Grounding pre-fetched exactly like the endpoint does before streaming."""
    proj_ids = grounding.resolve_project_ids(db, world["admin"], world["tenant"], None)
    bundles, ctx = copilot_service.prepare_grounding(
        db, world["admin"], world["tenant"], question, proj_ids)
    return proj_ids, bundles, ctx


# ════════════════════ 1. The async door (services/llm.py) ════════════════════


class TestAsyncStreamingDoor:
    """stream_llm_async — the ONE door's async shape: same contract, no thread."""

    def _tenant_config(self, world):
        return {"api_key": "k", "base_url": "b", "model": "m",
                "tenant_id": world["tenant"].id}

    def test_yields_deltas_and_records_usage_from_the_final_chunk(self, db, sse_world,
                                                                  monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
        monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)
        import app.services.llm as llm_mod

        out = asyncio.run(_collect(llm_mod.stream_llm_async(
            "s", "u", tenant_config=self._tenant_config(sse_world),
            feature="copilot.reasoned",
        )))
        assert out == ["Hel", "lo"]
        row = db.query(LlmUsage).order_by(LlmUsage.id.desc()).first()
        assert row.feature == "copilot.reasoned"
        assert row.ok is True
        assert row.prompt_tokens == 11
        assert row.completion_tokens == 7

    def test_runs_on_the_event_loop_not_a_worker_thread(self, db, sse_world, monkeypatch):
        """The async door's steps run ON the event loop thread — never an
        AnyIO worker thread pinned for the stream's duration."""
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
        threads = []

        class _ProbeResp(_FakeAsyncResp):
            async def aiter_lines(self):
                threads.append(threading.current_thread())
                async for line in super().aiter_lines():
                    yield line

        class _ProbeClient(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__(resp=_ProbeResp(_OK_LINES))

        monkeypatch.setattr(httpx, "AsyncClient", _ProbeClient)
        import app.services.llm as llm_mod

        asyncio.run(_collect(llm_mod.stream_llm_async(
            "s", "u", tenant_config=self._tenant_config(sse_world),
        )))
        assert threads, "the door consumed the stream"
        assert threads[0] is threading.main_thread(), (
            "the async door runs on the event loop — never a threadpool worker"
        )

    def test_mid_stream_break_raises_and_records_the_failure(self, db, sse_world,
                                                             monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        class _Broken(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__()
                self._resp = _FakeAsyncResp(
                    ['data: {"choices":[{"delta":{"content":"Par"}}]}',
                     'data: {"choices":[{"delta":{"content":"tial"}}]}'],
                    break_after=1,
                )

        monkeypatch.setattr(httpx, "AsyncClient", _Broken)
        import app.services.llm as llm_mod

        with pytest.raises(LLMStreamError):
            asyncio.run(_collect(llm_mod.stream_llm_async(
                "s", "u", tenant_config=self._tenant_config(sse_world),
                feature="copilot.reasoned",
            )))
        row = db.query(LlmUsage).order_by(LlmUsage.id.desc()).first()
        assert row.feature == "copilot.reasoned"
        assert row.ok is False

    def test_unconfigured_key_raises_and_writes_no_row(self, db, monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
        import app.services.llm as llm_mod

        with pytest.raises(LLMStreamError):
            asyncio.run(_collect(llm_mod.stream_llm_async("s", "u", tenant_config={"api_key": ""})))
        assert db.query(LlmUsage).count() == 0, "an unconfigured key attempts nothing"

    def test_bad_status_is_retried_then_raises(self, db, monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
        attempts = []

        class _BadStatus(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__()
                attempts.append(1)

            def stream(self, method, url, **kwargs):
                ctx = _FakeAsyncCtx(_FakeAsyncResp([]))
                ctx._resp.status_code = 500
                return ctx

        monkeypatch.setattr(httpx, "AsyncClient", _BadStatus)
        import app.services.llm as llm_mod

        with pytest.raises(LLMStreamError):
            asyncio.run(_collect(llm_mod.stream_llm_async(
                "s", "u", tenant_config={"api_key": "k", "base_url": "b", "model": "m"},
            )))
        assert len(attempts) == 2, "exactly one retry on a pre-stream failure"

    def test_quota_gate_rejects_before_any_http_attempt(self, sse_world, monkeypatch):
        class _NeverClient(_FakeAsyncClient):
            def __init__(self, **kwargs):
                raise AssertionError("a quota-rejected call must not reach the provider")

        monkeypatch.setattr(httpx, "AsyncClient", _NeverClient)
        import app.services.llm as llm_mod

        config = self._tenant_config(sse_world)
        config.update({"ai_calls_limit": 0, "ai_calls_used": 5})
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(_collect(llm_mod.stream_llm_async("s", "u", tenant_config=config)))
        assert excinfo.value.status_code == 403


# ════════════════════ 2. The async writer loop (services/copilot.py) ════════════════════


class TestReasonedEventsAsync:
    """reasoned_events_async — the async loop: the SAME event protocol."""

    def test_token_deltas_carry_the_answer_text_and_one_terminal(self, db, sse_world,
                                                                 monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        async def fake_door(*args, **kwargs):
            yield '{"answer": "Answer '
            yield 'part '
            yield 'one.", "sources": []}'

        monkeypatch.setattr("app.services.llm.stream_llm_async", fake_door)
        world = sse_world
        proj_ids, bundles, ctx = _prepared(db, world)
        events = asyncio.run(_collect_events(copilot_service.reasoned_events_async(
            world["admin"], world["tenant"], "what should I do next?",
            {"api_key": "k"}, bundles, ctx, proj_ids=proj_ids,
        )))
        tokens = [d["delta"] for e, d in events if e == "token"]
        assert tokens == ["Answer ", "part ", "one."]
        terminals = [e for e, _ in events if e in ("final", "degraded")]
        assert terminals == ["final"], "exactly ONE terminal event"
        payload = [d for e, d in events if e == "final"][0]
        assert payload["answer"] == "Answer part one."
        assert payload["mode"] == "reasoned"
        assert payload["degraded"] is False
        assert payload["interaction_id"]

    def test_tool_round_uses_a_short_session_not_the_request_session(self, db, sse_world,
                                                                     monkeypatch):
        """The tool round runs on a SHORT-LIVED session — not the caller's
        session, and closed before the next LLM await."""
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        replies = [
            ['{"tool": "overdue_items", "args": {}}'],
            ['{"answer": "Work the overdue task.", "sources": []}'],
        ]
        calls = []

        async def fake_door(*args, **kwargs):
            calls.append(1)
            for chunk in replies[len(calls) - 1]:
                yield chunk

        monkeypatch.setattr("app.services.llm.stream_llm_async", fake_door)

        seen = {}
        real_run_tool = tools_service.run_tool

        def spy_run_tool(session, user, tenant, name, args, proj_ids):
            seen["session"] = session
            seen["is_request_session"] = session is db
            return real_run_tool(session, user, tenant, name, args, proj_ids)

        monkeypatch.setattr("app.services.tools.run_tool", spy_run_tool)

        world = sse_world
        question = "which tasks are overdue and what should I do?"
        proj_ids, bundles, ctx = _prepared(db, world, question)
        events = asyncio.run(_collect_events(copilot_service.reasoned_events_async(
            world["admin"], world["tenant"], question,
            {"api_key": "k"}, bundles, ctx, proj_ids=proj_ids,
        )))
        tools = [d for e, d in events if e == "tool"]
        assert len(tools) == 1 and tools[0]["tool"] == "overdue_items"
        assert seen["is_request_session"] is False, (
            "the tool round must not reuse the caller's session"
        )
        assert seen["session"].in_transaction() is False, (
            "the per-round session is closed before the next LLM await"
        )
        terminals = [e for e, _ in events if e in ("final", "degraded")]
        assert terminals == ["final"]
        payload = [d for e, d in events if e == "final"][0]
        assert payload["tools_used"] == ["overdue_items"]

    def test_mid_stream_llm_failure_degrades_with_one_terminal(self, db, sse_world,
                                                               monkeypatch):
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        async def broken_door(*args, **kwargs):
            yield "Partial "
            raise LLMStreamError("stream broke after 1 deltas: RuntimeError")

        monkeypatch.setattr("app.services.llm.stream_llm_async", broken_door)
        world = sse_world
        proj_ids, bundles, ctx = _prepared(db, world)
        events = asyncio.run(_collect_events(copilot_service.reasoned_events_async(
            world["admin"], world["tenant"], "what should I do next?",
            {"api_key": "k"}, bundles, ctx, proj_ids=proj_ids,
        )))
        names = [e for e, _ in events]
        assert "final" not in names, "no success final after a break"
        degraded = [d for e, d in events if e == "degraded"]
        assert len(degraded) == 1, "ONE degraded terminal event"
        assert degraded[0]["degraded"] is True
        assert degraded[0]["mode"] == "reasoned"
        assert degraded[0]["answer"], "the digest must still answer"


# ════════════════════ 3. The async endpoint (routers/ai.py) ════════════════════


class TestStreamEndpointAsync:
    """POST /api/ai/copilot/chat/stream — the async endpoint's scaling shape."""

    def test_request_session_released_before_the_first_token(self, client, sse_world,
                                                             ai_configured, monkeypatch, db):
        """The endpoint fetches grounding, RELEASES the request session, then
        streams: at the first token delta the request session holds no
        transaction — no pooled connection is held for the stream's duration."""
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)
        state = {}

        class _ProbeResp(_FakeAsyncResp):
            async def aiter_lines(self):
                first = True
                async for line in super().aiter_lines():
                    if first:
                        first = False
                        # Observed at the FIRST token delta: the endpoint's
                        # request session must already be released.
                        state["request_session_open"] = db.in_transaction()
                    yield line

        class _ProbeClient(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__(resp=_ProbeResp(_ANSWER_LINES))

        monkeypatch.setattr(httpx, "AsyncClient", _ProbeClient)
        resp = client.post(
            "/api/ai/copilot/chat/stream",
            json={"question": "what should I do next?"},
        )
        assert resp.status_code == 200, resp.text
        assert resp.headers["content-type"].startswith("text/event-stream")
        events = _parse_sse(resp.text)
        terminals = [e for e, _ in events if e in ("final", "degraded")]
        assert terminals == ["final"]
        assert state["request_session_open"] is False, (
            "the request-scoped DB session must be released before the first token"
        )

    def test_metering_unchanged_copilot_reasoned_with_token_counts(self, client, sse_world,
                                                                   ai_configured, monkeypatch, db):
        """The streamed turn still meters ONE copilot.reasoned row carrying
        the provider's token counts from the final chunk."""
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        class _AnswerClient(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__(resp=_FakeAsyncResp(_ANSWER_LINES))

        monkeypatch.setattr(httpx, "AsyncClient", _AnswerClient)
        resp = client.post(
            "/api/ai/copilot/chat/stream",
            json={"question": "what should I do next?"},
        )
        assert resp.status_code == 200, resp.text
        events = _parse_sse(resp.text)
        finals = [d for e, d in events if e == "final"]
        assert len(finals) == 1, "exactly ONE terminal event"
        rows = db.query(LlmUsage).filter(LlmUsage.feature == "copilot.reasoned").all()
        assert len(rows) == 1, "the streamed turn meters exactly one copilot.reasoned row"
        assert rows[0].ok is True
        assert rows[0].prompt_tokens == 11
        assert rows[0].completion_tokens == 7

    def test_degraded_on_mid_stream_failure_through_the_real_door(self, client, sse_world,
                                                                  ai_configured, monkeypatch, db):
        """The REAL async door breaks mid-stream → the degraded digest, ONE
        terminal event, never a broken half answer."""
        from tests.conftest import TestSessionLocal

        monkeypatch.setattr("app.database.SessionLocal", TestSessionLocal)

        class _BrokenClient(_FakeAsyncClient):
            def __init__(self, **kwargs):
                super().__init__()
                self._resp = _FakeAsyncResp(
                    ['data: {"choices":[{"delta":{"content":"Partial "}}]}',
                     'data: {"choices":[{"delta":{"content":" BROKEN"}}]}'],
                    break_after=1,
                )

        monkeypatch.setattr(httpx, "AsyncClient", _BrokenClient)
        resp = client.post(
            "/api/ai/copilot/chat/stream",
            json={"question": "what should I do next?"},
        )
        assert resp.status_code == 200, resp.text
        events = _parse_sse(resp.text)
        names = [e for e, _ in events]
        assert "final" not in names
        degraded = [d for e, d in events if e == "degraded"]
        assert len(degraded) == 1
        assert degraded[0]["degraded"] is True
        assert degraded[0]["mode"] == "reasoned"
        assert degraded[0]["answer"], "the digest must still answer"
