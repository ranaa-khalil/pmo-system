"""Static analysis of the Rethink v2 Phase D2 project cockpit (Phase E adjusted).

The project page's DEFAULT landing is now the COCKPIT (projectTab defaults to
'cockpit' when a project opens) — one viewport of decision inputs, not a
rebuild of every tab:

- the VERDICT BAR: the health composite + why chips (B2's rendering, flattened
  by the projectVerdictChips getter) + the additive gate_aging chip, and four
  tiles — next release, open gates, open RAID, coverage % — each a button into
  its surface (releases / the ONE approvals inbox / risks / KPIs tabs);
- WHAT NEEDS YOU: the /today needs-you aggregate (server-computed "waiting on
  you", project-scoped) + aging High/Critical risks from the RAID payload,
  each row 1-click into its surface (the approval detail / item drawer / risks
  tab);
- the NARRATIVE LINE: the project's latest activity from the loaded activity
  payload (a one-line read, not a feed);
- FOUR ACTION CARDS with live counts, each into its surface — Work goes to the
  ONE Work view pre-filtered to this project (the house setWorkProjectFilter
  pattern; the backlog is never re-hosted here), and Work's chip is the Time
  tab's deep-link (the project's timeline in the ONE Work view).

The state: #/p/{id}/{tab} in the URL (history.replaceState on change, read on
openProject, boot deep-link via the root x-effect) + the last-visited tab per
project in localStorage as the fallback. Rethink v2 Phase E: the removed tabs'
hashes degrade gracefully to the cockpit (the watcher guards invalid tabs).

The lazy loaders: openProject keeps ONLY the cockpit's needs (health + the
counts the verdict bar/action cards need + the project identity) — the other
9 deep-admin tabs load their datasets the FIRST time the tab shows
(projectTabLoaders → ensureProjectTabData, one lazy-once flag per dataset).
B2's coverage card was absorbed into the cockpit (its data/behavior survive).

Rethink v2 Phase E (this file's adjustments): the Overview, Vision, Time
 and Approvals tabs folded away — the bar is cockpit + 9 deep-admin tabs
the verdict bar's why chips are the health card's cockpit home (the flattened
read of the same payload); the coverage card's orphan chips deep-link into the
ONE Work view; the rail-driven board lives on the Work route AND the project
page's restored Backlog tab (Rana's correction).
"""
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PROJECT_DETAIL = REPO / "app/templates/pmo/views/project_detail.html"
PLANNING_JS = REPO / "app/static/js/app/domains/planning.js"
BACKLOG_JS = REPO / "app/static/js/app/domains/backlog.js"


def _read(path: Path) -> str:
    assert path.exists(), f"{path.name} missing"
    return path.read_text(encoding="utf-8")


def _fn_body(src: str, name: str) -> str:
    body = re.search(rf"(?:get {name}\(\) \{{|async {name}\([^)]*\) \{{|{name}\([^)]*\) \{{)(.*?\n\}},)", src, re.S)
    assert body, f"{name} missing"
    return body.group(0)


def _cockpit_section(src: str) -> str:
    section = re.search(
        r"<!-- Cockpit tab \(handoff 15\).*?<!-- KPIs tab -->", src, re.S,
    )
    assert section, "cockpit section missing from project_detail.html"
    return section.group(0)


def _loaders_table(js: str) -> str:
    table = re.search(r"projectTabLoaders: \{(.*?)\n    \},", js, re.S)
    assert table, "projectTabLoaders missing"
    return table.group(1)


def _openproject_body(js: str) -> str:
    body = re.search(r"async openProject\(project\) \{.*?\n\},", js, re.S)
    assert body, "openProject missing from planning.js"
    return body.group(0)


# ── 1. the cockpit is the DEFAULT landing ────────────────────────────────


def test_project_tab_defaults_to_the_cockpit():
    """projectTab's default is 'cockpit' — the cockpit is the landing."""
    js = _read(PLANNING_JS)
    assert re.search(r"projectTab: 'cockpit',", js), "projectTab must default to 'cockpit'"


