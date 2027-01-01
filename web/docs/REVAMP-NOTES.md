# Obelion PMO revamp — how each flow changed

Working record of every change from the live product (pmo.obelion.ai, read 7 Dec 2026) to this prototype. Kept for the site map, user flows and the "what's new" note for users. Nothing from the live product was removed unless listed under **Removed**.

## Site map (prototype)

```
/login                     Sign in · forgot password · demo accounts
/                          Home: quick capture · briefing · Needs you · drift radar · KPIs · milestones · activity
/tasks                     Tasks: Mine | Team · List | Board | Calendar · filters · export
/work                      Work board: all projects · Board | List · group by phase/owner/type/project
/roadmap                   Cross-project timeline: milestones + release targets · months | quarters
/decisions                 Decision log: supersede, never edit · filter by source
/reports                   Draft desk: update from live data per audience · lock on send
/projects                  All projects · filters · New project (4-step wizard)
/projects/[id]             Plan: Overview · Strategy · Roadmap
                           Work: Backlog · Board
                           Ship: Releases
                           Risk & decisions: RAID · Decisions
                           Setup: People · Setup (details, GitHub, environments)
                           ?item=… opens the item drawer anywhere
/clients, /clients/[id]    Clients · account manager · engagements · client portal
/team                      People · system roles · workload · gate roles
/settings                  Workspace · Integrations · Automations · Lifecycle · Appearance
/profile                   Details · gate roles · notifications · password
Global                     ⌘K search & commands · ⌘J Copilot · ⌘\ sidebar · notifications bell
```

## Flow changes

| Area | Before (live product) | Now (prototype) |
| --- | --- | --- |
| Navigation | Two modes (Consultant view / Work view) with different menus | One sidebar for everyone; collapsible (⌘\); grouped: work, govern, organisation, projects |
| Sign-in | Login page; profile buried in Settings → Personal | Login with forgot-password; user menu (Profile · Settings · theme · Sign out); Profile page |
| Search | Search box in header | ⌘K searches pages, projects, items, releases, decisions, tasks, clients, people, and runs commands |
| Home | Today + separate Dashboard | One Home: quick capture, Copilot briefing, Needs you, drift radar with cause, KPIs, milestones |
| Approvals | Approve from Approvals tab; checklist advisory | Approve only when every readiness check passes; locked button explains why; each sign-off becomes a Decision |
| Gate checks | Auto-check + "verify" | Checks computed from data (criteria, phases, blockers, bugs, scope) plus evidence links for documents |
| Scope | Not tracked | Freeze scope per release; added/dropped items shown; UAT gate checks delivered vs agreed |
| Lifecycles | Item phases and release phases mixed in places | Items: 5 phases ending Ready for UAT. Releases: 7-phase V-cycle with named gate-keeper per phase |
| Project page | 16 tabs, flat; big header | 10 tabs grouped Plan · Work · Ship · Risk & decisions · Setup; compact header; Resources block (repo, brief, docs, Figma, environments) |
| Vision / KPIs / Traceability | Three separate tabs | One Strategy tab: vision, the chain with gaps, objectives with KPIs, gap lists, personas |
| Backlog | List + drawer | List grouped by epic, saved views, CSV, quick add; item drawer with phase walk, send-back with reason, criteria, dependencies, comments, GitHub issue |
| Board | Only cross-project Work board | Project Board tab (phases) + cross-project Work board (group by phase/owner/type/project) |
| GitHub | GitHub Board tab; token in Settings | Workspace connects once (Settings → Integrations); each project picks repo, board, export phase, labels in Setup; items show issue # and state |
| Infrastructure / Env & Personas | Separate tabs | Environments in Setup + Resources; personas in Strategy |
| KPIs | Progress capped at 100% for lower-is-better | Direction-aware progress and gap labels |
| Decisions | Register page | Same idea, plus supersede flow, lineage, project tab, search |
| RAID | List + heatmap | Same, with clickable heatmap filter and inline mitigation |
| Reports | Draft desk | Same, drafted per audience from releases, gates, RAID, KPIs, decisions; locked once sent |
| My Tasks | List/Board/Calendar; calendar rows reversed | Tasks with Mine/Team switch; due today / this week counters; calendar fixed (Monday first) |
| Team | Users table inside Settings | Team page: workload per person, gate roles, system role, active switch, invite |
| Clients | List + detail; engagements "via API" | Account manager, engagement health chips, portal switch that requires a contact email and shows the passcode once |
| Officer | Rules on by default | New rules start off; plain-language rule drafting; scan now |
| AI usage | Shown only in billing | Shown in Copilot and Settings |
| Empty states | Blank tables | Every empty state says what's missing and offers the action |
| Theme | Light only | Light, dark, match system; colour cross-fade |
| Motion | None | Slow shimmer skeletons on load; quick page/drawer/dialog transitions; press, check and grow micro-interactions; respects reduce-motion |

