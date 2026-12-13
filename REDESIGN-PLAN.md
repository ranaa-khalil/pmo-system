# REDESIGN-PLAN.md — Obelion PMO → UX redesign (13 Dec 2026)

Phase 0 output (no code changed). Source of truth: `obelion-pmo-redesign/` (handoff, gitignored) —
`docs/` for rules, `screens/*.html` + `screenshots/*.png` for visuals, `tokens/` for colour,
`reference-source/` for rule behaviour. Done = every line of `docs/ACCEPTANCE-CHECKLIST.md` passes.

## 1. Existing stack (kept — no rewrite)

| Layer | What runs today |
|---|---|
| Backend | FastAPI + SQLAlchemy, Postgres (Docker `pmo-postgres`), alembic (frozen `migrate.py` + revisions), JWT auth (8h, `token_version`), rate limiting, tenant scoping via `services/scope.tenant_scoped`, RLS policies (dormant until non-superuser owner), artifact chain, activity/notifications, usage quotas |
| Frontend | Jinja templates (`app/templates/`: shell sidebar/topbar, 18 views, 13 modals) + Alpine.js store merged from 12 domain modules (`app/static/js/app/domains/*.js` via `pmo-app.js`) + Tailwind v3 compiled CSS (ADR-07, `npm run build:css`, gated by `tests/test_css_coverage.py`) + Chart.js |
| Routing | In-memory Alpine `route` state — **no URL sync** except: reset-token query param (backlog.js init), project hash `#/p/{id}/{tab}` (planning.js). Server routes serve the SPA shell (`app/frontend.py`) |
| Nav | Two modes: `workspace` (Today, Work, Decisions) vs `consultant` (Dashboard, Clients, Projects, Tasks) groups toggled by `consultantView` localStorage; plus `planning` (Roadmaps, Docs, Settings) and `admin` groups |
| Server | launchd `com.obelion.pmo-server` on :8000 (frozen Python, prod env — restart with `launchctl kickstart -k gui/501/com.obelion.pmo-server` after backend changes) |
| Tests | 58 files / ~1453 tests; gates: pytest (PMO_ENV=development), ruff, `node --check` per JS module, live smoke, data sanity |
| Email | `services/email.py` (Resend → SMTP → dev-log). **No `RESEND_API_KEY`/SMTP in .env today** — portal invite/code emails will dev-log until configured |

## 2. Route → screen mapping (existing → MIGRATION-MAP → export id)

### Global

| Existing | Migration-map row | New screen id | Work |
|---|---|---|---|
| `today` view + `dashboard` view (2 routes, widget grid, Chart.js) | Today · Home merged with Dashboard (widgets/charts/sharing/resilience kept, restyled) | 02, 03 | Home: quick capture, briefing, Needs you, SoD one-liner, drift radar, getting-started; dashboard widgets kept below the fold |
| `work` (board) | Work · Board (11) | 05 | Board\|List, group by, remembered filters, ReqIndicators |
| `tasks` | My Tasks (8) | 04 | Mine\|Team, List\|Board\|Calendar (Monday first) |
| `roadmap` | Roadmap (4) | 06 | Cross-project timeline + project Plan·Roadmap (17) |
| `decisions` | Decisions (8) | 07, 25–27 | Immutable, source filter, Impact drawer, record modal |
| `docs` | Documentation (2) — Restyle only | — | Keep + ⓘ hints |
| `settings` (personal/users/tenant tabs) | Settings (11) → Workspace·Integrations·Automations·Lifecycle·Appearance | 13 | Users → Team (12), Account → Profile (14); Officer rules (GET /status, PUT /rules, POST /scan) move into Automations; new rules default OFF |
| `admin-dashboard/-tenants/-plans` | Admin console (13) — Restyle only | — | Same shell; 999999 "unlimited" → real flag |
| `branding` view | Branding — Restyle only | — | Keep |
| `auth/login.html` + `forgot_password.html` | Auth — Restyle | 01 | Split layout, inline errors, client-portal link, user menu |
| `guest_approval.html` | Guest links (3) — Restyle only | 23 | Becomes a modal from the gate card |
| `share_view.html` | Share links — Restyle only | — | Keep |
| `portal.html` + `portal_login/portal_setup` modals | Client portal — Changed/New | 33–40, 51 | One-time-code auth; full portal sections |

### Project workspace — 11 tabs → 6 tabs (with sub-views)