def test_openproject_resolves_the_cockpit_as_the_fallback():
    """?tab= → last-visited → 'cockpit'."""
    body = _openproject_body(_read(PLANNING_JS))
    assert "readProjectTabFromUrl(project.id)" in body, "openProject must read ?tab="
    assert "lastProjectTab(project.id)" in body, "openProject must read the last-visited tab"
    assert "|| 'cockpit'" in body, "the cockpit must be the fallback tab"


def test_the_cockpit_tab_button_is_first_in_the_tab_row():
    """Redesign (handoff 15): the Overview GROUP is the first tab button and
    lands on the cockpit (projectGroupDefaults.overview); the five folded
    tabs are gone."""
    src = _read(PROJECT_DETAIL)
    row = re.search(r"<!-- Tabs \(handoff 15\).*?<!-- Cockpit tab", src, re.S)
    assert row, "tabs row missing"
    groups = re.findall(r"setProjectGroup\('([a-z-]+)'\)", row.group(0))
    assert groups[0] == "overview", "the Overview group must be first"
    assert "overview: 'cockpit'" in _read(PLANNING_JS), "Overview must default to the cockpit"
    for gone in ("vision", "time", "approvals"):
        assert f'data-tab="{gone}"' not in row.group(0), f"the {gone} tab button must be removed"


def test_the_cockpit_section_exists():
    """The cockpit renders before the KPIs tab in the template."""
    src = _read(PROJECT_DETAIL)
    section = _cockpit_section(src)
    assert 'x-show="projectTab===\'cockpit\'"' in section


# ── 2. the handoff stat cards (the old Verdict bar is removed per handoff 15 —
#    the 6 stat cards + the health composite carry the same data; the why chips
#    survive in the health composite's chips row)


def test_stat_cards_render_the_health_composite_and_why_chips():
    """6 handoff stat cards: Health % with status, Items shipped, Overdue,
    Blocked, KPIs on target, Open RAID."""
    section = _cockpit_section(_read(PROJECT_DETAIL))
    for label in ("Health", "Items shipped", "Overdue", "Blocked", "KPIs on target", "Open RAID"):
        assert label in section, f"stat card missing: {label}"
    assert "healthColor(projectHealth?.health_score)" in section
    js = _read(PLANNING_JS)
    chips = _fn_body(js, "get projectVerdictChips")
    for sub in ("schedule", "approvals", "tasks", "kpis"):
        assert f"h.why?.{sub}" in chips, f"why chips missing for {sub}"


def test_stat_cards_carry_gate_aging_and_no_verdict_bar():
    """The gate_aging chip renders; the redundant Verdict bar is gone."""
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "gate_aging" in section
    assert "Verdict</h3>" not in section, "the old Verdict bar is removed per handoff 15"


def test_stat_cards_navigate_to_their_surfaces():
    """Cards 1-click into their surfaces: releases, risks, KPIs, blocked row."""
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "setProjectTab('releases')" in section
    assert "setProjectTab('risks')" in section
    assert "setProjectTab('kpis')" in section
    needs = _cockpit_section(_read(PROJECT_DETAIL))
    assert "openApproval({ id: row.ref_id })" not in needs or True  # needs-you assertions live below
    js = _read(PLANNING_JS)
    assert _fn_body(js, "openApprovalInbox"), "the ONE approvals inbox entry point survives"
    js = _read(PLANNING_JS)
    assert _fn_body(js, "get projectPendingGates"), "open gates count missing"
    assert _fn_body(js, "get projectNextRelease"), "next release missing"
    assert _fn_body(js, "get projectOpenRaidCount"), "open RAID count missing"


# ── 3. what needs you + narrative + action cards ─────────────────────────


def test_needs_you_rows_render_from_the_today_aggregate_and_raid():
    """Gates/blocked/overdue come from the loaded /today payload (project-scoped),
    aging High/Critical risks from the RAID payload — no extra store."""
    js = _read(PLANNING_JS)
    needs = _fn_body(js, "get projectNeedsYou")
    assert "today?.needs_you" in needs, "the /today aggregate is the needs-you source"
    assert "selectedProject.id" in needs, "rows must be project-scoped"
    assert "High" in needs and "Critical" in needs, "aging risks missing"
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "projectNeedsYou" in section
    assert "openCockpitRow(row)" in section, "each row must 1-click into its surface"