## Removed from view

- In-product Design system page (design system is delivered separately).
- Developer facts in Settings (models, endpoints, tests) and internal notes in Documentation.
- Consultant view / Work view toggle.

## Not in the prototype yet (live product has them)

Admin console (tenants, plans) · white-label branding · client portal screens themselves · guest approval links · item Gantt with critical path · lifecycle template editor · per-item proofs and subitems · Slack digest delivery. These stay in the product; the prototype focuses on the PMO user's daily flows.

## Heuristic evaluation pass (10 Dec 2026)

Second iteration, after an audit against Nielsen's 10 usability heuristics.

| Heuristic | Problem found | Change |
| --- | --- | --- |
| Visibility of status | Three red counts (Home 10, bell 6, project 7) read as one number | Red badge only for "needs you"; Tasks shows open count in grey; bell is a dot; every count has a tooltip |
| | Disabled buttons looked broken (faded brand blue) | Disabled primary buttons are grey; forms say what's missing instead of disabling silently |
| | "Changes save as you go" never confirmed a save | Item drawer shows a "Saved" tick after each change |
| Match with the real world | Login said "Opex PMO" under the Obelion PMO logo | "Sign in to Obelion PMO · Opex workspace" |
| | Phase shown as "In release · Post-Release" | "Shipped in v0.9.0" / "In UAT · v1.0.0" |
| | RAID, gate, drift, chain, scope, SoD unexplained | ⓘ tooltips with one-sentence definitions where each term first appears |
| | "Structure" button on quick capture | "Add", with a live preview of what will be created |
| User control | Vision and KPI values looked like always-on inputs | Read as text until hover/focus |
| | Property changes couldn't be undone | Phase, blocked, owner, release, priority changes toast with Undo |
| | Status and phase overlapped (Done vs Ready for UAT) | Status follows the phase; only Blocked is a manual switch |
| Consistency | High = Overdue = orange; Critical = Blocked = red | Priority is a signal-bars icon; colour is reserved for problems |
| | List/Board switch was tabs on Tasks, segmented on Work | Segmented control everywhere |
| | Native date fields (12/20/2026) | One date field that reads 20 Dec 2026 |
| | Native and custom dropdowns mixed | One quiet select style; inline selects show a chevron on hover only |
| | Primary actions in different places | Page action top-right in the header; section actions at the section's right edge, secondary style |
| Error prevention | Approve gate, re-freeze scope, send report, disconnect integrations had no confirmation | Confirmation dialogs that say what changes and what can't be undone |
| | Forms validated only on submit | Inline field errors on login and the new-project wizard |
| Recognition over recall | Work board cards showed only a project letter | Project name on hover; group by project |
| | Board hid sideways scroll | Edge fade; columns fill the width |
| | Filters reset on every visit | Backlog, Work board and Tasks remember filters and view |
| Flexibility | Shortcuts undiscoverable | "?" opens a shortcuts sheet; also in the user menu |
| | No bulk edit | Select rows in Backlog, change phase/owner/release/priority at once (one Undo) |
| | Mouse-only lists | ↑↓/j k to move, Enter to open, x to select in Backlog, Work list, Decisions |
| Minimalist design | "Feature" tag on every row | Type is an icon; only Bugs carry colour |
| | Up to three tags per card | One signal per item: Blocked, else Overdue |
| | Briefing was a paragraph wall | Four labelled lines, each a link |
| | Dense project header | Status · client · lead · next release; Health moved into Overview |
| | SoD warning repeated | Full callout on the project; one-line reminder on Home |
| Error recovery | Generic "Nothing found" / "No account" | Errors say what happened and what to do; filtered empty states offer Clear filters |
| Help | No first-run guidance | Getting started checklist (hides when complete or dismissed) |
| | Copilot suggestions the same everywhere | Suggestions change with the page and tab |
| Accessibility | Faint text 2.8:1 contrast | Raised to 4.5:1+ in light and dark |
| | 14–18 px avatars | 20 px minimum, name on hover |
| | 24 px icon buttons | 32 px hit area |
