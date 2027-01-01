// PMO System — app/backlog.js
// Backlog domain of the Alpine pmoApp() store.
// Fragments are verbatim from the original monolith; pmo-app.js assembles them.

export const backlog = {
// ===== Backlog state =====
backlogItems: [],
backlogFormMode: 'feature',  // 'feature' or 'epic'
backlogSearch: '',  // search query for backlog items
boardGroupBy: '',  // list grouping: '' = epic, or type | priority | assignee | phase
workQuickTitle: '',
workQuickType: 'Story',
backlogTypeFilter: '',
backlogStatusFilter: '',
backlogOwnerFilter: '',
backlogQualityFilter: '',  // handoff 18 quality flags: '' | Overdue | No KPI | No criteria
boardMineOnly: false,      // handoff 20 board Mine toggle
boardReleaseFilter: '',    // handoff 20 release filter pills
backlogSelected: [],       // handoff 18 bulk selection (x key + checkboxes)
backlogCursor: -1,         // handoff 18 keyboard cursor (↑↓ to move)
bulkAssignee: '',
    projectViews: [],  // saved views for this project
    viewsLoading: false,
    savingView: false,
    viewSaveName: '',
    activeViewName: '',
releaseItemSearch: '',  // search query for adding backlog items to release
showReleaseItemSearch: false,
// Infrastructure module
infraSubTab: 'overview',
infraOverview: null,
infraEnvironments: [],
infraSecrets: [],
infraAssets: [],
infraServices: [],
infraDatabases: [],
revealedSecrets: {},
secretAuditData: null,
showInfraEnvForm: false,
editingInfraEnvId: null,
infraEnvForm: { name: '', type: 'development', url: '', description: '', status: 'active' },
showInfraSecretForm: false,
editingInfraSecretId: null,
infraSecretForm: { name: '', category: '', environment_id: '', value: '', description: '', expires_at: '' },
showInfraAssetForm: false,
editingInfraAssetId: null,
infraAssetForm: { name: '', asset_type: '', environment_id: '', team: '', status: 'active', cost_monthly: '', metadata_json: '' },
showInfraServiceForm: false,
editingInfraServiceId: null,
infraServiceForm: { name: '', service_type: 'internal', environment_id: '', documentation_url: '' },
showInfraDbForm: false,
editingInfraDbId: null,
infraDbForm: { name: '', db_type: 'postgresql', host: '', port: '', environment_id: '', backup_policy: '' },
phaseFilter: [],  // multi-select phase axis (OR within it) — the rail's phases
get phaseCounts() {
    const counts = {};
    for (const item of (this.backlogItems || [])) {
        counts[item.current_phase] = (counts[item.current_phase] || 0) + 1;
    }
    return counts;
},
get filteredBacklogItems() {
    // Multi-select phase axis: OR within the phase axis (any selected phase
    // matches); the other axes (search, group-by) AND with it downstream.
    if (!this.phaseFilter || !this.phaseFilter.length) return this.backlogItems;
    const selected = this.phaseFilter;
    return this.backlogItems.filter(i => selected.includes(i.current_phase));
},
get requiredRoles() {
    // The 6 gate-keeper roles required by the Release Process V-cycle
    // Aligned to RACI Matrix v2.3
    const defs = [
        {role: 'Product Manager', gate: 'Prepares release notes, UAT gate, PIV', icon: '📋'},
        {role: 'Product Owner', gate: 'Planning gate — requirements sign-off', icon: '🎯'},
        {role: 'Tech Lead', gate: 'In Progress gate — code readiness', icon: '⚙️'},
        {role: 'QA Lead', gate: 'Testing gate — SIT sign-off', icon: '🔬'},
        {role: 'DevOps Lead', gate: 'Pre-Release + Released gates — deployment', icon: '🚀'},
        {role: 'UX Designer', gate: 'UX sign-off gate (if UX required)', icon: '🎨'},
    ];
    // Also check stakeholders (external people assigned with these roles)
    const stakeholderRoles = this.projectStakeholders.map(s => s.role_name);
    return defs.map(d => {
        const assignment = this.projectAssignments.find(a => a.role_name === d.role);
        const stakeholder = this.projectStakeholders.find(s => s.role_name === d.role);
        const assignedName = assignment ? assignment.user_name : (stakeholder ? stakeholder.name : null);
        return {...d, assigned: !!assignedName, assignedName};
    });
},
get requiredRolesAssigned() {
    return this.requiredRoles.filter(r => r.assigned).length;
},
collapsedEpics: [],
expandedEpicDesc: {},  // epic name → true for expanded description
backlogForm: { title: '', description: '', priority: 'Medium', kpi_id: '', epic: '', item_type: 'Feature', primary_actor: '', story_points: null, target_release: '', dependencies: '', depends_on: [] },
availableDeps: [],  // backlog items available to select as dependencies
// GitHub Board integration
githubBoardConfig: { repo: '', project_node_id: '', project_title: '', project_url: '', default_labels: 'from-pmo', auto_export: false, export_trigger_phase: 'Development', issue_title_prefix: '', include_acceptance_criteria: true, include_dependencies: true },
githubProjects: [],  // available GitHub Project V2 boards
githubLoadingProjects: false,
githubBoardUrlInput: '',  // input for pasting a board URL
githubResolvingBoard: false,  // resolving board URL in progress
githubSyncStatus: null,  // sync status for current project
itemSubitems: [],  // sub-items of the drawer item
itemBacklinks: [],  // items whose description references this one (#N)
    itemComments: [],  // drawer comments (Wrike parity)
    itemCommentForm: '',
    subitemRollup: { total: 0, done: 0, pct: 0 },
    newSubitemTitle: '',
    githubSyncingTags: false,  // two-way tag ↔ label sync in progress
githubExportResult: null,  // last export result
githubImportResult: null,  // last import result
githubImporting: false,  // import in progress
editingBacklogId: null,  // track which backlog item is being edited
viewingBacklogItem: null,  // backlog item being viewed in detail modal
suggestedVersion: null,  // auto-suggested next SemVer version
sharedWith: null,  // result of sharing release notes
pdfViewerUrl: null,  // URL for PDF viewer modal
depSearch: '',  // search text for dependency autocomplete
depSearchFocused: false,
filteredDeps: [],  // filtered results for dependency autocomplete
epicForm: { name: '', description: '' },
// ── The phase rail (Rethink v2 C2) — ONE effective lifecycle per project ──
// GET /projects/{id}/backlog/rail serves the effective phases (the tenant's
// template row when one exists, the built-in otherwise). The vocabulary used
// to be hardcoded in three JS literals here — now every surface reads the
// rail: both boards, the filter chips, the steppers, the move menu and the
// advance buttons. No phase name is hardcoded anywhere below.
railCache: {},   // project_id → rail payload { phases, source, item_types }
railLoading: {}, // project_id → true while the fetch is in flight
async loadBacklogRail(projectId, force = false) {
    // Lazy per-project fetch, cached — the x-effect on the backlog tab fires
    // it on first render; the boards re-check it on every build.
    const pid = Number(projectId);
    if (!pid) return null;
    if (!force && this.railCache[pid]) return this.railCache[pid];
    if (this.railLoading[pid]) return null;
    this.railLoading[pid] = true;
    try {
        const rail = await this.api('GET', `/projects/${pid}/backlog/rail`);
        if (rail && Array.isArray(rail.phases)) {
            this.railCache[pid] = rail;
            // A board may have built from observed phases before the rail
            // landed — re-lane the visible board (the loadWork pattern).
            if (Number(this.selectedProject?.id) === pid && this.backlogView === 'board') this.buildBacklogBoard();
            if (this.workViewMode === 'board') this.buildWorkBoard();
            return rail;
        }
    } catch { /* no rail — the observed-phase fallbacks cover it */ }
    finally { this.railLoading[pid] = false; }
    return null;
},
railForProject(projectId) {
    const pid = Number(projectId);
    return pid ? (this.railCache[pid] || null) : null;
},
observedPhaseNames(items) {
    // Fallback when a project has no rail (API failure, offline): distinct
    // current_phase values from the loaded items, in first-appearance
    // order — never a hardcoded list.
    const seen = new Set();
    const names = [];
    for (const it of items || []) {
        const ph = (it.current_phase || it.phase || '').trim();
        if (ph && !seen.has(ph)) { seen.add(ph); names.push(ph); }
    }
    return names;
},
get railProjectId() {
    // Which project's rail the current surface renders: the open drawer wins
    // (the ONE drawer serves both boards and closes to null), then the
    // project-detail item modal, then the selected project.
    const pid = this.selectedWorkItem?.project_id ?? this.viewingBacklogItem?.project_id ?? this.selectedProject?.id;
    return pid != null ? Number(pid) : null;
},
get itemPhases() {
    // Effective item-level phases for the current context — the rail's
    // non-release stages; the items' observed phases when no rail.
    const rail = this.railForProject(this.railProjectId);
    if (rail) return rail.phases.filter(p => !p.is_release_stage).map(p => p.name);
    return this.observedPhaseNames([].concat(this.backlogItems || [], this.workItems || []));
},
get releasePhases() {
    // The rail's real release stages (is_release_stage) for the current
    // context — replaces the hand-mapped In Release/Released buckets.
    const rail = this.railForProject(this.railProjectId);
    if (rail) return rail.phases.filter(p => p.is_release_stage).map(p => p.name);
    return [];
},
get phases() {
    // Every effective rail phase in order (item + release) — phaseIndex reads it.
    const rail = this.railForProject(this.railProjectId);
    if (rail) return rail.phases.map(p => p.name);
    return this.observedPhaseNames([].concat(this.backlogItems || [], this.workItems || []));
},
backlogView: 'list',  // 'list' | 'board' — board is the Kanban by phase
backlogBoardColumns: [],  // [{ phase, items }] built by buildBacklogBoard
dragItem: null,  // { id, fromPhase } while dragging a board card
dragOverPhase: null,  // phase the dragged card is hovering over
dropIndex: null,  // 'before' | 'after' — insert gap while dragging over a card
quickAddPhase: null,  // phase whose quick-add input is open
quickAddTitle: '',  // quick-add input text
quickAddSaving: false,


// ===== Backlog computed: epic list + grouped items =====
get epicOptions() {
    const epics = new Set();
    for (const item of (this.backlogItems || [])) {
        if (item.epic && item.epic !== '—') epics.add(item.epic);
    }
    return Array.from(epics).sort();
},
get milestoneOptions() {
    // Get milestones for the selected project in task form
    if (!this.taskForm.project_id) return [];
    const proj = this.projects.find(p => p.id === this.taskForm.project_id);
    if (!proj || !proj._roadmaps) return [];
    const milestones = [];
    for (const r of proj._roadmaps) {
        if (r.milestones) {
            for (const m of r.milestones) {
                milestones.push({ id: m.id, title: m.title });
            }
        }
    }
    return milestones;
},

get aiGroupedSuggestions() {
    // Group AI features under their epics
    const epics = this.aiModalContent?.suggested_epics || [];
    const features = this.aiModalContent?.suggested_features || [];
    const groups = [];

    // For each suggested epic, find its features
    for (let i = 0; i < epics.length; i++) {
        const epic = epics[i];
        const epicFeatures = [];
        for (let j = 0; j < features.length; j++) {
            if (features[j].epic === epic.title) {
                epicFeatures.push({ ...features[j], _origIdx: j });
            }
        }
        groups.push({ epic, epicIdx: i, features: epicFeatures });
    }

    // Features whose epic is NOT a suggested epic (existing epics)
    const suggestedEpicTitles = epics.map(e => e.title);
    const orphanFeatures = [];
    for (let j = 0; j < features.length; j++) {
        if (!suggestedEpicTitles.includes(features[j].epic)) {
            orphanFeatures.push({ ...features[j], _origIdx: j });
        }
    }
    if (orphanFeatures.length > 0) {
        groups.push({ epic: null, epicIdx: -1, features: orphanFeatures });
    }

    return groups;
},

get backlogGrouped() {
    if (!this.boardGroupBy || this.boardGroupBy === 'epic' || this.boardGroupBy === 'flat') return this.backlogByEpic;
    let items = this.backlogFlatItems;
    const field = this.boardGroupBy;
    // The select's values map to the item's real properties — 'type' and
    // 'phase' don't exist on the payload (item_type / current_phase do);
    // before this Type and Phase collapsed every item into one 'None' group.
    const prop = field === 'phase' ? 'current_phase' : (field === 'type' ? 'item_type' : field);
    const emptyLabel = field === 'phase' ? 'No phase' : (field === 'type' ? 'No type' : 'None');
    const groups = {};
    for (const i of items) {
        let key;
        if (field === 'assignee') key = i.assigned_to_name || 'Unassigned';
        else key = i[prop] || emptyLabel;
        (groups[key] = groups[key] || []).push(i);
    }
    return Object.keys(groups).sort().map(k => ({ key: k, label: k, items: groups[k] }));
},

// Handoff 18 filter bar options
get backlogTypeOptions() {
    return [...new Set(this.backlogItems.map(i => i.item_type).filter(Boolean))].sort();
},
get backlogStatusOptions() {
    return [...new Set(this.backlogItems.map(i => i.status).filter(Boolean))].sort();
},
get backlogOwnerOptions() {
    const seen = new Set();
    const out = [];
    for (const i of this.backlogItems) {
        if (i.assigned_to && i.owner_name && !seen.has(i.assigned_to)) {
            seen.add(i.assigned_to);
            out.push({ id: String(i.assigned_to), name: i.owner_name });
        }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
},
// Handoff 18 item code: project key + id (e.g. PNU-12). The key is the
// first word when it's already an uppercase acronym (PNU Cloud → PNU),
// else the initials of the words.
itemCode(item) {
    if (!item) return '';
    const name = this.selectedProject?.name || '';
    const words = name.split(/\s+/).filter(Boolean);
    let key = '';
    if (words.length && /^[A-Z0-9]{2,5}$/.test(words[0])) {
        key = words[0];
    } else {
        key = words.map(w => w[0]).join('').toUpperCase().slice(0, 3) || 'ITEM';
    }
    return key + '-' + item.id;
},
// Handoff 18 quality flags — the list's Ready column and quality filters.
// Overdue = end_date in the past and the item is not Done (Gantt dates).
isOverdue(item) {
    if (!item || item.status === 'Done' || !item.end_date) return false;
    return new Date(item.end_date + 'T23:59:59') < new Date();
},
itemQualityFlags(item) {
    const flags = [];
    if (this.isOverdue(item)) flags.push('Overdue');
    if (!item.kpi_id) flags.push('Not linked to a KPI');
    if (!item.acceptance_criteria) flags.push('No acceptance criteria');
    // Requirement checks (handoff 22): the three release-gate flags — the
    // flat state every item response carries (requirement_state).
    const rs = item.requirement_state || {};
    if (rs.ready === 'not_ready') flags.push('Requirement not ready');
    if (rs.req_validated === false) flags.push('Requirement not validated');
    if (rs.criteria_validated === false) flags.push('Criteria not validated');
    return flags;
},
itemMatchesQuality(item) {
    const f = this.backlogQualityFilter;
    if (!f) return true;
    if (f === 'Overdue') return this.isOverdue(item);
    if (f === 'No KPI') return !item.kpi_id;
    if (f === 'No criteria') return !item.acceptance_criteria;
    const rs = item.requirement_state || {};
    if (f === 'Req not ready') return rs.ready === 'not_ready';
    if (f === 'Req not validated') return rs.req_validated === false;
    if (f === 'Criteria not validated') return rs.criteria_validated === false;
    return true;
},
// Handoff 18 'Shipped in v0.9.0' badge — the item's target release has
// shipped (release lifecycle terminal state: Released).
shippedRelease(item) {
    if (!item || !item.target_release) return '';
    const rel = (this.projectReleases || []).find(r =>
        (r.version || r.name) === item.target_release && r.status === 'Released');
    return rel ? (rel.version || rel.name) : '';
},
// Handoff 18: the keyboard cursor's item id (row highlight without
// recomputing the flat list per row).
get backlogCursorId() {
    const list = this.backlogFlatList();
    if (this.backlogCursor < 0 || this.backlogCursor >= list.length) return null;
    return list[this.backlogCursor] ? list[this.backlogCursor].id : null;
},
// Visible rows in display order — epic view = each group's epic + features;
// grouped view = each group's items; flat view = the pool.
backlogFlatList() {
    if (this.backlogView !== 'list') return [];
    if (this.boardGroupBy === 'flat') return this.backlogFlatItems;
    if (this.boardGroupBy && this.boardGroupBy !== 'epic') {
        return this.backlogGrouped.flatMap(g => g.items);
    }
    return this.backlogByEpic.flatMap(g => [g.epicItem, ...g.items].filter(Boolean));
},
backlogMoveCursor(dir) {
    const list = this.backlogFlatList();
    if (!list.length) return;
    if (this.backlogCursor < 0) this.backlogCursor = dir > 0 ? 0 : list.length - 1;
    else this.backlogCursor = Math.min(list.length - 1, Math.max(0, this.backlogCursor + dir));
    this.$nextTick(() => {
        const rows = document.querySelectorAll('[data-backlog-row]');
        const row = rows[Math.min(this.backlogCursor, rows.length - 1)];
        if (row) row.scrollIntoView({ block: 'nearest' });
    });
},
backlogToggleSelect(id) {
    const i = this.backlogSelected.indexOf(id);
    if (i >= 0) this.backlogSelected.splice(i, 1);
    else this.backlogSelected.push(id);
},
// Handoff 18 bulk bar: advance phase / assign / delete on the selection.
async bulkAdvancePhase() {
    const targets = this.backlogItems.filter(i => this.backlogSelected.includes(i.id) && this.canAdvanceItem(i.current_phase));
    for (const t of targets) {
        try { await this.advanceBacklogItem(t.id); } catch (e) { /* keep going */ }
    }
    this.backlogSelected = [];
},
async bulkAssign() {
    if (!this.bulkAssignee) return;
    const targets = this.backlogItems.filter(i => this.backlogSelected.includes(i.id));
    for (const t of targets) {
        try {
            await this.api('PATCH', `/backlog/${t.id}`, { assigned_to: this.bulkAssignee === 'unassigned' ? null : this.bulkAssignee });
        } catch (e) { /* keep going */ }
    }
    this.bulkAssignee = '';
    this.backlogSelected = [];
    if (this.selectedProject) await this.loadBacklog(this.selectedProject.id);
    this.showToast('Selection updated', 'success');
},
async bulkDelete() {
    const targets = this.backlogItems.filter(i => this.backlogSelected.includes(i.id));
    for (const t of targets) {
        try { await this.deleteBacklogItem(t.id); } catch (e) { /* keep going */ }
    }
    this.backlogSelected = [];
},
get visibleBacklogCount() {
    // Handoff 18 meta line: 'Showing N of N' — counts follow the active view.
    if (this.backlogView === 'list' && this.boardGroupBy === 'flat') return this.backlogFlatItems.length;
    if (this.backlogView === 'list' && this.boardGroupBy && this.boardGroupBy !== 'epic') {
        return this.backlogGrouped.reduce((n, g) => n + g.items.length, 0);
    }
    return this.backlogByEpic.reduce((n, g) => n + g.items.length + (g.epicItem ? 1 : 0), 0);
},
// One shared filter chain — the pool every Work view reads (epic groups,
// group-by, flat table, board). Quality flags + the handoff 18 filter bar.
get backlogFlatItems() {
    let items = this.phaseFilter ? this.filteredBacklogItems : this.backlogItems;
    if (this.backlogTypeFilter) items = items.filter(i => (i.item_type || '') === this.backlogTypeFilter);
    if (this.backlogStatusFilter) items = items.filter(i => (i.status || '') === this.backlogStatusFilter);
    if (this.backlogOwnerFilter) items = items.filter(i => String(i.assigned_to || '') === this.backlogOwnerFilter);
    if (this.backlogQualityFilter) items = items.filter(i => this.itemMatchesQuality(i));
    if (this.backlogSearch && this.backlogSearch.trim()) {
        const q = this.backlogSearch.trim().toLowerCase();
        items = items.filter(i =>
            (i.title || '').toLowerCase().includes(q) ||
            (i.description || '').toLowerCase().includes(q) ||
            (i.epic || '').toLowerCase().includes(q) ||
            (i.acceptance_criteria || '').toLowerCase().includes(q) ||
            (i.primary_actor || '').toLowerCase().includes(q) ||
            (i.item_type || '').toLowerCase().includes(q)
        );
    }
    return items;
},
get backlogByEpic() {
    let items = this.backlogFlatItems;
    const epicItems = items.filter(i => i.item_type === 'Epic');
    const featureItems = items.filter(i => i.item_type !== 'Epic');
    const groups = {};

    // First, create groups from existing epic items
    for (const e of epicItems) {
        groups[e.epic || e.title] = { epicItem: e, items: [] };
    }
    // Group features by their epic field
    for (const item of featureItems) {
        const epicName = item.epic && item.epic !== '—' ? item.epic : 'Uncategorized';
        if (!groups[epicName]) groups[epicName] = { epicItem: null, items: [] };
        groups[epicName].items.push(item);
    }
    // Return as array, with Uncategorized last
    const entries = Object.entries(groups).map(([epic, data]) => ({ epic, ...data }));
    entries.sort((a, b) => {
        if (a.epic === 'Uncategorized') return 1;
        if (b.epic === 'Uncategorized') return -1;
        return a.epic.localeCompare(b.epic);
    });
    return entries;
},

// Avatar colors based on name
avatarColor(name) {
    // Handoff tone pairs (bg-tone-X-bg + text-tone-X), dark-aware.
    const colors = [
        'bg-tone-purple-bg text-tone-purple',
        'bg-tone-blue-bg text-tone-blue',
        'bg-tone-red-bg text-tone-red',
        'bg-tone-yellow-bg text-tone-yellow',
        'bg-tone-pink-bg text-tone-pink',
        'bg-tone-green-bg text-tone-green',
    ];
    const hash = name.charCodeAt(0) % colors.length;
    return colors[hash];
},

renderMarkdown(text) {
    if (!text) return '';
    const autolinkRefs = (html) => html.replace(/#(\d+)/g, '<a data-item-id="$1" class="item-ref cursor-pointer font-medium text-brand-600 hover:text-brand-700 hover:underline" title="Open item #$1">#$1</a>');
    try {
        if (typeof marked !== 'undefined') {
            marked.setOptions({ breaks: true, gfm: true });
            return autolinkRefs('<div class="md-content">' + marked.parse(text) + '</div>');
        }
    } catch(e) {}
    // Fallback: convert newlines to <br>
    return autolinkRefs('<div class="md-content">' + text.replace(/\n/g, '<br>') + '</div>');
},

// Requirement checks (handoff 21/22): the drawer's panel. The bundle lives
// on the fresh item row (openWorkItem → /backlog/{id}); the stamping
// endpoints return the replacement bundle, so the panel updates in place.
get workRequirement() {
    return this.workDetail?.item?.requirement || null;
},
async setRequirementReady(value) {
    try {
        const resp = await this.api('POST', `/backlog/${this.selectedWorkItem.id}/requirement-ready`, { value });
        if (this.workDetail?.item) this.workDetail.item.requirement = resp.requirement;
        this.showToast(value === null ? 'Following the rule again' : (value === 'ready' ? 'Marked ready (by hand)' : 'Marked not ready (by hand)'), 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
async validateRequirement(who, clear) {
    try {
        const resp = await this.api('POST', `/backlog/${this.selectedWorkItem.id}/validate-requirement`, { who, clear: !!clear });
        if (this.workDetail?.item) this.workDetail.item.requirement = resp.requirement;
        this.showToast(clear ? 'Sign-off removed' : 'Requirement validation signed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
async validateCriteria(who, clear) {
    try {
        const resp = await this.api('POST', `/backlog/${this.selectedWorkItem.id}/validate-criteria`, { who, clear: !!clear });
        if (this.workDetail?.item) this.workDetail.item.requirement = resp.requirement;
        this.showToast(clear ? 'Sign-off removed' : 'Criteria validation signed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
// Dependencies (handoff 21): '+ Add a dependency…' over the project's flat
// items, minus the item itself and its existing dependencies.
get workDependencyOptions() {
    const self = this.selectedWorkItem;
    if (!self) return [];
    const existing = new Set([
        ...((this.workDetail?.item?.depends_on || []).map(d => d.id)),
        ...((self.depends_on || []).map(d => d.id)),
    ]);
    return (this.backlogFlatItems || []).filter(i => i.id !== self.id && !existing.has(i.id));
},
async addWorkDependency(depId) {
    try {
        const resp = await this.api('POST', `/backlog/${this.selectedWorkItem.id}/dependencies/${depId}`);
        if (this.workDetail?.item) this.workDetail.item.depends_on = resp.depends_on;
        if (this.selectedWorkItem) this.selectedWorkItem.depends_on = resp.depends_on;
        this.workDependencyPickerOpen = false;
        this.showToast('Dependency added', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
async removeWorkDependency(depId) {
    try {
        const resp = await this.api('DELETE', `/backlog/${this.selectedWorkItem.id}/dependencies/${depId}`);
        if (this.workDetail?.item) this.workDetail.item.depends_on = resp.depends_on;
        if (this.selectedWorkItem) this.selectedWorkItem.depends_on = resp.depends_on;
        this.showToast('Dependency removed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
async openItemRef(id) {
    // Open a #N reference — fetch the item if it is not already loaded
    const known = (this.backlogItems || []).find(i => i.id === Number(id));
    if (known) { this.viewBacklogItem(known); return; }
    try {
        const item = await this.api('GET', `/backlog/${id}`);
        if (item) this.viewBacklogItem(item);
    } catch { this.showToast('Item #' + id + ' was deleted or is not visible', 'error'); }
},

async loadBacklinks(itemId) {
    if (!itemId) return;
    try {
        this.itemBacklinks = await this.api('GET', `/backlog/${itemId}/backlinks`);
    } catch { this.itemBacklinks = []; }
},
async loadItemComments(itemId) {
    this.itemComments = []; this.itemCommentForm = '';
    if (!itemId) return;
    try {
        this.itemComments = await this.api('GET', `/backlog/${itemId}/comments`);
    } catch { this.itemComments = []; }
},

async addItemComment() {
    const body = (this.itemCommentForm || '').trim();
    const target = this.selectedWorkItem ?? this.viewingBacklogItem;
    if (!body || !target) return;
    try {
        await this.api('POST', `/backlog/${target.id}/comments`, { body });
        this.itemCommentForm = '';
        await this.loadItemComments(target.id);
        this.showToast('Comment added', 'success');
    } catch (e) { this.showToast(e.message || 'Could not add comment', 'error'); }
},


applyBranding() {
    const b = this.tenantBranding;
    if (!b) return;
    if (b.primary_color) {
        const hex = b.primary_color;
        const r = parseInt(hex.slice(1,3), 16);
        const g = parseInt(hex.slice(3,5), 16);
        const bl = parseInt(hex.slice(5,7), 16);
        document.documentElement.style.setProperty('--brand-r', r);
        document.documentElement.style.setProperty('--brand-g', g);
        document.documentElement.style.setProperty('--brand-b', bl);
        document.documentElement.style.setProperty('--brand-color', hex);
    }
    if (b.app_name) {
        document.title = b.app_name + ' — PMO System';
    }
},

resetBranding() {
    // Clear tenant branding — restore PMO System defaults
    this.tenantBranding = null;
    document.documentElement.style.removeProperty('--brand-r');
    document.documentElement.style.removeProperty('--brand-g');
    document.documentElement.style.removeProperty('--brand-b');
    document.documentElement.style.removeProperty('--brand-color');
    document.title = 'PMO System';
},

async init() {
    // Check for reset token in URL (from email link)
    const urlParams = new URLSearchParams(window.location.search);
    const resetToken = urlParams.get('reset_token');
    if (resetToken) {
        this.forgotPasswordToken = resetToken;
        // Auto-open the reset form so the user can set a new password
        this.showForgotPassword = true;
        this.forgotPasswordStep = 'reset';
        // Clean the URL
        window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Load tenant branding from subdomain (if not already injected by server)
    if (!this.tenantBranding) {
        try {
            this.tenantBranding = await this.api('GET', '/branding');
            this.applyBranding();
        } catch { /* root domain — no branding */ }
    } else {
        this.applyBranding();
    }

    // Check for stored token
    const token = localStorage.getItem('pmo_token');
    if (token) {
        this.authToken = token;
        try {
            const user = await this.api('GET', '/auth/me');
            this.currentUser = user;
            this.isLoggedIn = true;
        } catch {
            localStorage.removeItem('pmo_token');
            this.authToken = null;
        }
    }
    // A client portal session survives a page refresh.
    if (!this.isLoggedIn && localStorage.getItem('pmo_portal_token')) {
        this.portalMode = true;
        this.loadPortal();
    }
    if (this.isLoggedIn) {
        if (this.isSuperAdmin) {
            // Super admin: load admin dashboard, skip tenant data
            this.resetBranding();  // Super admin: no tenant branding
            this.route = 'admin-dashboard';
            await this.loadAdminInsights();
            await this.loadAdminPlans();
            this.loadProfileStats();  // no active tenant -> zeroed stats
            this.pcLoadMe();
        } else {
            // Tenant user: load tenant branding + workspace data
            await this.loadTenant();  // Load branding for sidebar/logo
            this.applyBranding();  // Apply CSS variables + title
            await Promise.all([this.loadClients(), this.loadProjects(), this.loadDashboard(), this.loadRoles(), this.loadUsers(), this.loadNotifications(), this.loadActivity(), this.checkAIStatus(), this.loadPreferences(), this.loadProfileStats(), this.loadAnnouncement()]);
            // Poll notifications every 30 seconds
            setInterval(() => this.loadNotifications(), 30000);
        }
        // URL routing (screens 02/03/05): a shared path like /tasks or
        // /decisions boots straight into that view. Project hash deep-links
        // (#/p/{id}/{tab}) keep working via the projectRouteEffect.
        this.initFromURL();
        // Keyboard hub (⌘K / ⌘J / ⌘\ / ?) — bound on restore too (login()
        // binds it, but a restored session never went through login()).
        this.initPaletteShortcuts();
        this.initTheme();
        if (!this._popstateBound) {
            this._popstateBound = true;
            window.addEventListener('popstate', () => this.initFromURL());
        }
    }
    // One sign-in per browser: when another tab signs in or out as someone
    // else, this tab follows it instead of keeping (and later restoring) the old one.
    const tokenUser = (t) => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch { return null; } };
    window.addEventListener('storage', (e) => {
        if (e.key !== 'pmo_token' || e.newValue === this.authToken) return;
        if (e.newValue && this.authToken && tokenUser(e.newValue) === tokenUser(this.authToken)) {
            this.authToken = e.newValue;  // same person, fresher token
            return;
        }
        if (!e.newValue) { window.location.replace('/login'); return; }
        window.location.reload();
    });
    // Sliding session: refresh the token before the 8h expiry (at 6h mark),
    // then keep it fresh every 30 minutes of activity.
    const REFRESH_MS = 30 * 60 * 1000;
    setInterval(async () => {
        if (!this.isLoggedIn || document.hidden) return;  // only active tabs
        try {
            // Another tab signed someone else in: never write over that.
            if (localStorage.getItem('pmo_token') !== this.authToken) return;
            const res = await this.api('POST', '/auth/refresh');
            if (res && res.access_token && localStorage.getItem('pmo_token') === this.authToken) {
                this.authToken = res.access_token;
                localStorage.setItem('pmo_token', res.access_token);
            }
        } catch { /* 401 handled by api() — logs the user out */ }
    }, REFRESH_MS);

    setInterval(() => {
        this.currentTime = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    }, 60000);
},


// ===== Backlog =====
async loadBacklog() {
    try {
        this.backlogItems = await this.api('GET', `/projects/${this.selectedProject.id}/backlog`);
        this.loadAvailableDeps(this.selectedProject.id, this.editingBacklogId || 0);
    } catch {
        this.backlogItems = [];
    }
},

// Quick add (handoff 18): type a title and press Enter
async quickAddWorkItem() {
    const title = (this.workQuickTitle || '').trim();
    if (!title) return;
    try {
        await this.api('POST', `/projects/${this.selectedProject.id}/backlog`, {
            project_id: this.selectedProject.id,
            title,
            item_type: this.workQuickType || 'Story',
            priority: 'Medium',
            current_phase: 'Requirements',
            status: 'Draft',
        });
        this.workQuickTitle = '';
        await this.loadBacklog();
        this.showToast('Item added', 'success');
    } catch (e) {
        this.showToast(e.message || 'Could not add the item', 'error');
    }
},

async saveBacklogItem(saveAndNew = false) {
    try {
        if (this.backlogFormMode === 'epic') {
            // Create an epic as a BacklogItem with item_type='Epic'
            const epicName = this.epicForm.name.trim();
            if (!epicName) { this.showToast('Epic name is required', 'error'); return; }
            await this.api('POST', `/projects/${this.selectedProject.id}/backlog`, {
                project_id: this.selectedProject.id,
                title: epicName,
                description: this.epicForm.description || '',
                item_type: 'Epic',
                epic: epicName,
                priority: 'Medium',
                current_phase: 'Requirements',
                status: 'Draft',
            });
            this.epicForm = { name: '', description: '' };
            await this.loadBacklog();
            if (saveAndNew) {
                this.showToast('Epic saved — add another', 'success');
            } else {
                this.backlogFormMode = 'feature';
                this.showBacklogForm = false;
                this.showToast('Epic added', 'success');
            }
        } else {
            // Feature / Story mode
            const pendingDeps = [...(this.backlogForm.depends_on || [])];
            const created = await this.api('POST', `/projects/${this.selectedProject.id}/backlog`, {
                project_id: this.selectedProject.id,
                title: this.backlogForm.title,
                description: this.backlogForm.description,
                priority: this.backlogForm.priority,
                kpi_id: this.backlogForm.kpi_id || null,
                epic: this.backlogForm.epic,
                item_type: this.backlogForm.item_type,
                primary_actor: this.backlogForm.primary_actor,
                story_points: this.backlogForm.story_points || null,
                target_release: this.backlogForm.target_release,
                acceptance_criteria: this.backlogForm.acceptance_criteria,
                dependencies: this.backlogForm.dependencies,
            });
            // Add any pending dependencies collected during creation
            for (const dep of pendingDeps) {
                try {
                    await this.api('POST', `/backlog/${created.id}/dependencies`, { depends_on_id: dep.id });
                } catch(e) { /* skip if fails */ }
            }
            this.editingBacklogId = created.id;
            this.loadAvailableDeps(this.selectedProject.id, created.id);
            const savedEpic = this.backlogForm.epic;
            await this.loadBacklog();
            if (saveAndNew) {
                // Keep epic + actor for rapid entry, clear the rest
                this.backlogForm = {
                    title: '', description: '', priority: this.backlogForm.priority,
                    kpi_id: this.backlogForm.kpi_id, epic: savedEpic,
                    item_type: this.backlogForm.item_type, primary_actor: this.backlogForm.primary_actor,
                    story_points: null, target_release: this.backlogForm.target_release,
                    dependencies: '', depends_on: [],
                };
                this.showToast('Item saved — add another', 'success');
            } else {
                this.backlogForm = { title: '', description: '', priority: 'Medium', kpi_id: '', epic: '', item_type: 'Feature', primary_actor: '', story_points: null, target_release: '', dependencies: '', depends_on: [] };
                this.showBacklogForm = false;
                this.showToast('Backlog item added — manage dependencies below', 'success');
            }
        }
    } catch (e) {
        this.showToast(e.message, 'error');
    }
},

addFeatureToEpic(epicName) {
    this.backlogFormMode = 'feature';
    this.backlogForm.epic = epicName;
    this.backlogForm.item_type = 'Feature';
    // Scroll to form
    this.$nextTick(() => {
        const form = document.getElementById('backlog-form');
        if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
},

toggleEpic(epicName) {
    const idx = this.collapsedEpics.indexOf(epicName);
    if (idx >= 0) {
        this.collapsedEpics.splice(idx, 1);
    } else {
        this.collapsedEpics.push(epicName);
    }
},

toggleEpicDesc(epicName) {
    this.expandedEpicDesc[epicName] = !this.expandedEpicDesc[epicName];
},

async sendBackToDev(id) {
    try {
        await this.api('POST', `/backlog/${id}/send-back`);
        await this.loadBacklog();
        const open = this.selectedWorkItem ?? this.viewingBacklogItem;
        if (open && String(open.id) === String(id)) {
            const fresh = this.backlogItems.find(i => i.id === id);
            if (fresh) { this.viewingBacklogItem = fresh; if (this.selectedWorkItem) this.selectedWorkItem = {...this.selectedWorkItem, ...fresh}; }
        }
        this.showToast('Sent back to Development', 'info');
    } catch (e) {
        this.showToast(e.message, 'error');
    }
},

async advanceBacklogItem(id) {
    try {
        await this.api('POST', `/backlog/${id}/advance`);
        await this.loadBacklog();
        this.showToast('Phase advanced', 'success');
    } catch (e) {
        this.showToast(e.message, 'error');
    }
},

// ─── Board view (Kanban by phase) ───
buildBacklogBoard() {
    // One column per effective item phase; items grouped by current_phase.
    // Epic-type items are not on the board (they're groupings, not work).
    // The vocabulary comes from the project's rail (Rethink v2 C2) — the
    // tenant template's phases on any project type; the items' observed
    // phases when no rail exists. Never a hardcoded list.
    const pid = this.selectedProject?.id;
    if (pid != null) this.loadBacklogRail(pid);  // lazy + cached; re-lanes on arrival
    const rail = this.railForProject(pid);
    // The pool honors the SAME phase-filter rail and search box the list uses —
    // before this the chips and search were dead controls on the board (they
    // never reached buildBacklogBoard). GitHub-parity filter behavior.
    let pool = this.backlogFlatItems.filter(i => i.item_type !== 'Epic');
    if (this.phaseFilter && this.phaseFilter.length) {
        pool = pool.filter(i => this.phaseFilter.includes(i.current_phase));
    }
    // Handoff 20: Mine toggle + release filter pills on the board.
    if (this.boardMineOnly && this.currentUser) {
        const mine = pool.filter(i => !i.assigned_to || String(i.assigned_to) === String(this.currentUser.id));
        if (mine.length) pool = mine;
    }
    if (this.boardReleaseFilter) {
        pool = pool.filter(i => (i.target_release || '') === this.boardReleaseFilter);
    }
    const lanePhases = rail
        ? rail.phases.filter(p => !p.is_release_stage).map(p => p.name)
        : this.observedPhaseNames(pool);
    const phaseGates = rail ? new Map(rail.phases.filter(p => !p.is_release_stage && p.gate).map(p => [p.name, p.gate])) : new Map();
    this.backlogBoardColumns = lanePhases.map(phase => ({
        phase,
        gate: phaseGates.get(phase) || null,
        items: pool.filter(i => (i.current_phase || '') === phase).sort((a, b) => this.boardItemCompare(a, b)),
    }));
    // Stragglers in phases outside the rail (legacy values) get an explicit
    // trailing column — they used to render under the LAST column's phase
    // label, showing items in phases they are not in.
    const known = new Set(lanePhases);
    const stragglers = pool.filter(i => !known.has(i.current_phase || ''));
    if (stragglers.length) {
        this.backlogBoardColumns.push({
            phase: 'Off-rail',
            gate: null,
            items: stragglers.sort((a, b) => this.boardItemCompare(a, b)),
        });
    }
},
boardCount(phase) {
    const col = (this.backlogBoardColumns || []).find(c => c.phase === phase);
    return col ? col.items.length : 0;
},
// Lane sort: manual board_order first (lower = higher), never-ordered cards
// by created_at ascending (oldest at top, newest at bottom of the tail).
boardItemCompare(a, b) {
    const ao = a.board_order, bo = b.board_order;
    if (ao != null && bo != null) return ao - bo;
    if (ao != null) return -1;
    if (bo != null) return 1;
    // Never-ordered cards: priority rank first (Critical at top), then oldest.
    // Manual board_order always wins — the PM's arrangement is deliberate.
    const pr = this.priorityRank(a.priority) - this.priorityRank(b.priority);
    if (pr !== 0) return pr;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
},
// Lower = more urgent. Cards the PM never ordered sit in priority order.
priorityRank(priority) {
    return { Critical: 0, High: 1, Medium: 2, Low: 3 }[priority] ?? 2;
},
// Assignee on board cards (GitHub parity): the store loads /users at login.
backlogAssigneeName(item) {
    if (!item || item.assigned_to == null) return null;
    const u = (this.users || []).find(x => String(x.id) === String(item.assigned_to));
    return u ? (u.name || u.full_name || u.email || null) : null;
},
backlogAssigneeInitials(name) {
    if (!name) return '';
    const parts = String(name).trim().split(/\s+/);
    return ((parts[0] || '')[0] || '') + ((parts[1] || '')[0] || '');
},
dragStart(item, fromPhase) {
    this.dragItem = { id: item.id, fromPhase };
},
dragEnd() {
    this.dragItem = null;
    this.dragOverPhase = null;
    this.dropIndex = null;
},
allowDrop(phase) {
    this.dragOverPhase = phase;
},
cardDragOver(item, colPhase, ev) {
    // Compute the insert gap: above or below the hovered card
    if (!this.dragItem) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    this.dropIndex = (ev.clientY - rect.top) < rect.height / 2 ? 'before' : 'after';
    this.dragOverPhase = colPhase;
},
cardDrop(item, colPhase, ev) {
    // Drop on a card = insert at its gap (same lane) or phase change (cross-lane)
    if (!this.dragItem) return;
    const movedId = this.dragItem.id;
    if (this.dragItem.fromPhase !== colPhase) { this.reorderCard(movedId, colPhase, null, null); return; }
    if (item.id === movedId) { this.dragEnd(); return; }  // dropped on itself — no-op
    if (this.dropIndex === 'before') this.reorderCard(movedId, colPhase, item.id, null);
    else this.reorderCard(movedId, colPhase, null, item.id);
},
async reorderCard(movedId, colPhase, beforeId, afterId) {
    // Cross-lane drops (phase change) delegate to dropToPhase
    if (this.dragItem && this.dragItem.fromPhase !== colPhase) {
        const phase = colPhase;
        this.dropIndex = null;
        await this.dropToPhase(phase);
        return;
    }
    this.dragEnd();
    if (!movedId || !this.selectedProject) return;
    const col = (this.backlogBoardColumns || []).find(c => c.phase === colPhase);
    if (!col) return;
    const ids = col.items.map(i => i.id).filter(id => id !== movedId);
    let idx;
    if (beforeId != null) idx = ids.indexOf(beforeId);
    else if (afterId != null) idx = ids.indexOf(afterId) + 1;
    else idx = ids.length;
    if (idx < 0) idx = ids.length;
    ids.splice(idx, 0, movedId);
    // Persist the full lane order as per-lane counters
    const payload = ids.map((id, pos) => ({ id, board_order: pos }));
    try {
        await this.api('PUT', '/backlog/board-order', { order: payload });
        await this.loadBacklog();
        this.buildBacklogBoard();
    } catch (e) { this.showToast(e.message, 'error'); }
},
async dropToPhase(phase) {
    if (!this.dragItem || !this.selectedProject) { this.dragEnd(); return; }
    const { id, fromPhase } = this.dragItem;
    this.dragEnd();
    if (phase === fromPhase) return;
    // The Off-rail column is display-only — items keep their legacy phase
    if (phase === 'Off-rail') {
        this.showToast('Off-rail items keep their legacy phase', 'info');
        return;
    }
    // Release-level items are managed by the release workflow — don't drag them
    if (this.releasePhases.includes(phase) || this.releasePhases.includes(fromPhase)) {
        this.showToast('Release stages are managed by the release workflow', 'info');
        return;
    }
    try {
        await this.api('PUT', `/backlog/${id}`, { current_phase: phase });
        // Optimistic refresh: rebuild the board from fresh data
        await this.loadBacklog();
        this.buildBacklogBoard();
        if (phase === 'Development') this.showToast('Moved to Development — syncing to GitHub', 'success');
        else this.showToast(`Moved to ${phase}`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},
openBoard() {
    this.backlogView = 'board';
    this.buildBacklogBoard();
},

// ─── ONE Work view board (buildBacklogBoard generalized over workItems) ───
// Renders the cross-project work list into lanes whose meaning depends on
// workGroupBy: Phase → drop moves the item, Assignee → drop assigns,
// Epic/Type → drop regroups. Every write goes behind the ONE
// PUT /backlog/{id} (routers/backlog.py update_backlog_item) — no new API,
// no page reload, one re-query per mutation.
workBoardColumns: [],  // [{ key, label, kind, items }] built by buildWorkBoard
workDragItem: null,  // { id, fromLane } while dragging a Work card
workDragOverLane: null,  // lane the dragged card is hovering over
workRailPhaseNames() {
    // Union of the effective item phases across the projects present in the
    // work dataset (workItems — unfiltered, so lanes stay stable under the
    // filter chips), each project's rail order preserved (Rethink v2 C2).
    // Rails load lazily per project; the loader re-lanes when they land.
    // No rail at all → the items' observed phases.
    // A PROJECT filter narrows the dataset's scope — lanes then come from that
    // project's rail only (status chips all/mine/blocked/overdue keep the
    // stable union; a project selection is a scope change, not a filter).
    const pids = [];
    const seen = new Set();
    const source = this.workProjectFilter
        ? (this.workItems || []).filter(i => String(i.project_id) === String(this.workProjectFilter))
        : (this.workItems || []);
    for (const it of source) {
        const pid = Number(it.project_id);
        if (pid && !seen.has(pid)) { seen.add(pid); pids.push(pid); }
    }
    const names = [];
    const have = new Set();
    let anyRail = false;
    for (const pid of pids) {
        this.loadBacklogRail(pid);  // lazy, cached — the loader re-lanes on arrival
        const rail = this.railCache[pid];
        if (!rail) continue;
        anyRail = true;
        for (const p of rail.phases) {
            if (p.is_release_stage || have.has(p.name)) continue;
            have.add(p.name);
            names.push(p.name);
        }
    }
    if (anyRail) return names;
    return this.observedPhaseNames(this.workItems || []);
},
priorityBarClass(priority, bar) {
        // Proto 05 card: 4 bars, fill count by priority (Low 1 / Medium 2 /
        // High 3 / Critical 4); Critical fills red, the rest muted.
        const n = priority === 'Critical' ? 4 : priority === 'High' ? 3
            : priority === 'Low' ? 1 : 2;
        if (bar > n) return 'bg-tone-gray-bg';
        return priority === 'Critical' ? 'bg-tone-red' : 'bg-muted';
    },

    itemInitials(name) {
        if (!name) return '';
        return name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
    },

    buildWorkBoard() {
    // One lane per group; Epic-type items are not work (they're groupings)
    const pool = this.workFiltered.filter(i => i.item_type !== 'Epic');
    const groupBy = this.workGroupBy || 'phase';
    if (groupBy === 'phase') {
        // Phase lanes from the rail: the union of the effective item phases
        // across the projects in the work pool, in rail order — cross-project
        // boards mix template vocabularies. Stragglers (legacy values) tail
        // the last lane, same as the per-project board.
        const lanePhases = this.workRailPhaseNames();
        this.workBoardColumns = lanePhases.map(phase => ({
            key: phase, label: phase, kind: 'phase',
            items: pool.filter(i => (i.current_phase ?? i.phase ?? '') === phase).sort((a, b) => this.boardItemCompare(a, b)),
        }));
        const known = new Set(lanePhases);
        const stragglers = pool.filter(i => !known.has(i.current_phase ?? i.phase ?? ''));
        if (stragglers.length && this.workBoardColumns.length) {
            this.workBoardColumns[this.workBoardColumns.length - 1].items.push(...stragglers);
        }
        // Blocked lane (handoff 05's standing 6th column): blocked items leave
        // their phase lane and gather in a dedicated red-badged lane at the end.
        // Always rendered, like the phase lanes — an empty Blocked lane is real
        // state, not an omission.
        const blockedItems = pool.filter(i => i.blocked);
        const bset = new Set(blockedItems.map(i => i.id));
        for (const lane of this.workBoardColumns) {
            if (lane.kind === 'phase') lane.items = lane.items.filter(i => !bset.has(i.id));
        }
        this.workBoardColumns.push({
            key: 'blocked', label: 'Blocked', kind: 'blocked',
            items: blockedItems.sort((a, b) => this.boardItemCompare(a, b)),
        });
        return;
    }
    this.workBoardColumns = this.workGroupLanes(pool, groupBy);
},
workLaneFor(item, groupBy) {
    // Lane key + label for one item under a group-by.
    // Assignee lanes key on the user id ('unassigned' sweeps the value to null);
    // Epic/Type lanes key on the value ('—' lane clears it).
    if (groupBy === 'assignee') {
        if (item.assigned_to == null) return { key: 'unassigned', label: 'Unassigned' };
        return { key: String(item.assigned_to), label: item.assigned_to_name || 'User #' + item.assigned_to };
    }
    if (groupBy === 'project') {
        const label = item.project || this.projectName(item.project_id) || '—';
        return { key: String(item.project_id ?? '—'), label };
    }
    const field = groupBy === 'epic' ? 'epic' : 'item_type';
    const value = (item[field] || '').trim();
    return { key: value || '—', label: value || 'No ' + groupBy };
},
workGroupLanes(items, groupBy) {
    // Group items into { key, label, kind, items } lanes — shared by Board and List
    const lanes = [];
    const byKey = {};
    for (const it of items) {
        const entry = this.workLaneFor(it, groupBy);
        if (!byKey[entry.key]) {
            byKey[entry.key] = { key: entry.key, label: entry.label, kind: groupBy, items: [] };
            lanes.push(byKey[entry.key]);
        }
        byKey[entry.key].items.push(it);
    }
    lanes.sort((a, b) => {
        const tailA = a.key === '—' || a.key === 'unassigned';
        const tailB = b.key === '—' || b.key === 'unassigned';
        if (tailA !== tailB) return tailA ? 1 : -1;
        return a.label.localeCompare(b.label);
    });
    return lanes;
},
get workListGrouped() {
    // List view shares the group-by chips: sections per value, payload order inside
    return this.workGroupLanes(this.workFiltered, this.workGroupBy || 'phase');
},
get workListGroups() {
    // proto 18: the List body groups by epic; Flat renders one table
    if (this.workListFlat) return [{ key: 'flat', label: '', items: this.workFiltered }];
    const groups = new Map();
    for (const it of this.workFiltered) {
        const k = it.epic || 'No epic';
        if (!groups.has(k)) groups.set(k, { key: k, label: k, items: [] });
        groups.get(k).items.push(it);
    }
    return [...groups.values()];
},
get workFlatList() {
    // Cursor order = the rendered order (groups flattened)
    return this.workListGroups.flatMap(g => g.items);
},
setWorkListFlat(v) {
    this.workListFlat = v;
    this.workCursor = -1;
},
workListCursorMove(dir) {
    const list = this.workFlatList;
    if (!list.length) return;
    this.workCursor = Math.max(0, Math.min(list.length - 1, (this.workCursor < 0 ? (dir > 0 ? -1 : 0) : this.workCursor) + dir));
},
workListEnter() {
    const it = this.workFlatList[this.workCursor];
    if (it) this.openWorkItem(it);
},
workListSelect() {
    const it = this.workFlatList[this.workCursor];
    if (!it) return;
    if (this.workSelected.has(it.id)) this.workSelected.delete(it.id);
    else this.workSelected.add(it.id);
},
workPriorityChip(p) {
    if (p === 'Critical') return 'bg-tone-red-bg text-tone-red';
    if (p === 'High') return 'bg-tone-orange-bg text-tone-orange';
    if (p === 'Low') return 'bg-tone-gray-bg text-faint';
    return 'bg-tone-gray-bg text-muted';
},
workRelFormat(rel) {
    // proto 18: 'v0.9.0' verbatim
    return rel || '\u2014';
},
async workQuickAdd() {
    // Quick add: type a title and press Enter (proto 18) — project-scoped
    const title = (this.workQuickText || '').trim();
    if (!title) return;
    if (!this.workProjectFilter) {
        this.showToast('Pick a project in the filters first \u2014 quick add lands in that project', 'info');
        return;
    }
    try {
        await this.api('POST', `/projects/${this.workProjectFilter}/backlog`, { title, item_type: this.workQuickType, project_id: Number(this.workProjectFilter) });
        this.workQuickText = '';
        this.showToast('Item added', 'success');
        this.loadWork();
    } catch (e) {
        console.error('workQuickAdd', e);
        this.showToast('Could not add the item', 'error');
    }
},
exportWorkCSV() {
    // CSV export of the filtered list (proto 18 toolbar)
    const cols = ['Code', 'Title', 'Project', 'Type', 'Phase', 'Status', 'Priority', 'Release', 'Owner', 'GitHub'];
    const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = this.workFiltered.map(it => [
        it.item_code || ('#' + it.id), it.title, it.project, it.item_type || 'Feature',
        it.phase || it.current_phase || '', it.status || '', it.priority || '',
        it.target_release || '', it.assigned_to_name || '',
        it.github_issue_number ? ('#' + it.github_issue_number + ' ' + (it.github_state || '')) : '',
    ].map(esc).join(','));
    const csv = [cols.map(esc).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'work.csv';
    a.click();
    URL.revokeObjectURL(a.href);
},
workLaneLabel(laneKey) {
    const lane = (this.workBoardColumns || []).find(l => l.key === laneKey);
    return lane ? lane.label : laneKey;
},
workDragStart(item, laneKey) {
    this.workDragItem = { id: item.id, fromLane: laneKey };
},
workDragEnd() {
    this.workDragItem = null;
    this.workDragOverLane = null;
},
workAllowDrop(laneKey) {
    this.workDragOverLane = laneKey;
},
async workDropToLane(laneKey) {
    if (!this.workDragItem) return;
    const { id, fromLane } = this.workDragItem;
    this.workDragEnd();
    if (laneKey === fromLane) return;
    const item = (this.workItems || []).find(i => i.id === id);
    if (!item) return;
    const groupBy = this.workGroupBy || 'phase';
    // What a drop MEANS depends on the group-by chips (GitHub-boards parity):
    // Phase lanes move, Assignee lanes assign, Epic/Type lanes regroup.
    let payload = null;
    let message = '';
    if (groupBy === 'phase') {
        // Release-level items are managed by the release workflow — don't drag them
        if (this.releasePhases.includes(laneKey) || this.releasePhases.includes(fromLane)) {
            this.showToast('Release stages are managed by the release workflow', 'info');
            return;
        }
        payload = { current_phase: laneKey };
        message = 'Moved to ' + laneKey;
    } else if (groupBy === 'assignee') {
        const unassign = laneKey === 'unassigned';
        payload = { assigned_to: unassign ? null : Number(laneKey) };
        message = unassign ? 'Assignee cleared' : 'Assigned to ' + this.workLaneLabel(laneKey);
    } else if (groupBy === 'epic') {
        payload = { epic: laneKey === '—' ? null : laneKey };
        message = laneKey === '—' ? 'Removed from its epic' : 'Moved to ' + laneKey;
    } else if (groupBy === 'type') {
        payload = { item_type: laneKey === '—' ? null : laneKey };
        message = laneKey === '—' ? 'Type cleared' : 'Moved to ' + laneKey;
    }
    if (!payload) return;
    // Optimistic: land the change locally, revert on failure; then ONE re-query.
    const prev = { ...item };
    Object.assign(item, payload);
    if (groupBy === 'assignee') {
        item.assigned_to_name = payload.assigned_to == null ? null : this.workLaneLabel(laneKey);
    }
    this.buildWorkBoard();
    try {
        await this.api('PUT', `/backlog/${id}`, payload);
        this.showToast(message, 'success');
        await this.loadWork();  // ONE re-query — no page reload, no transition storm
    } catch (e) {
        Object.assign(item, prev);
        this.buildWorkBoard();
        this.showToast(e.message || 'Could not update the item', 'error');
    }
},
workCardBorderColor(item) {
    // §6 left-border coding by item type: feature indigo · enhancement violet ·
    // bug fuchsia · chore slate (state colors stay on chips, never this border)
    const map = { feature: '#6366f1', enhancement: '#8b5cf6', bug: '#d946ef', chore: '#94a3b8' };
    return 'border-left-color: ' + (map[(item.item_type || '').toLowerCase()] || '#d4d4d8');
},

// ─── Quick-add on the board ───
toggleQuickAdd(phase) {
    if (this.quickAddPhase === phase) {
        this.quickAddPhase = null;
        this.quickAddTitle = '';
    } else {
        this.quickAddPhase = phase;
        this.quickAddTitle = '';
        this.$nextTick(() => {
            const el = document.getElementById('quick-add-' + CSS.escape(phase));
            if (el) el.focus();
        });
    }
},
parseQuickAdd(raw) {
    // Smart parse: "!1..4" or "!(low|medium|high|critical)" prefix sets priority,
    // "#N" sets story points, "3x" at start also sets points. The rest is the title.
    let title = raw.trim();
    let priority = null;
    let points = null;
    const pmap = { '1': 'Low', '2': 'Medium', '3': 'High', '4': 'Critical' };
    const pm = title.match(/^!(?:([1-4])|(low|medium|high|critical|crit))\s+/i);
    if (pm) {
        priority = pm[1] ? pmap[pm[1]] : (pm[2].toLowerCase() === 'crit' ? 'Critical' : pm[2][0].toUpperCase() + pm[2].slice(1).toLowerCase());
        title = title.slice(pm[0].length);
    }
    const sm = title.match(/^(\d{1,2})x\s+/i) || title.match(/\s#(\d{1,2})$/);
    if (sm) {
        points = parseInt(sm[1], 10);
        title = (title.slice(0, sm.index) + title.slice(sm.index + sm[0].length)).trim();
    }
    return { title, priority, points };
},
async quickAdd(phase) {
    if (this.quickAddSaving) return;
    if (phase === 'Off-rail') { this.showToast('Add to a phase column instead', 'info'); return; }
    const parsed = this.parseQuickAdd(this.quickAddTitle);
    if (!parsed.title) { this.showToast('Type a title first', 'info'); return; }
    if (this.releasePhases.includes(phase)) {
        this.showToast('Release stages are managed by the release workflow', 'info');
        return;
    }
    this.quickAddSaving = true;
    try {
        await this.api('POST', `/projects/${this.selectedProject.id}/backlog`, {
            project_id: this.selectedProject.id,
            title: parsed.title,
            item_type: 'Feature',
            current_phase: phase,
            priority: parsed.priority || 'Medium',
            story_points: parsed.points,
        });
        this.quickAddTitle = '';  // keep the input open for rapid entry
        await this.loadBacklog();
        this.buildBacklogBoard();
        this.showToast('Added to ' + phase, 'success');
    } catch (e) {
        this.showToast(e.message, 'error');
    } finally {
        this.quickAddSaving = false;
    }
},

async deleteBacklogItem(id) {
    try {
        await this.api('DELETE', `/backlog/${id}`);
        await this.loadBacklog();
        this.showToast('Item deleted', 'success');
    } catch (e) {
        this.showToast(e.message, 'error');
    }
},

// ─── GitHub Board integration ───
async loadGithubBoardConfig(projectId) {
    if (!projectId) return;
    try {
        this.githubBoardConfig = await this.api('GET', `/projects/${projectId}/github-config`);
    } catch (e) {
        // Config doesn't exist yet — use defaults
        this.githubBoardConfig = { repo: '', project_node_id: '', project_title: '', project_url: '', default_labels: 'from-pmo', auto_export: false, export_trigger_phase: 'Development', issue_title_prefix: '', include_acceptance_criteria: true, include_dependencies: true };
    }
},

async loadGithubSyncStatus(projectId) {
    if (!projectId) return;
    try {
        this.githubSyncStatus = await this.api('GET', `/projects/${projectId}/github/sync-status`);
    } catch (e) {
        this.githubSyncStatus = null;
    }
},

async loadGithubProjects() {
    const projectId = this.selectedProject?.id;
    if (!projectId) return;
    this.githubLoadingProjects = true;
    try {
        this.githubProjects = await this.api('GET', `/projects/${projectId}/github/projects`);
        if (this.githubProjects.length === 0) {
            this.showToast('No GitHub Project V2 boards found. Make sure the token has "project" scope.', 'info');
        }
    } catch (e) {
        this.showToast(e.message || 'Failed to load GitHub projects', 'error');
        this.githubProjects = [];
    } finally {
        this.githubLoadingProjects = false;
    }
},

onGithubProjectSelected() {
    // Update project_title and project_url when a project is selected
    const selected = this.githubProjects.find(p => p.id === this.githubBoardConfig.project_node_id);
    this.githubBoardConfig.project_title = selected ? selected.title : '';
    this.githubBoardConfig.project_url = selected ? selected.url : '';
},

async resolveBoardUrl() {
    const projectId = this.selectedProject?.id;
    if (!projectId || !this.githubBoardUrlInput) return;
    this.githubResolvingBoard = true;
    try {
        const result = await this.api('POST', `/projects/${projectId}/github/resolve-board`, { url: this.githubBoardUrlInput });
        this.githubBoardConfig.project_node_id = result.id;
        this.githubBoardConfig.project_title = result.title;
        this.githubBoardConfig.project_url = result.url;
        this.githubBoardUrlInput = '';
        this.showToast(`Connected to board: ${result.title}`, 'success');
    } catch (e) {
        this.showToast(e.message || 'Could not resolve board URL. Make sure the URL is correct and the token has "project" scope.', 'error');
    } finally {
        this.githubResolvingBoard = false;
    }
},

async saveGithubBoardConfig() {
    const projectId = this.selectedProject?.id;
    if (!projectId) return;
    try {
        this.githubBoardConfig = await this.api('PUT', `/projects/${projectId}/github-config`, this.githubBoardConfig);
        this.showToast('GitHub board configuration saved', 'success');
        await this.loadGithubSyncStatus(projectId);
    } catch (e) {
        this.showToast(e.message || 'Failed to save configuration', 'error');
    }
},

async exportToGithub(itemIds) {
    const projectId = this.selectedProject?.id;
    if (!projectId) return;
    try {
        this.githubExportResult = await this.api('POST', `/projects/${projectId}/github/export`, { item_ids: itemIds || [] });
        const r = this.githubExportResult;
        if (r.exported > 0) {
            this.showToast(`Exported ${r.exported} item${(r.exported) === 1 ? '' : 's'} to GitHub`, 'success');
        } else if (r.skipped > 0 && r.exported === 0) {
            this.showToast(`All ${r.skipped} item${(r.skipped) === 1 ? '' : 's'} already synced`, 'info');
        } else if (r.failed > 0) {
            this.showToast(`Export failed for ${r.failed} item${(r.failed) === 1 ? '' : 's'}`, 'error');
        } else {
            this.showToast('No items to export', 'info');
        }
        await this.loadBacklog();
        await this.loadGithubSyncStatus(projectId);
    } catch (e) {
        this.showToast(e.message || 'Export failed', 'error');
    }
},

async importFromGithub() {
    const projectId = this.selectedProject?.id;
    if (!projectId) return;
    this.githubImporting = true;
    try {
        this.githubImportResult = await this.api('POST', `/projects/${projectId}/github/import`);
        const r = this.githubImportResult;
        if (r.updated > 0) {
            this.showToast(`Synced from GitHub: ${r.updated} item${(r.updated) === 1 ? '' : 's'} updated, ${r.closed_count} closed`, 'success');
        } else if (r.failed > 0 && r.updated === 0) {
            this.showToast(`Sync failed for ${r.failed} item${(r.failed) === 1 ? '' : 's'}`, 'error');
        } else {
            this.showToast(`All ${r.unchanged} item${(r.unchanged) === 1 ? '' : 's'} up to date`, 'info');
        }
        await this.loadBacklog();
        await this.loadGithubSyncStatus(projectId);
    } catch (e) {
        this.showToast(e.message || 'Import failed', 'error');
    } finally {
        this.githubImporting = false;
    }
},

// ─── Backlog dependency management ───
async loadAvailableDeps(projectId, excludeId) {
    if (!projectId) return;
    try {
        this.availableDeps = await this.api('GET', `/projects/${projectId}/backlog/available-dependencies/${excludeId || 0}`);
        // Also remove any already-selected pending deps from available list
        if (this.backlogForm.depends_on) {
            const selectedIds = this.backlogForm.depends_on.map(d => d.id);
            this.availableDeps = this.availableDeps.filter(a => !selectedIds.includes(a.id));
        }
    } catch(e) { this.availableDeps = []; }
},

async addDependency(event) {
    const targetId = parseInt(event.target.value);
    if (!targetId) return;
    event.target.value = '';
    // For new items (not yet saved), collect pending deps locally
    if (!this.editingBacklogId) {
        if (!this.backlogForm.depends_on) this.backlogForm.depends_on = [];
        const exists = this.backlogForm.depends_on.find(d => d.id === targetId);
        if (exists) { this.showToast('Already added', 'error'); return; }
        // Find the item from backlogItems to get its info
        const item = this.backlogItems.find(i => i.id === targetId);
        if (item) {
            this.backlogForm.depends_on.push({ id: item.id, title: item.title, current_phase: item.current_phase, status: item.status });
            // Update available deps (remove the one just added)
            this.availableDeps = this.availableDeps.filter(a => a.id !== targetId);
            this.showToast('Dependency added (will link on save)', 'success');
        }
        return;
    }
    // For existing items, add via API
    try {
        const updated = await this.api('POST', `/backlog/${this.editingBacklogId}/dependencies`, { depends_on_id: targetId });
        const idx = this.backlogItems.findIndex(i => i.id === this.editingBacklogId);
        if (idx >= 0) this.backlogItems[idx] = updated;
        this.backlogForm.depends_on = updated.depends_on || [];
        this.loadAvailableDeps(this.selectedProject.id, this.editingBacklogId);
        this.showToast('Dependency added', 'success');
    } catch(e) { this.showToast(e.message || 'Failed to add dependency', 'error'); }
},

async removeDependency(depId) {
    // For new items, remove from local pending list
    if (!this.editingBacklogId) {
        this.backlogForm.depends_on = (this.backlogForm.depends_on || []).filter(d => d.id !== depId);
        // Add back to available deps
        const item = this.backlogItems.find(i => i.id === depId);
        if (item) this.availableDeps.push(item);
        return;
    }
    // For existing items, remove via API
    try {
        const updated = await this.api('DELETE', `/backlog/${this.editingBacklogId}/dependencies/${depId}`);
        const idx = this.backlogItems.findIndex(i => i.id === this.editingBacklogId);
        if (idx >= 0) this.backlogItems[idx] = updated;
        this.backlogForm.depends_on = updated.depends_on || [];
        this.loadAvailableDeps(this.selectedProject.id, this.editingBacklogId);
        this.showToast('Dependency removed', 'success');
    } catch(e) { this.showToast(e.message || 'Failed to remove dependency', 'error'); }
},

editBacklogDeps(item) {
    this.editingBacklogId = item.id;
    this.backlogForm.depends_on = item.depends_on || [];
    this.loadAvailableDeps(this.selectedProject.id, item.id);
    // Scroll to the dependency selector
    this.$nextTick(() => {
        const form = document.getElementById('backlog-form');
        if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
},

viewBacklogItem(item) {
    // The ONE item drawer (planning.js openWorkItem) — one detail surface for
    // backlog rows too. It loads the same /backlog/{id} detail: comments,
    // proofs, sub-items. Before this a second 672px drawer duplicated it.
    this.openWorkItem(item);
},


async loadSubitems(itemId) {
    if (!itemId) return;
    try {
        const tree = await this.api('GET', `/backlog/${itemId}/tree`);
        this.itemSubitems = tree.children || [];
        this.subitemRollup = tree.rollup || { total: 0, done: 0, pct: 0 };
    } catch { this.itemSubitems = []; this.subitemRollup = { total: 0, done: 0, pct: 0 }; }
},

async addSubitem() {
    const title = (this.newSubitemTitle || '').trim();
    const target = this.selectedWorkItem ?? this.viewingBacklogItem;
    if (!title || !target) return;
    try {
        await this.api('POST', `/projects/${target.project_id}/backlog`, {
            project_id: target.project_id,
            title: title,
            parent_item_id: target.id,
        });
        this.newSubitemTitle = '';
        await this.loadSubitems(target.id);
        this.showToast('Sub-item added', 'success');
    } catch(e) { this.showToast(e.message || 'Could not add sub-item', 'error'); }
},


async loadViews() {
    if (!this.selectedProject) return;
    this.viewsLoading = true;
    try {
        this.projectViews = await this.api('GET', `/projects/${this.selectedProject.id}/views`);
    } catch { this.projectViews = []; }
    finally { this.viewsLoading = false; }
},

async saveCurrentView() {
    const name = (this.viewSaveName || '').trim();
    if (!name || !this.selectedProject) { this.showToast('Give the view a name first', 'error'); return; }
    this.savingView = true;
    try {
        await this.api('POST', `/projects/${this.selectedProject.id}/views`, {
            name: name,
            filters: { search: this.backlogSearch || '', phase: (this.phaseFilter || []).join(','), view: this.backlogView || 'list', group_by: this.boardGroupBy || '' },
            shared: true,
        });
        this.viewSaveName = '';
        await this.loadViews();
        this.showToast('View saved', 'success');
    } catch(e) { this.showToast(e.message || 'Could not save view', 'error'); }
    finally { this.savingView = false; }
},

applyView(v) {
    const f = v.filters || {};
    this.backlogSearch = f.search || '';
    // Saved phase filters store the multi-select as a comma-joined string;
    // legacy single-phase views apply as a one-element selection.
    this.phaseFilter = String(f.phase || '').split(',').map(s => s.trim()).filter(Boolean);
    this.boardGroupBy = f.group_by || '';
    if (f.view) this.backlogView = f.view;
    this.activeViewName = v.name;
    this.showToast('View applied: ' + v.name, 'success');
},

clearActiveView() {
    this.backlogSearch = '';
    this.phaseFilter = [];
    this.boardGroupBy = '';
    this.activeViewName = '';
},

async syncTagsToGithub() {
    if (!this.selectedProject) return;
    this.githubSyncingTags = true;
    try {
        const result = await this.api('POST', `/projects/${this.selectedProject.id}/github/sync-tags`);
        const pushed = (result.pushed || []).length, pulled = (result.pulled || []).length;
        this.showToast(`Tag sync: ${pushed} pushed, ${pulled} pulled`, 'success');
    } catch(e) { this.showToast(e.message || 'Tag sync failed', 'error'); }
    finally { this.githubSyncingTags = false; }
},

async loadNextVersion(bump = 'minor') {
    if (!this.selectedProject) return;
    try {
        const result = await this.api('GET', `/projects/${this.selectedProject.id}/releases/next-version?bump=${bump}`);
        this.suggestedVersion = result.version;
    } catch(e) { this.suggestedVersion = null; }
},

filterDeps() {
    const q = (this.depSearch || '').toLowerCase().trim();
    if (!q) {
        this.filteredDeps = this.availableDeps.slice(0, 10);
    } else {
        this.filteredDeps = this.availableDeps.filter(d => {
            return ('#' + d.id).includes(q) ||
                   (d.title || '').toLowerCase().includes(q) ||
                   (d.current_phase || '').toLowerCase().includes(q);
        }).slice(0, 10);
    }
},

selectDepFromSearch(avail) {
    // Simulate the addDependency flow
    this.depSearch = '';
    this.depSearchFocused = false;
    // Reuse the addDependency logic
    if (!this.editingBacklogId) {
        // New item — collect pending dep locally
        if (!this.backlogForm.depends_on) this.backlogForm.depends_on = [];
        const exists = this.backlogForm.depends_on.find(d => d.id === avail.id);
        if (!exists) {
            this.backlogForm.depends_on.push({ id: avail.id, title: avail.title, current_phase: avail.current_phase, status: avail.status });
            this.availableDeps = this.availableDeps.filter(a => a.id !== avail.id);
            this.showToast('Dependency added (will link on save)', 'success');
        }
    } else {
        // Existing item — add via API
        this.api('POST', `/backlog/${this.editingBacklogId}/dependencies`, { depends_on_id: avail.id })
            .then(updated => {
                const idx = this.backlogItems.findIndex(i => i.id === this.editingBacklogId);
                if (idx >= 0) this.backlogItems[idx] = updated;
                this.backlogForm.depends_on = updated.depends_on || [];
                this.loadAvailableDeps(this.selectedProject.id, this.editingBacklogId);
                this.showToast('Dependency added', 'success');
            })
            .catch(e => this.showToast(e.message || 'Failed', 'error'));
    }
    this.filterDeps();
},

togglePhaseFilter(phase) {
    // Multi-select: chips toggle individually — OR within the phase axis,
    // AND across the other axes (search, group-by combine downstream).
    const cur = Array.isArray(this.phaseFilter) ? this.phaseFilter : (this.phaseFilter ? [this.phaseFilter] : []);
    this.phaseFilter = cur.includes(phase) ? cur.filter(p => p !== phase) : cur.concat(phase);
},
phaseFilterActive(phase) {
    const cur = Array.isArray(this.phaseFilter) ? this.phaseFilter : [];
    return cur.includes(phase);
},

cancelEditBacklog() {
    this.backlogForm = { title: '', description: '', priority: 'Medium', kpi_id: '', epic: '', item_type: 'Feature', primary_actor: '', story_points: null, target_release: '', dependencies: '', depends_on: [] };
    this.editingBacklogId = null;
    this.loadAvailableDeps(this.selectedProject.id, 0);
},

editBacklogItem(item) {
    this.backlogEditMode = true;
    this.backlogEditForm = {
        id: item.id,
        title: item.title || '',
        description: item.description || '',
        priority: item.priority || 'Medium',
        item_type: item.item_type || 'Feature',
        primary_actor: item.primary_actor || '',
        story_points: item.story_points ?? null,
        target_release: item.target_release || '',
        acceptance_criteria: item.acceptance_criteria || '',
    };
},

async saveBacklogEdit() {
    if (!this.backlogEditForm.title?.trim()) return;
    try {
        const updated = await this.api('PUT', `/backlog/${this.backlogEditForm.id}`, this.backlogEditForm);
        this.viewingBacklogItem = updated;
        if (this.selectedWorkItem) this.selectedWorkItem = {...this.selectedWorkItem, ...updated};
        this.backlogEditMode = false;
        await this.loadBacklog();
        this.showToast('Backlog item updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async saveBacklogItemEdit() {
    if (!this.editingBacklogId) return;
    try {
        const updated = await this.api('PUT', `/backlog/${this.editingBacklogId}`, {
            title: this.backlogForm.title,
            description: this.backlogForm.description,
            priority: this.backlogForm.priority,
            kpi_id: this.backlogForm.kpi_id || null,
            epic: this.backlogForm.epic,
            item_type: this.backlogForm.item_type,
            primary_actor: this.backlogForm.primary_actor,
            story_points: this.backlogForm.story_points || null,
            target_release: this.backlogForm.target_release,
            acceptance_criteria: this.backlogForm.acceptance_criteria,
            dependencies: this.backlogForm.dependencies,
        });
        // Update the item in the list
        const idx = this.backlogItems.findIndex(i => i.id === this.editingBacklogId);
        if (idx >= 0) this.backlogItems[idx] = updated;
        this.showToast('Backlog item updated', 'success');
        // Reset form
        this.backlogForm = { title: '', description: '', priority: 'Medium', kpi_id: '', epic: '', item_type: 'Feature', primary_actor: '', story_points: null, target_release: '', dependencies: '', depends_on: [] };
        this.editingBacklogId = null;
    } catch(e) { this.showToast(e.message || 'Failed to update', 'error'); }
},

phaseIndex(phase) {
    return this.phases.indexOf(phase);
},

canAdvanceItem(phase) {
    // Advance shows for item-level rail phases that still have a next
    // phase — the effective vocabulary, not a hardcoded name.
    const phases = this.itemPhases;
    const idx = phases.indexOf(phase);
    return idx >= 0 && idx < phases.length - 1;
},

phaseDotColor(phase) {
    // Cosmetic lane dot — Software lanes keep today's colors, every other
    // phase the neutral dot (colors never gate behavior).
    return { Development: 'bg-fill-blue', Testing: 'bg-fill-orange', 'Ready for UAT': 'bg-fill-green', 'Off-rail': 'bg-tone-gray-bg' }[phase] || 'bg-tone-purple-bg';
},

priorityColor(priority) {
    return {
        'Critical': 'bg-tone-red-bg text-tone-red',
        'High': 'bg-tone-orange-bg text-tone-orange',
        'Medium': 'bg-tone-yellow-bg text-tone-yellow',
        'Low': 'bg-callout text-muted',
    }[priority] || 'bg-callout text-muted';
},

};