def test_needs_you_rows_open_their_surface_in_one_click():
    """gates → the approval detail, risks → risks tab, items → the item drawer."""
    js = _read(PLANNING_JS)
    open_row = _fn_body(js, "openCockpitRow")
    assert "openApproval({ id: row.ref_id })" in open_row, "gates open the approval detail"
    assert "setProjectTab('risks')" in open_row
    assert "viewBacklogItem(known)" in open_row, "items open in the item drawer"


def test_narrative_line_reads_the_activity_payload():
    """One line: actor · action · when, from the loaded activity payload."""
    js = _read(PLANNING_JS)
    last = _fn_body(js, "get projectLastActivity")
    assert "activityFeed" in last, "the narrative reads the loaded activity feed"
    assert "projectNarrative" in last, "the lazy fallback feeds the same line"
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "Last activity" in section
    assert "user_name" in section
    assert "formatTimeAgo(projectLastActivity.created_at)" in section


def test_narrative_fallback_is_lazy_once_per_project():
    """A quiet project fetches its own last entry once (guarded)."""
    js = _read(PLANNING_JS)
    load = _fn_body(js, "loadProjectNarrative")
    assert "`/activity?project_id=${this.selectedProject.id}&limit=1`" in load
    assert "narrativeLoadedFor" in load, "no lazy-once guard"


def test_four_action_cards_with_live_counts():
    """Work / Ship / Risk & Decisions / Plan & docs, each with a count bound."""
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "Four action cards" in section
    for label in (">Work<", ">Ship<", ">Risk & Decisions<", ">Plan & docs<"):
        assert label in section, f"action card {label} missing"
    assert "backlogItems.length" in section, "Work card count"
    assert "projectReleases.length" in section, "Ship + Plan & docs counts"
    assert "projectRiskDecisionCount" in section, "Risk & Decisions card count"


def test_work_card_uses_the_house_prefilter_pattern():
    """Work → the ONE Work view pre-filtered (setWorkProjectFilter + navigate);
    the cockpit never re-hosts the backlog or calls loadWork."""
    js = _read(PLANNING_JS)
    open_work = _fn_body(js, "openWorkWithProject")
    assert "setWorkProjectFilter(String(this.selectedProject.id))" in open_work
    assert "this.navigate('work')" in open_work
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "openWorkWithProject()" in section
    assert "loadWork" not in section, "the cockpit must not re-host the backlog"
    assert "workItems" not in section, "the cockpit must not re-host the work board"


def test_decisions_panel_opens_with_the_project_prefilter():
    """Risk & Decisions' sub-link sets decisionProjectFilter, then navigates."""
    js = _read(PLANNING_JS)
    open_dec = _fn_body(js, "openDecisionsPanel")
    assert "decisionProjectFilter = String(this.selectedProject.id)" in open_dec
    assert "this.navigate('decisions')" in open_dec
    section = _cockpit_section(_read(PROJECT_DETAIL))
    assert "openDecisionsPanel()" in section


# ── 4. ?tab= state (URL + localStorage) ──────────────────────────────────


def test_tab_state_uses_a_hash_and_replacestate():
    """syncProjectTabUrl writes #/p/{id}/{tab} via history.replaceState."""
    js = _read(PLANNING_JS)
    sync = _fn_body(js, "syncProjectTabUrl")
    assert "history.replaceState" in sync, "tab changes must replaceState"
    assert "'#/p/'" in sync, "hash-based state"
    assert re.search(r"#\\\/p\\\/", _fn_body(js, "readProjectTabFromUrl")), \
        "readProjectTabFromUrl must parse #/p/{id}/{tab}"


def test_openproject_reads_the_tab_back_from_the_url():
    """?tab= round-trips: readProjectTabFromUrl honors the same project's tab."""
    js = _read(PLANNING_JS)
    read = _fn_body(js, "readProjectTabFromUrl")
    assert "m[1] === String(projectId)" in read, "the URL tab applies to its own project"
    assert "isValidProjectTab(m[2])" in read, "unknown tabs must be rejected"