| Existing tab | Migration-map row | New tab · view | Screen |
|---|---|---|---|
| cockpit | Overview/Cockpit + Health + Verdict (merged) | **Overview** (stat cards, next release, resources, needs you) | 15 |
| kpis | Vision + KPIs + Traceability + (env: personas) | **Plan · Strategy** (rings, chain flow, KPI bullet bars + sparklines, gaps, personas) | 16 |
| roadmap | Roadmap | **Plan · Roadmap** (milestones + item Gantt kept) | 17 |
| backlog | Backlog (17) | **Work · List** (sticky New item N, quick add top, bulk edit, CSV, ReqIndicators) + **Work · Board** (new) | 18–20 |
| item modal (`components/item_drawer.html`) | Item form/detail | Item drawer `?item=` URL-addressable, + Requirement checks | 21–22 |
| releases, docs | Releases + Docs (13) | **Releases** (phase track, gate card, scope, sign-off, notes, measurement) | 23 |
| risks | RAID (5) | **Governance · RAID** (heatmap, inline mitigation) | 24 |
| (per-project decisions — none today) | Decisions per project | **Governance · Decisions** | 25–27 |
| stakeholders | Stakeholders (6) | **Team & setup · People & roles** (RACI gate roles, SoD callout) | 28 |
| infrastructure, env (environments part), github | Infrastructure (9) + GitHub Board (7) | **Team & setup · Setup** (details, GitHub, environments, resources) | 29 |

Old `?tab=` links redirect: backlog→work&view=list · board→work&view=board · strategy|vision|kpis|traceability→plan&view=strategy · roadmap→plan&view=roadmap · raid→governance&view=raid · decisions→governance&view=decisions · people|stakeholders→team&view=people · setup|infrastructure|github→team&view=setup · health|verdict→overview.

## 3. Data-model + API changes (migration plan)

Schema ships as **alembic revisions chained on the current head, one per phase**; new tables guarded
with `inspector.has_table` (bootstrap-collision pitfall); fresh `pg_dump` before every live apply;
RLS policies added for new tenant-scoped tables following f7a3e9c1d5b8.

### Revision A — with Phase 4 (workspace + strategy visuals)
- `backlog_items`: `source VARCHAR NOT NULL DEFAULT 'Internal'` (Internal | Client request | Copilot)
- `kpis`: `direction VARCHAR(10) NOT NULL DEFAULT 'higher'` (lower-is-better progress is target/current)
- KPI history already exists (`kpi_history` model + writes) — reuse; add same-day-overwrite + last-6 sparkline reads at the API/service layer. No new column.

### Revision B — with Phase 5 (requirement indicators)
- `backlog_items`: `ready_override BOOLEAN NULL` (NULL = follow auto rule), `req_validation JSON NULL` (`{po:{by,at}, client:{by,at}}`), `ac_validation JSON NULL` (same shape)

