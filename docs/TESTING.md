# PMO System — Testing Guide

> Status: matches `refactor/modular-frontend` @ `faa2b3c` (29 Nov 2026), suite **1453 passed / 8 skipped**.
> The vault-side walkthrough lives in the Obsidian vault (`🧪 PMO System — Testing Guide`); this file is the repo-side, CI-facing reference.

## What the suite is

- **Hermetic**: every test runs against in-memory SQLite through FastAPI's `TestClient` — no live Postgres, no network, no LLM calls. AI fixtures patch `app.routers.ai.get_ai_config` (the from-import binding) so nothing keys out.
- **Fast**: full suite ≈ 4 minutes on one core.
- **Static-aware**: alongside behavioral tests, static pins lock route tables, seam call counts, CSS coverage, and JS/module parity so refactors cannot silently drift them.

## Running it

```bash
cd "/Users/rainbow/Work/Obelion/PMO System"
PMO_ENV=development env -u PYTHONPATH ./venv/bin/python -m pytest tests/ -q
```

- `PMO_ENV=development` is deliberate: the deployed `.env` sets `PMO_ENV=production`, which (correctly) gates `/docs` and `/openapi.json` — the OpenAPI tests fail against the production posture otherwise.
- `env -u PYTHONPATH` keeps the Hermes site-packages out of the venv.
- Baseline: **1453 passed, 8 skipped**. The 8 skips are the RLS enforcement proofs — they require a real Postgres (see [RLS proofs](#row-level-security-rls-proofs)).

## Gates before a commit

1. Full suite green (no new failures; new features add tests).
2. `./venv/bin/python -m ruff check app/` — zero NEW findings (the tree carries 4 pre-existing: `auth.py` E402 ×3, `encryption.py` B028).
3. `./venv/bin/python -m alembic heads` — exactly ONE head. Parallel branches of work must chain onto the landed head, never fork it.
4. JS touched? `node --check --input-type=module <file>`; parity/pin tests green; the PARENT bumps `?v=` pins at deploy.

## Coverage map (by area)

| Area | Key test files | What they guard |
|---|---|---|
| Tenancy & security | `test_security_fix_wave.py`, `test_isolation_smoke.py` | Mandatory `tv` token claim, cross-tenant user-deletion IDOR, suspended tenants 403, login-limiter XFF, export checks |
| Tenant scoping seam | `test_tenant_seam_static.py`, `test_db_fix_round_static.py` | The one `tenant_scoped()` seam: per-file call counts pinned, documented exclusions |
| Row-level security | `test_rls_tenant_isolation.py` | 4 static policy pins (always run) + 8 Postgres enforcement proofs (`PMO_RLS_TEST_DB_URL`) |
| Approvals & gates | `test_release_lifecycle.py`, `test_release_machine.py`, `test_gate_checklist_fix_wave.py` | step_order integrity, sorted-pending drive, skip/withdraw, later-approver notifications, verifiable checklist (seed, toggle, 422-blocked approve) |
| Governance | `test_governance_fix_wave.py` | Role registry contents (15 roles), form sign-off permission + `form_signoff` chain, gate auto-assignment |
| Releases router | `test_releases_route_table.py`, `test_share_release_regression.py` | 14-route table (methods/paths/status/order), the `/share` `role_name` regression |
| Unicode / i18n | `test_i18n_fix_wave.py` | Arabic sign-off PDF (Arial Unicode + cmap sanitizer), CSV RFC 5987, SMTP utf-8, chunked uploads |
| Data model & migrations | `test_data_model_fix_wave.py`, `test_migrations.py`, `test_status_migration_wave.py` | Per-tenant RACI, CASCADE FKs, 6 hot-path indexes, frozen `migrate.py` (log-only), single-head chain, status/health vocabularies |
| AI & Copilot | `test_rethink_mvp.py`, `test_rethink_slice2.py`, `test_rethink_slice3.py`, `test_rethink_phase3.py`, `test_sse_async_wave.py`, `test_llm_wrapper.py` | Reasoning path, SSE protocol (token/tool/final/degraded), bounded tool loop, async stream door, session handling |
| Quota & plans | `test_plan_limits_counters.py`, `test_quota_limits_wave.py`, `test_limit_resolution.py` | PLAN_LIMITS counters, Free-tier fast-path carve-out, `resolve_limits()` merge semantics, unknown-key 422 |
| Reports & digests | `test_gates_reporting_fix_wave.py`, `test_decisions.py` | Gate-evidence wiring, 5 Draft Desk audiences, decisions bundle, team digest |
| Static / UI | `test_*_static.py`, `test_css_coverage.py`, `test_backlog_rail_ui_static.py` | Route tables, pin parity, CSS coverage (renders nothing), JS/module structure |
| Health & infra | `test_health.py`, `test_officer_rules_toggle.py`, `test_officer_worker.py` | Health endpoints, rules engine, beat worker |

## Negative tests to exercise manually

Write-path testing happens only on **scratch instances** (uvicorn on ports 8904–8999 with a SQLite DB) — never on the live server at :8000 (read-only for agents; real data).

- Non-manager POST form approve → **403**
- `approve_step` while readiness checklist items are unverified → **422** (outstanding items listed)
- Project create/update with a status outside `Active|On Hold|Completed|Cancelled` → **422**
- `PUT /api/tenant` with an unknown limit key → **422** (valid keys listed)
- Token without the `tv` claim → **403**
- Cross-tenant resource access (any `{id}` from another tenant) → **404**, never a leak

## Row-level security (RLS) proofs

`f7a3e9c1d5b8` applies `ENABLE`+`FORCE` RLS plus a `tenant_isolation_<table>` policy to all **56 tenant-scoped tables**. The app sets `app.tenant_id` per session through the seam; the policies are open when the GUC is unset (pre-auth, guests, background jobs, migrations).

- The policies are **dormant in the live deployment**: the `pmo` role is a bootstrap superuser and RLS never applies to a superuser, even with `FORCE`. Arming requires moving the app to a non-superuser owner role — a deployment decision.
- The enforcement proofs run against a throwaway Postgres:

```bash
docker run -d --name pmo-rls-test -e POSTGRES_PASSWORD=test -p 8959:5432 postgres:16
export PMO_RLS_TEST_DB_URL="postgresql://postgres:test@127.0.0.1:8959/postgres"
PMO_ENV=development env -u PYTHONPATH ./venv/bin/python -m pytest tests/test_rls_tenant_isolation.py -q
# → 12 passed (4 static + 8 proofs); tear the container down after
```

## Migrations

- Alembic is the **single schema writer** (`app/migrate.py` is frozen to log-only drift detectors + `create_all`; every schema change goes through a revision).
- Chain: `a9b3d5f7c1e8` → `a3c7e9f1b5d2` (RACI gate-role backfill) → `b8d2f4a6c1e3` (approval_checklist_items) → `c1d5e9f3a7b2` (self-ref FKs) → `f7a3e9c1d5b8` (RLS) — single head, all applied live.
- Apply discipline: fresh `pg_dump` backup first, rehearse on a throwaway Postgres (`create_all` → `alembic stamp <base>` → `alembic upgrade head`), then apply live. A rehearsal has caught real bugs before (type-context placeholder reuse in an INSERT…SELECT).

## Conventions to keep

- New tenant-scoped reads go through `tenant_scoped()` (`app/services/scope.py`) — never a hand-written `Model.tenant_id == …` fragment.
- New routes: extend the pinned route tables (`test_releases_route_table.py` and the per-router static pins) in the same change.
- New models: register in `app/models/__init__.py`, add the alembic revision, and remember `create_all` will create tables on whatever DB the suite's `.env` points at.
- Encryption: tenant settings use the `PMO_SECRET_KEY`-derived Fernet (`settings_service`); infra secrets use `INFRA_ENCRYPTION_KEY` (`encryption.py`). Never mix.
- Statics: do not bump `?v=` pins in a feature branch — the deploy step bumps them once.