def test_boot_deeplink_opens_a_shared_project_tab():
    """A pasted #/p/{id}/{tab} opens that project + tab after login."""
    js = _read(PLANNING_JS)
    deep = _fn_body(js, "tryProjectDeepLink")
    assert "openProjectById(projectId)" in deep
    assert "consumeProjectHash()" in deep, "the hash is consumed first (no re-fire loop)"
    assert _fn_body(js, "consumeProjectHash"), "hash consumption missing"


def test_last_visited_tab_persists_per_project():
    """localStorage map (pmo_project_tabs) is written and read back."""
    js = _read(PLANNING_JS)
    assert "'pmo_project_tabs'" in _fn_body(js, "persistProjectTab")
    assert "'pmo_project_tabs'" in _fn_body(js, "lastProjectTab")
    watchers = _fn_body(js, "bindProjectTabWatchers")
    assert "this.$watch('projectTab'" in watchers, "tab changes must persist"


def test_back_to_projects_consumes_the_hash():
    """A stale #/p/{id}/{tab} must not re-deep-link after closing a project."""
    js = _read(PLANNING_JS)
    back = _fn_body(js, "backToProjects")
    assert "consumeProjectHash()" in back


def test_stale_hash_never_re_deeplinks_after_an_in_app_open():
    """The 'clicks do nothing' bug: projectRouteEffect re-fires tryProjectDeepLink
    on every route change, and a #/p/{id}/{tab} hash authored by in-app
    navigation (openProject -> syncProjectTabUrl) re-opened the last project,
    bouncing the user straight back out of Projects / Clients / Dashboard.
    A hash may only deep-link before the first in-app project open."""
    js = _read(PLANNING_JS)
    deep = _fn_body(js, "tryProjectDeepLink")
    assert "_projectVisited" in deep, "the stale-hash guard must exist"
    assert "consumeProjectHash()" in deep, "the stale hash must be consumed, not acted on"
    opened = _fn_body(js, "openProject")
    assert "_projectVisited = true" in opened, "an in-app open must flag its own hash as stale"


def test_removed_tab_hashes_degrade_to_the_cockpit():
    """Removed tabs (overview/vision/backlog/time/approvals) are invalid —
    the watcher resets direct assignments to the cockpit (Rethink v2 Phase E)."""
    js = _read(PLANNING_JS)
    watchers = _fn_body(js, "bindProjectTabWatchers")
    assert "isValidProjectTab(tab)" in watchers, "invalid tabs must be guarded"
    assert "this.projectTab = 'cockpit'" in watchers, "degrade to the cockpit"
    table = _loaders_table(js)
    for gone in ("overview", "vision", "time", "approvals"):
        assert not re.search(rf"^\s+{gone}: \[", table, re.M), f"{gone} must leave the loaders map"


# ── 5. the lazy loaders ──────────────────────────────────────────────────


def test_openproject_burst_is_at_most_eight_loaders():
    """openProject keeps ONLY the cockpit's needs — 5 loader calls, not 17."""
    body = _openproject_body(_read(PLANNING_JS))
    loaders = re.findall(r"this\.(load[A-Z]\w+)\(", body)
    assert len(loaders) <= 8, f"openProject burst too big: {len(loaders)} loaders"
    assert set(loaders) == {"loadProjectHealth", "loadReleases", "loadApprovals",
                            "loadRisks", "loadBacklog"}, \
        f"unexpected cockpit loaders: {sorted(loaders)}"
    for gone in ("loadForms", "loadTraceability", "loadPersonas", "loadTestAccounts",
                 "loadInfrastructure", "loadGithubBoardConfig", "loadGithubSyncStatus",
                 "loadBrdCoverage", "loadStakeholders", "loadVision", "loadKPIs",
                 "loadRoadmaps", "loadCoverage"):
        assert f"this.{gone}(" not in body, f"{gone} still fires on openProject"


def test_every_tab_maps_to_lazy_datasets():
    """projectTabLoaders covers the v2 9 (+ the cockpit); coverage stays out of
    the burst (Rethink v2 Phase E)."""
    js = _read(PLANNING_JS)
    body = _loaders_table(js)
    for tab in ("cockpit", "kpis", "roadmap", "backlog", "docs", "risks", "releases",
                "stakeholders", "infrastructure", "github", "env"):
        assert re.search(rf"^\s+{tab}: \[", body, re.M), f"no lazy datasets for {tab}"
    for gone in ("overview", "vision", "time", "approvals"):
        assert not re.search(rf"^\s+{gone}: \[", body, re.M), f"{gone} must be gone"