### Revision C — with Phase 6 (decision lifecycle)
- `decision_records`: `number INTEGER NULL` (workspace-wide sequential #N, backfilled), `notified JSON NULL` (user ids), `phase_from VARCHAR NULL`, `phase_to VARCHAR NULL`
- `decision_items` association table (`decision_id`, `backlog_item_id`) for multi-item links; legacy `item_id` kept as the primary/first link (no removal)
- `SOURCES += "client"`
- **Immutability:** remove `PUT /api/decisions/{id}` and `DELETE /api/decisions/{id}` (breaking — flagged in §5 questions); supersede (POST …/supersede) already implements both-ways lineage via `chained_from_id` + `status`

### Revision D — with Phase 7 (client portal)
- `clients`: `portal_share JSON NULL` (6 flags: progress, uat, requirements, reports, decisions, requests), `portal_issued_at VARCHAR NULL`, `portal_last_seen VARCHAR NULL`
- NEW table `portal_codes`: id, tenant_id, client_id FK, email, code_hash, expires_at, used_at, attempts (6-digit one-time, 10-min TTL, single use, max ~5 attempts, resend invalidates previous)

### Server-enforced rules (no schema)
1. **Gate checks** (release_gates.py): computed per BEHAVIOUR §2 — Planning adds "**All requirements ready and validated**"; approve_step 422s unless every check passes **and** the caller holds the phase's gate-keeper role (Planning→Product Owner, In Progress→Tech Lead, Testing→QA Lead, UAT→Product Manager, Pre-Release/Released→DevOps Lead); locked button explains why (UI). Approve/send-back **creates a Decision** (source=gate, phase from/to, notified audience) — today the advance path creates only an ApprovalRequest, never a decision.
2. **Requirement validation permissions** (backlog routes): new `PATCH /api/backlog/{id}/validation {which: req|ac, on}` — 403 unless the caller holds **Product Owner** on that project (role_assignments); `PATCH /api/backlog/{id}/ready-override`; the `client` stamp is settable only via the portal API. Editing description/AC clears the matching stamps — **pending Rana's approval** (spec recommends asking first).
3. **Decision immutability + numbering + notified**: sequential `number`, `notified` computed (project lead + gate-role holders + item owners − recorder) and notifications sent; no edit/delete.
4. **Portal scoping + share flags**: every portal API call re-checks `portal_enabled` + the section's share flag; portal sessions stay separate from staff JWT (existing scope="portal" mutual exclusion kept); activity actor `client:{name}` rendered "{name} (client)".
5. New endpoints (adapted to existing style): `POST /api/portal/code`, `POST /api/portal/verify`, `GET /api/portal/me`, `GET /api/portal/projects`, `POST /api/portal/releases/{id}/uat`, `POST /api/portal/items/{id}/validate`, `POST /api/portal/requests`; staff `PATCH /api/clients/{id}/portal` (enabled + share), `POST /api/clients/{id}/portal/invite`.

## 4. Risks

1. **Token replacement vs compiled Tailwind**: the repo `tokens.css` (Unified System v2, brand scale) is replaced by the handoff tokens; the UI heavily uses `ink-*`/`brand-*` classes and `tests/test_css_coverage.py` fails on new utility classes until `npm run build:css`. Plan: map the new token names into `tailwind.config.js` additively, recompile per phase, sweep hex/old classes screen by screen. macOS Docker npm hang pitfall: tar-pipe the repo in.
2. **Nav merge** (two modes → one sidebar): `consultantView` localStorage key retired (clean up), route ids `today`+`dashboard` merge into Home — bookmarks/links to `#dashboard` stop resolving; old `?tab=` project links need the redirect map above.
3. **In-memory routing**: the app has no URL sync except project hash + reset token. Drawer URLs (`?item=`, `?decision=`), theme-before-first-paint, and remembered filters all need new URL/localStorage machinery — keep it minimal and centralized in core.js.
4. **Gate strictness**: today `approve_step` 422s only on blocking readiness checklist items; the new rule requires ALL checks + gate-keeper role. Approvals already in flight (live DB has release approvals) may become unapprovable — need a policy for pre-existing Pending approvals.
5. **Decisions become immutable**: removing PUT/DELETE is an API contract change (clients may call them). Flagged for approval; alternative is 405 with explanation.
6. **Portal auth swap**: passcode login (POST /api/portal/login) replaced by one-time codes. `get_portal_client` currently requires `portal_passcode_hash` — must relax to `portal_enabled` alone. Existing enabled clients (live DB: some of 4 clients) lose nothing (codes are per-sign-in); question: retire the passcode endpoints or keep both.
7. **Live-server skew**: launchd runs frozen Python; after each backend phase the server must be restarted and the frontend pin nonce bumped across 6 files (pmo-app.js imports + templates/index.html + 4 pin tests) or the served HTML and JS diverge.
8. **Suite discipline**: ~1453 tests must stay green per phase; expect test_css_coverage, pin tests, route-table pins, and any test asserting removed endpoints (decisions PUT/DELETE) to need updates. Lint with the configured baseline (`ruff check app/ tests/`).
9. **Surface size**: 52 screens × (light/dark) × (1440/390/820) — phased per prompt; dark mode rides on tokens but every restyled screen needs both themes checked.
10. **iCloud eviction**: repo files/venv can go dataless (errno 11) — `brctl download` per file when reads fail.

## 5. Questions (blocking or semi-blocking)

1. **Branch**: continue on `refactor/modular-frontend` (one commit per phase, as previous waves did) or cut a new `redesign/` branch?
2. **Decisions PUT/DELETE**: OK to remove both endpoints in Phase 6 (immutability per the checklist), or keep them for admins?
3. **Portal passcode endpoints**: retire `POST /api/portal/login` + passcode management when the one-time-code flow ships, or keep both flows during a transition?
4. **Stamp-clearing on edit**: enable "editing description clears req stamps / editing AC clears AC stamps" (the spec recommends asking before enabling)?
5. **Pre-existing Pending gate approvals** when the stricter gate rule ships: force them through the new checks, or leave them approvable under the old rule?
6. **"Open as client" preview**: server-issued read-as-client portal session (secure, real scoping) — confirm this is wanted over a UI-only preview.
7. **Phase 0 output**: this file. Confirm the plan and answer Q1–Q4 to start Phase 1.
