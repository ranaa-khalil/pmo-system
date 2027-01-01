# REDESIGN-PLAN.md — Obelion PMO → UX redesign

Phase 0 output (refreshed 14 Dec 2026; original 13 Dec, commit 8640037 — approved, work
followed). Source of truth: `obelion-pmo-redesign/` (handoff, gitignored, byte-identical to
the supplied folder — diff-verified) — `docs/` for rules, `screens/*.html` + `screenshots/*.png`
for visuals, `tokens/` for colour, `reference-source/` for rule behaviour (Next.js prototype at
https://obelion-pmo.vercel.app, repo Sohil1996/obelion-pmo). Done = every line of
`docs/ACCEPTANCE-CHECKLIST.md` passes.

## 0. Status at this refresh (14 Dec 2026)

**Phases 0–2 complete · Phase 3 mostly done · Phases 4–8 not started.** Prior sessions
(13 Dec) implemented on `refactor/modular-frontend` — 10 commits, unpushed:

| Prompt phase | State | Commits |
|---|---|---|
| 0 Discovery + plan | done | 8640037 |
| 1 Foundations (tokens, Inter Variable, Light/Dark/Match pre-paint, base components, `/dev/components`) | done | 09e9fe4 |
| 2 Shell + navigation (grouped sidebar, topbar, ⌘K palette, ⌘J Copilot, theme, bell, ? sheet) | done | e41d73c |
| 3 Restyle existing screens | mostly done | 3b9653f + 92bab89 (Home 02–03, Today+Dashboard merged), e8ebdf9 (shell nav + view migrations), d8d24ba (deep-check 04–08), 36ddc71 (palette → handoff tokens, light + dark = 41–44), dda2848 + 5748925 (fix rounds: sidebar badges, burst card, board controls, FAB chrome, SoD banner, capture wording) |
| 4 Project workspace 16 → 6 tabs | in progress — Batch 1–6 done | 27ffb1c (quick-win wave), 46a079c (Work tab = handoff 18/20 + Revision A `a1b3c5d7e9f1`: backlog_items.source, kpis.direction), 2bd50de (Releases gate = handoff 23 + Revision B `b1c3d5e7f9a1`: scope freeze, send-back, gate panel, Scope card, sign-off history), 22cf135 (Plan group = handoff 16/17: Strategy sub-tab — Vision, the chain, objectives and KPIs, Gaps, Personas; Roadmap sub-tab — milestone list + quick-add; traceability payload carries releases/unlinked/has_criteria), Batch 4 (item drawer + Requirement checks = handoff 21–22 + Revision C `d3f7b1c5e9a2`: 9 backlog_items requirement columns; properties grid, readiness + requirement/criteria validation panels, dependency picker, Work-tab quality filters; assigned_to_name resolves via the assignee relationship), Batch 5 (Decisions = handoff 25–27 + Revision D `e5a9c3f1d7b4`: decisions.release_id + decision_items m2m; Governance · Decisions sub-tab, record form Release select + Items-it-affects picker + what-happens-next panel, detail Release/Items/Notified/History/Phase change, drawer lifted globally), Batch 6 (People & roles = handoff 28: gate-roles endpoint + assignment CRUD picker, People sub-tab — 5 gate-role cards with 'N of 5 assigned', SoD rule, Team cards with roles chips + items here/open total, External stakeholders) Batch 7 (Setup = handoff 29 + Revision E `f1b2c3d4e5a6`: infra_environments.health): Setup sub-tab — Details card (Name/Status/Client/Lead/Description), GitHub card (handoff wording verbatim: repo, export phase with 'Items before this phase stay in Obelion only', prefix, default labels, acceptance criteria in the issue body, N of M linked, waiting to export, last sync), Environments card (health chips + Name/URL/Add); ProjectUpdate += client_id. Batch 8 (New-project wizard = handoff 30): 4-step wizard (Basics | Team & roles | GitHub & resources | Review) — rail with progress bars, inline validation, Create flow (project -> lead -> gate-role assignments -> github-config -> open the full record); all four 'New project' entries wired; the single form stays for edit Batch 9 (Profile = handoff 14 + Revision F `g2c4e6a8b1d3`: users.job_title/department/avatar_colour): Details form (Full name, Email read-only + admin hint, Job title, Department), Avatar colour swatches, Save changes / Discard dirty-gated; Notifications section (4 switches -> PUT /me/preferences); Password form -> PUT /users/me/password (server-side verify, min 8); PUT /users/me self-service Batch 10 (Portal access = handoff 11/34 + Revision G `h4d6f8a0c2e4`: clients.portal_share/portal_invite_sent_at/portal_last_signed_in_at + portal_codes): POST /portal/request-code (6-digit, once, 10-min) + login email+code (legacy passcode fallback, stamps last signed in) + PUT /clients/{id}/portal/share (six toggles) + resend-invite; client detail setup verbatim (Turn on / Choose what to share / Send the invite) Batch 11 (Portal views = handoff 35-40, commit `e41f71c`): /portal tab rail (Progress | Sign-offs | To validate | Reports | Decisions | Requests) + five share-gated views — sign-off (approve -> Pre-Release / request changes -> In Progress), validation (req_validated_at), requests (backlog source=Client request), decisions (read-only), reports (client-audience snapshots from the artifact chain); the whole redesign (Batch 1-11) is done |
| 5 Requirement indicators | not started | — (`ready_override` / `req_validation` absent) |
| 6 Decision lifecycle | not started | — (decisions PUT/DELETE still exist; no number / notified) |
| 7 Client portal | not started | — (`portal_passcode_hash` flow unchanged; no `portal_codes`) |
| 8 Final check | not started | — |

**Phase 3 remainder:** Login 01 (client-portal link, user menu), Projects 09, Clients 10–11,
Team 12, Settings 13, Profile 14, admin console, and the restyle-only areas (guest links,
share view, branding, portal shell).

**Interrupted tail — resolved 14 Dec (Phase 3 resume fix round):** the 4 files were completed
and verified — `app/templates/components/capture_box.html` (screen 03 capture form: zap icon →
borderless input → Capture-as radios → project select → Add; Skip-AI chrome removed),
`app/templates/index.html` (handoff scroll model: the page scrolls, `min-h-dvh` flex row,
sticky sidebar + topbar), `tests/test_work_drawer_static.py` (Skip-AI assert),
`app/static/css/tailwind.compiled.css` (recompiled).

**Tree health (verified 14 Dec, post-resume-fix):**
- Suite: 1453 passed / 0 failed / 8 skipped (236 s, PMO_ENV=development) — green. The stale
  `test_today_brief_frontend` assert was updated to the redesign truth: the burst card
  (screen 02) replaces the Rethink narrative, so the dead `todayNarrative` mechanism
  (store fields + `loadTodayNarrative` + the auto `POST /ai/today-brief/narrative` call on
  every Home load) was removed from planning.js; the backend endpoint stays (contract kept) —
  the narrative lives on-demand in Copilot (burst card → "Ask Copilot a follow-up").
- JS syntax: all modules pass (`node --check`).
- Ruff: 4 pre-existing (auth.py E402 ×3, encryption.py B028) — the test-file F401 fixed.
- Live smoke: home 200; the new capture form and `v=20261213l` served.

## 1. Existing stack (kept — no rewrite)

| Layer | What runs today |
|---|---|
| Backend | FastAPI + SQLAlchemy, Postgres (Docker `pmo-postgres`), alembic (frozen `migrate.py` + revisions), JWT auth (8h, `token_version`), rate limiting, tenant scoping via `services/scope.tenant_scoped`, RLS policies (dormant until non-superuser owner), artifact chain, activity/notifications, usage quotas |
| Frontend | Jinja templates (`app/templates/`: shell sidebar/topbar, 18 views, 13 modals, `/dev/components` gallery) + Alpine.js store merged from 13 domain modules (`app/static/js/app/domains/*.js` via `pmo-app.js`) + Tailwind v3 compiled CSS carrying the handoff tokens (ADR-07, `npm run build:css`, gated by `tests/test_css_coverage.py`) + hand-written `components.css` + Chart.js |
| Routing | In-memory Alpine `route` state — **no URL sync** except: reset-token query param (backlog.js init), project hash `#/p/{id}/{tab}` (planning.js). Server routes serve the SPA shell (`app/frontend.py`) |
| Nav | Redesigned sidebar (Work · Govern · Organisation · Projects groups, collapsible) shipped in Phase 2 |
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

Old `?tab=` links redirect: backlog→work&view=list · board→work&view=board ·
strategy|vision|kpis|traceability→plan&view=strategy · roadmap→plan&view=roadmap ·
raid→governance&view=raid · decisions→governance&view=decisions ·
people|stakeholders→team&view=people · setup|infrastructure|github→team&view=setup ·
health|verdict→overview.

## 3. Data-model + API changes (migration plan)

Schema ships as **alembic revisions chained on the current head (`f7a3e9c1d5b8`), one per
phase** — all four pending at this refresh; new tables guarded with `inspector.has_table`
(bootstrap-collision pitfall); fresh `pg_dump` before every live apply; RLS policies added
for new tenant-scoped tables following f7a3e9c1d5b8.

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
2. **Requirement validation permissions** (backlog routes): new `PATCH /api/backlog/{id}/validation {which: req|ac, on}` — 403 unless the caller holds **Product Owner** on that project (role_assignments); `PATCH /api/backlog/{id}/ready-override`; the `client` stamp is settable only via the portal API. Editing description/AC clears the matching stamps — per the recorded 13 Dec answer (§5 Q4).
3. **Decision immutability + numbering + notified**: sequential `number`, `notified` computed (project lead + gate-role holders + item owners − recorder) and notifications sent; no edit/delete.
4. **Portal scoping + share flags**: every portal API call re-checks `portal_enabled` + the section's share flag; portal sessions stay separate from staff JWT (existing scope="portal" mutual exclusion kept); activity actor `client:{name}` rendered "{name} (client)".
5. New endpoints (adapted to existing style): `POST /api/portal/code`, `POST /api/portal/verify`, `GET /api/portal/me`, `GET /api/portal/projects`, `POST /api/portal/releases/{id}/uat`, `POST /api/portal/items/{id}/validate`, `POST /api/portal/requests`; staff `PATCH /api/clients/{id}/portal` (enabled + share), `POST /api/clients/{id}/portal/invite`.

## 4. Risks

1. **Token replacement vs compiled Tailwind**: handoff tokens now live in the compiled CSS (Phase 1 did the migration); remaining restyle work must sweep hex/old classes screen by screen and recompile (`npm run build:css`; macOS Docker npm hang pitfall: tar-pipe the repo in). `tests/test_css_coverage.py` fails on new utility classes until recompiled.
2. **Nav merge** (two modes → one sidebar): shipped in Phase 2; `consultantView` localStorage retired. Remaining: bookmarks/links to `#dashboard` (route ids merged into Home) and the old `?tab=` project links — the redirect map in §2 covers Phase 4.
3. **In-memory routing**: no URL sync except project hash + reset token. Drawer URLs (`?item=`, `?decision=`), and remembered filters need new URL/localStorage machinery — keep it minimal and centralized in core.js.
4. **Gate strictness**: today `approve_step` 422s only on blocking readiness checklist items; the new rule requires ALL checks + gate-keeper role. Approvals already in flight (live DB has release approvals) may become unapprovable — policy for pre-existing Pending approvals in §5 Q5.
5. **Decisions become immutable**: removing PUT/DELETE is an API contract change (clients may call them). Flagged; alternative is 405 with explanation.
6. **Portal auth swap**: passcode login (POST /api/portal/login) replaced by one-time codes. `get_portal_client` currently requires `portal_passcode_hash` — must relax to `portal_enabled` alone. Question: retire the passcode endpoints or keep both (§5 Q3).
7. **Live-server skew**: launchd runs frozen Python; after each backend phase the server must be restarted and the frontend pin nonce bumped across 6 files (pmo-app.js imports + templates/index.html + 4 pin tests) or the served HTML and JS diverge.
8. **Suite discipline**: ~1453 tests must stay green per phase; expect test_css_coverage, pin tests, route-table pins, and any test asserting removed endpoints (decisions PUT/DELETE) to need updates. Lint with the configured baseline (`ruff check app/ tests/`). Known red at this refresh: `test_today_brief_frontend` (stale `todayNarrative` assert — test-only).
9. **Surface size**: 52 screens × (light/dark) × (1440/390/820) — phased per prompt; dark mode rides on tokens but every restyled screen needs both themes checked.
10. **iCloud eviction**: repo files/venv can go dataless (errno 11) — `brctl download` per file when reads fail.
11. **Interrupted prior state**: the 13 Dec session ended mid-fix-round with an uncommitted tail (4 files) and 1 red test — resolve both as the first reviewable change of the resume (§5 Q7) so every later phase starts from a green tree.

## 5. Questions

1. **Branch** — ANSWERED 13 Dec (recorded in the Phase 0 commit): continue on `refactor/modular-frontend`, one commit per phase.
2. **Decisions PUT/DELETE** — recorded 13 Dec as recommended: remove both in Phase 6 (checklist E: "Decisions are immutable"). Re-confirm at the Phase 6 gate.
3. **Portal passcode endpoints** — recorded 13 Dec as recommended: retire when one-time codes ship. Re-confirm at the Phase 7 gate.
4. **Stamp-clearing on edit** — recorded 13 Dec as recommended: enable (editing description clears req stamps; editing AC clears AC stamps). Re-confirm at the Phase 5 gate.
5. **Pre-existing Pending gate approvals** when the stricter gate rule ships — re-confirm at the Phase 5/6 gate: force them through the new checks, or leave them approvable under the old rule.
6. **"Open as client" preview** — recorded 13 Dec as recommended: server-issued read-as-client portal session (secure, real scoping), not a UI-only preview. Re-confirm at the Phase 7 gate.
7. **Resume point (new, 14 Dec)** — the interrupted 13 Dec session left an uncommitted tail (4 files, screen 03 capture + scroll model) and 1 red test (stale `todayNarrative` assert). Resume by: (a) completing + verifying the tail and the test fix as the first reviewable change (recommended), (b) reverting the tail and resuming at the Phase 3 remainder clean, or (c) reverting all 10 commits and restarting the redesign from Phase 1.