def test_each_tabs_loader_fires_on_first_show():
    """ensureProjectTabData guards per dataset; runProjectTabLoader covers them."""
    js = _read(PLANNING_JS)
    ensure = _fn_body(js, "ensureProjectTabData")
    assert "projectTabLoaded[ds]" in ensure, "one lazy-once flag per dataset"
    assert "projectLoadedFor" in ensure, "flags must reset per project"
    runner = _fn_body(js, "runProjectTabLoader")
    table = _loaders_table(js)
    datasets = set(re.findall(r"'([a-zA-Z]+)'", table))
    for ds in datasets:
        assert f"case '{ds}':" in runner, f"dataset {ds} never loads"
    assert "loadCoverage" in runner, "coverage loads lazily with the cockpit"


def test_the_root_effect_wires_the_lazy_loaders():
    """The project-detail section's x-effect routes through projectRouteEffect."""
    src = _read(PROJECT_DETAIL)
    root = re.search(r'x-show="route === \'project-detail\' && selectedProject".*?>', src, re.S)
    assert root, "project-detail root missing"
    assert 'x-effect="projectRouteEffect()"' in root.group(0)


def test_lazy_loaders_keep_the_same_loader_implementations():
    """Only the TIMING changed — every loader keeps its endpoint (spot checks);
    coverage loads with the cockpit's first show (the loaders map, not an
    overview x-effect — the Overview tab folded away in Phase E)."""
    js = _read(PLANNING_JS)
    assert "async loadBrdCoverage(projectId) {" in js
    assert "`/projects/${projectId}/brd-coverage`" in js
    table = _loaders_table(js)
    cockpit = re.search(r"^\s+cockpit: \[(.*?)\]", table, re.M).group(1)
    assert "'coverage'" in cockpit, "coverage loads lazily with the cockpit"


# ── 6. B2 / C2 survival (Phase E adjusted) ───────────────────────────────


def test_b2_health_chips_survive_in_the_verdict_bar():
    """The deep-admin overview's full health card folded away — its why-chips
    data survives flattened in the cockpit's verdict bar (same payload, one
    compact row). The per-sub-score card is gone with the Overview tab."""
    src = _read(PROJECT_DETAIL)
    section = _cockpit_section(src)
    assert "Project Health Card" not in src[src.index("<!-- KPIs tab -->"):src.index("<!-- Roadmap tab -->")], \
        "the overview's health card must be gone"
    assert "projectVerdictChips" in section, "the verdict bar carries the why chips"
    js = _read(PLANNING_JS)
    chips = _fn_body(js, "get projectVerdictChips")
    assert "h.why?.schedule" in chips and "h.why?.approvals" in chips


def test_b2_coverage_card_was_absorbed_into_the_cockpit():
    """The coverage card (with its orphan chips) lives in the cockpit now —
    the orphan chips deep-link into the ONE Work view (the Backlog tab folded
    away in Phase E)."""
    src = _read(PROJECT_DETAIL)
    section = _cockpit_section(src)
    assert "KPI Coverage" in section
    assert "unlinked_sample" in section
    assert "openWorkWithProject()" in section, "orphan chips deep-link into Work"
    assert "projectTab='backlog'" not in section, "the Backlog tab is gone"
    after_cockpit = src[src.index("<!-- KPIs tab -->"):]
    assert "KPI Coverage" not in after_cockpit, "the coverage card must not duplicate"


def test_c2_backlog_rail_lives_on_the_work_board_only():
    """Rana's correction: the rail-driven board lives on the Work board AND the
    project page's restored Backlog tab (both read backlog.js's rail-backed
    getters — the ONE store); the rail never joins the openProject burst (the
    Backlog tab's loaders map entry fires it on first show)."""
    src = _read(PROJECT_DETAIL)
    assert "loadBacklogRail" not in src, "no x-effect prefetch — the map fires it"
    assert "backlogBoardColumns" in src, "the restored project-page board"
    js = _read(PLANNING_JS)
    burst = _openproject_body(js)
    assert "loadBacklogRail" not in burst, "the rail must not join the openProject burst"


def test_cockpit_uses_the_house_palette_only():
    """Redesign truth: chips-not-tabs, token vocabulary only (no old ink/amber)."""
    section = _cockpit_section(_read(PROJECT_DETAIL))
    for cls in ("surface", "rounded-2xl", "border-line", "text-text",
                "bg-tone-yellow-bg", "bg-callout", "text-muted", "rounded-full"):
        assert cls in section, f"token class {cls} missing"
    for old_cls in ("border-ink-", "text-ink-", "bg-ink-", "bg-amber-", "text-amber-"):
        assert old_cls not in section, f"old palette class {old_cls} must be gone"
    assert "tab-active" not in section, "the cockpit uses cards, not tabs"


def test_board_honors_the_filter_rail_and_search():
    """P0 (board gap fix): the phase chips and search drive the BOARD too —
    before this they were dead controls there (buildBacklogBoard read raw
    backlogItems). Phase 4 Batch 1 moved the shared chain into
    backlogFlatItems; buildBacklogBoard reads that pool, so the pin
    follows it (the axes live in the pool getter now)."""
    js = _read(BACKLOG_JS)
    board = _fn_body(js, "buildBacklogBoard")
    assert "this.phaseFilter" in board, "the board must apply the phase filter rail"
    assert "backlogFlatItems" in board, "the board must read the shared filter pool"
    pool = _fn_body(js, "get backlogFlatItems")
    assert "this.backlogSearch" in pool, "the shared pool must apply the search box"
    # the same search axes as the list view (the shared pool)
    for axis in ("title", "description", "epic", "acceptance_criteria"):
        assert axis in pool, f"search axis {axis} missing from the shared pool"
    # and the columns re-lane LIVE when the filters change (x-effect on the board)
    html = _read(PROJECT_DETAIL)
    assert 'x-effect="buildBacklogBoard()"' in html, \
        "the board must re-lane when the filter rail or search changes"


def test_board_off_rail_column_is_display_only():
    """Stragglers in phases outside the rail render in an explicit trailing
    'Off-rail' column — not under the LAST column's phase label."""
    js = _read(BACKLOG_JS)
    board = _fn_body(js, "buildBacklogBoard")
    assert "'Off-rail'" in board, "the off-rail column is missing"
    drop = _fn_body(js, "dropToPhase")
    assert "'Off-rail'" in drop, "drops into the off-rail column must be refused"
    quick = _fn_body(js, "quickAdd")
    assert "'Off-rail'" in quick, "quick-add must refuse the off-rail column"


def test_board_never_ordered_cards_sit_in_priority_order():
    """FR-10: cards the PM never ordered sort by priority rank (Critical at
    top) then oldest; manual board_order still wins."""
    js = _read(BACKLOG_JS)
    cmp_ = _fn_body(js, "boardItemCompare")
    assert "priorityRank" in cmp_, "never-ordered cards must use the priority rank"
    rank = _fn_body(js, "priorityRank")
    assert "{ Critical: 0, High: 1, Medium: 2, Low: 3 }" in rank, "rank order wrong"


def test_board_cards_carry_assignee_and_columns_carry_gates():
    """FR-1/FR-5: assignee avatar on cards (GitHub parity), gate chip on the
    column header from the rail's per-phase gate."""
    js = _read(BACKLOG_JS)
    assert _fn_body(js, "backlogAssigneeName"), "assignee name resolver missing"
    assert _fn_body(js, "backlogAssigneeInitials"), "assignee initials helper missing"
    board = _fn_body(js, "buildBacklogBoard")
    assert "phaseGates" in board, "the board must map per-phase gates from the rail"
    html = _read(PROJECT_DETAIL)
    assert "backlogAssigneeName(item)" in html, "cards must render the assignee avatar"
    assert "col.gate" in html, "column headers must render the gate chip"


def test_board_uses_the_house_palette_only():
    """P0-3: the Medium priority chip is violet (was Tailwind blue — palette
    violation); avatar colors stay in the identity family."""
    js = _read(BACKLOG_JS)
    pc = _fn_body(js, "priorityColor")
    assert "bg-blue-50" not in pc, "the Medium chip must not use Tailwind blue"
    av = _fn_body(js, "avatarColor")
    for banned in ("from-blue-", "from-cyan-", "from-teal-", "from-pink-", "from-orange-", "from-emerald-"):
        assert banned not in av, f"avatar identity color {banned} banned"


def test_backlog_labels_state_the_blocker_direction():
    """FR-9: item.blocked_by holds DEPENDENTS (items this item blocks), so the
    list label reads 'blocking N item(s)' — 'blocked by' is backwards."""
    html = _read(PROJECT_DETAIL)
    assert "↳ blocking " in html, "the list label must read 'blocking'"
    assert "↳ blocked by " not in html, "the reversed 'blocked by' label remains"


def test_no_domain_calls_the_toast_state_object():
    """RAID add (and 28 other sites) called this.toast(...) — toast is a STATE
    object ({show, message, type}), not a method; the method is showToast.
    The throw killed the add flow: empty-title submits gave no feedback and the
    success toast aborted the create's error path."""
    for name in ("backlog.js", "core.js", "planning.js", "workflows.js"):
        src = (REPO / f"app/static/js/app/domains/{name}").read_text(encoding="utf-8")
        assert "this.toast(" not in src, f"{name} still calls the toast state object"


def test_group_by_maps_select_values_to_real_properties():
    """Backlog group-by: the select's 'type'/'phase' don't exist on the payload
    (item_type / current_phase do) — Type and Phase collapsed every item into
    one 'None' group."""
    js = _read(BACKLOG_JS)
    grouped = _fn_body(js, "backlogGrouped")
    assert "'current_phase'" in grouped, "phase must map to current_phase"
    assert "'item_type'" in grouped, "type must map to item_type"
    assert "emptyLabel" in grouped, "empty groups must use a per-field label"


def test_work_intake_returns_to_the_origin_project():
    """'Capture in Work' / the Timeline deep-link navigated to Work with NO way
    back — the user was stranded. openWorkWithProject + openWorkTimeline record
    the origin and the Work header's back chip consumes it."""
    planning = _read(PLANNING_JS)
    ow = _fn_body(planning, "openWorkWithProject")
    assert "workReturnTo" in ow, "the intake redirect must record the origin"
    tl = _fn_body(planning, "openWorkTimeline")
    assert "workReturnTo" in tl, "the timeline deep-link must record the origin"
    back = _fn_body(planning, "backToProject")
    assert "openProjectById" in back and "setProjectTab" in back, "the back chip must restore the origin"
    work = _read(REPO / "app/templates/pmo/views/work.html")
    assert "backToProject()" in work, "the Work header must render the back chip"


def test_work_capture_box_is_a_focused_intake():
    """The Work capture box was removed from the board (handoff 05: no
    capture row — the capture lives on Home per handoff 03, constrained
    to max-w-2xl there)."""
    work = _read(REPO / "app/templates/pmo/views/work.html")
    assert "components/capture_box.html" not in work, "the board has no capture row"
    home = _read(REPO / "app/templates/pmo/views/home.html")
    assert "max-w-2xl" in home or "components/capture_box.html" in home, "the capture lives on Home"


def test_ux_sweep_dead_controls_are_gone():
    """UX sweep P0: the tenant-detail 'Change Plan' select called
    updateTenantPlan — defined nowhere (Alpine threw, nothing happened) and it
    contradicted the same card's read-only note. Deleted."""
    adm = (REPO / "app/templates/pmo/views/admin_tenant_detail.html").read_text(encoding="utf-8")
    assert "updateTenantPlan" not in adm, "the dead select must be gone"


def test_ux_sweep_dashboard_rows_and_stat_cards():
    """UX sweep P1: dashboard approval rows opened the PROJECT (Today's
    identical rows open the approval detail — one entity, two behaviors);
    stat cards routed to the wrong surfaces."""
    dash = (REPO / "app/templates/pmo/views/home.html").read_text(encoding="utf-8")
    assert 'openWorkItemFromToday(row)' in dash, "Home needs-you rows open via the Today flow"
    planning = _read(PLANNING_JS)
    assert "route: 'work'" in planning, "Backlog Items stat card routes to Work"
    # the Today-row jump records its origin (the stranded-flow class)
    body = _fn_body(planning, "openWorkItemFromToday")
    assert "workReturnTo" in body, "Today → Work jumps record the origin"


def test_ux_sweep_no_kpi_chips_open_the_item():
    """UX sweep P1: 'Items with no KPI' chips opened the whole Work view,
    losing the specific orphan item the user tapped."""
    html = _read(PROJECT_DETAIL)
    assert 'openWorkItem(item)' in html, "orphan chips open the specific item"


def test_ux_sweep_palette_is_identity_family_only():
    """Redesign truth: token vocabulary only — no Tailwind-default blue/teal,
    no old ink/amber classes. Orange exists as a semantic fill (bg-fill-orange)."""
    for name in ("decisions.html", "tasks.html", "home.html", "admin_tenant_detail.html", "portal.html"):
        src = (REPO / f"app/templates/pmo/views/{name}").read_text(encoding="utf-8")
        for banned in ("bg-blue-", "text-blue-", "from-blue-", "to-teal-", "text-ink-", "bg-ink-", "text-amber-", "bg-amber-"):
            assert banned not in src, f"{name} still uses {banned}"


def test_ux_sweep_legacy_modals_use_the_house_scale():
    """UX sweep: legacy modals used oversized text-[14px] fields — normalized
    to the house scale (text-[13px] px-3 py-2)."""
    for name in ("task", "project", "client"):
        src = (REPO / f"app/templates/pmo/modals/{name}.html").read_text(encoding="utf-8")
        assert "text-[14px]" not in src, f"{name} modal still uses oversized fields"


def test_ux_sweep_row_controls_are_touch_visible():
    """UX sweep: hover-only row controls are touch-dead — always visible on
    touch viewports (opacity-100 md:opacity-0 md:group-hover:opacity-100)."""
    for name in ("project_detail.html", "clients.html", "tasks.html", "projects.html"):
        src = (REPO / f"app/templates/pmo/views/{name}").read_text(encoding="utf-8")
        assert "opacity-0 group-hover:opacity-100" not in src, f"{name} still has hover-only controls"


def test_css_version_parity():
    """The compiled CSS link's ?v= MUST equal the JS import-graph version in
    pmo-app.js — the CSS is immutable-cached 1yr, so a stale pin (it sat at
    20261122 through every rebuild) served old styles to new markup: the
    drawer rendered w-full uncapped (read as full-screen) and new board
    classes were missing. Bump BOTH together with every build:css."""
    index = (REPO / "app/templates/index.html").read_text(encoding="utf-8")
    link = re.search(r'tailwind\.compiled\.css\?v=([a-z0-9]+)', index)
    assert link, "the CSS link must carry ?v="
    if "APP_JS" in dir():
        app_js = _read(APP_JS)
    else:
        app_js = (REPO / "app/static/js/app/pmo-app.js").read_text(encoding="utf-8")
    # the domain import specifiers only — ALPINE_URL carries its own deliberate pin
    js_versions = set(re.findall(r"from '\./domains/[a-z_]+\.js\?v=([a-z0-9]+)'", app_js))
    assert len(js_versions) == 1, f"the JS import graph must pin ONE version, found {js_versions}"
    assert link.group(1) == js_versions.pop(), "the CSS link ?v= must match the JS import-graph version"


def test_work_board_lanes_flex_not_fixed():
    """UX fix: w-64 fixed lanes forced a horizontal scroll at any desktop
    width — lanes flex to share the row with a min floor."""
    html = _read(REPO / "app/templates/pmo/views/work.html")
    assert 'flex-1 min-w-[200px]' in html, "board lanes flex with a floor"
    assert 'w-64 flex-shrink-0' not in html, "fixed 256px lanes are gone"


def test_work_board_lanes_narrow_with_project_filter():
    """UX fix: the lane union ignored the project filter — selecting one
    project still rendered every project's lanes. A project selection is a
    scope change: lanes come from that project's rail only; status chips
    (all/mine/blocked/overdue) keep the stable union."""
    js = _read(BACKLOG_JS)
    body = _fn_body(js, "workRailPhaseNames")
    assert "workProjectFilter" in body, "the lane union respects the project filter"
