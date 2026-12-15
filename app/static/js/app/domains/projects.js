// PMO System — app/projects.js
// Projects domain of the Alpine pmoApp() store.
// Fragments are verbatim from the original monolith; pmo-app.js assembles them.

export const projects = {
// ===== Tenant branding =====
tenantBranding: window.__TENANT_BRANDING || null,
settingsTab: 'workspace',
tenantBrandingForm: { app_name: '', primary_color: '#7c3aed', logo_url: '', hide_powered_by: false },
tenantLimitsForm: { max_users: 999999, max_projects: 999999, max_clients: 999999 },
usageCurrent: { users: 0, projects: 0 },
loginLoading: false,
showRegister: false,


// ===== Stakeholders state =====
projectStakeholders: [],
personas: [],
testAccounts: [],
envEditMode: false,
envForm: { dev_url: '', uat_url: '', prod_url: '' },
personaModalOpen: false,
editingPersona: null,
testAccountModalOpen: false,
editingTestAccount: null,
projectAssignments: [],  // system users assigned to the project
reqUserSearch: {},  // per-role search text for required role autocomplete
reqUserFocused: null,  // which role's dropdown is open
reqUserResults: [],  // filtered results for required role autocomplete
stakeholderForm: { name: '', email: '', phone: '', company: '', role_name: 'Stakeholder', raci_type: 'I', notes: '' },
editingStakeholderId: null,  // set → the add form edits an existing stakeholder
editAssign: null,  // { id, role, name } → required-role change-assignee dropdown open


// ===== Roles state =====
roles: [],


// ===== Releases state =====
projectReleases: [],
selectedRelease: null,
releaseForm: { version: '', name: '', description: '', target_date: '', milestone_id: '' },
releaseStatuses: ['Planning', 'In Progress', 'Testing', 'UAT', 'Pre-Release', 'Released', 'Post-Release', 'Cancelled'],

// ===== Project status vocabulary (P3) =====
// Mirrors app/models/project.py PROJECT_STATUSES / PROJECT_HEALTHS (the API
// 422s on anything else) — no meta/lookup endpoint exists, so the dropdowns
// render these; update both sides together. Completed/Cancelled are terminal.
projectStatuses: ['Active', 'On Hold', 'Completed', 'Cancelled'],
projectHealths: ['On track', 'At risk', 'Off track'],


// ===== User management state =====
users: [],
userForm: { name: '', email: '', password: '', system_role: 'member' },
assignmentForm: { user_id: '', role_id: '', project_id: '' },
amForm: { client_id: '', user_id: '' },
pmForm: { project_id: '', user_id: '' },


// ===== Roles =====
async loadRoles() {
    try {
        this.roles = await this.api('GET', '/roles');
        // Update raciRoles from DB
        this.raciRoles = this.roles.map(r => r.name);
    } catch { this.roles = []; }
},


// ===== Stakeholders =====
async loadStakeholders() {
    try {
        this.projectStakeholders = await this.api('GET', `/projects/${this.selectedProject.id}/stakeholders`);
        try { this.projectAssignments = await this.api('GET', `/projects/${this.selectedProject.id}/assignments`); } catch(e) { this.projectAssignments = []; }
    } catch { this.projectStakeholders = []; }
},

async saveStakeholder() {
    try {
        const editing = !!this.editingStakeholderId;
        if (editing) {
            await this.api('PUT', `/stakeholders/${this.editingStakeholderId}`, this.stakeholderForm);
        } else {
            await this.api('POST', `/projects/${this.selectedProject.id}/stakeholders`, this.stakeholderForm);
        }
        this.stakeholderForm = { name: '', email: '', phone: '', company: '', role_name: 'Stakeholder', raci_type: 'I', notes: '' };
        this.editingStakeholderId = null;
        this.showStakeholderForm = false;
        await this.loadStakeholders();
        this.showToast(editing ? 'Stakeholder updated' : 'Stakeholder added', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

startEditStakeholder(s) {
    // Edit inline in the same add form (view → edit on one surface)
    this.editingStakeholderId = s.id;
    this.stakeholderForm = {
        name: s.name || '', email: s.email || '', phone: s.phone || '',
        company: s.company || '', role_name: s.role_name || 'Stakeholder',
        raci_type: s.raci_type || 'I', notes: s.notes || '',
    };
    this.showStakeholderForm = true;
},

cancelEditStakeholder() {
    this.editingStakeholderId = null;
    this.stakeholderForm = { name: '', email: '', phone: '', company: '', role_name: 'Stakeholder', raci_type: 'I', notes: '' };
    this.showStakeholderForm = false;
},

async updateAssignmentRole(assignmentId, roleId) {
    // Team-member chip: change the RACI role in place
    if (!roleId) return;
    try {
        await this.api('PUT', `/assignments/${assignmentId}`, { role_id: parseInt(roleId) });
        await this.loadStakeholders();
        this.showToast('Role updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

openEditAssign(a) {
    // Required-role card: open change-assignee dropdown seeded with the current assignee.
    // Template passes { id, role, name } — read role from a.role (fall back to role_name).
    const role = a.role || a.role_name;
    const asg = (this.projectAssignments || []).find(x => x.id === a.id);
    this.editAssign = { id: a.id, role, name: a.name, user_id: asg ? asg.user_id : null };
    this.reqUserSearch[role] = '';
    this.filterReqUsers(role);
    // Open the panel immediately — don't wait for the input's @focus
    this.reqUserFocused = role;
},

async changeAssignee(a, userId) {
    // Required-role card: swap the assigned user, keep the role
    if (!userId) return;
    this.editAssign = null;
    try {
        await this.api('PUT', `/assignments/${a.id}`, { user_id: parseInt(userId) });
        this.projectAssignments = await this.api('GET', `/projects/${this.selectedProject.id}/assignments`);
        this.showToast('Assignee updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async deleteStakeholder(id) {
    try {
        await this.api('DELETE', `/stakeholders/${id}`);
        await this.loadStakeholders();
        this.showToast('Stakeholder removed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

raciColor(type) {
    return {
        'R': 'bg-tone-blue-bg text-tone-blue',
        'A': 'bg-tone-green-bg text-tone-green',
        'C': 'bg-tone-yellow-bg text-tone-yellow',
        'I': 'bg-callout text-muted',
    }[type] || 'bg-callout text-muted';
},


// ===== Releases =====
async loadReleases() {
    try {
        this.projectReleases = await this.api('GET', `/projects/${this.selectedProject.id}/releases`);
    } catch { this.projectReleases = []; }
    // The drift banner reads the radar — a fresh release list refreshes it
    // while the Releases tab is showing (advance/save call loadReleases).
    if (this.route === 'project-detail' && this.projectTab === 'releases') this.loadDriftRadar(true);
},

// ===== Drift Radar (Rethink §3 #3) =====
// Deterministic per-release drift (schedule.py's plan-vs-target compute via
// GET /api/projects/{id}/releases/drift): the Releases tab banner and the
// Today Brief's Drift section read the same payload. The suggested move is
// rules-based — never LLM-authored.
driftRadar: null,           // {records: [{entity_id, drift_days, causing_items, suggested_move, ...}]}
driftRadarLoadedFor: null,  // project id already fetched (lazy-once guard)
driftRadarLoading: false,

async loadDriftRadar(force = false) {
    if (!this.selectedProject) return;
    if (!force && this.driftRadarLoadedFor === this.selectedProject.id) return;
    this.driftRadarLoading = true;
    try {
        this.driftRadar = await this.api('GET', `/projects/${this.selectedProject.id}/releases/drift`);
        this.driftRadarLoadedFor = this.selectedProject.id;
    } catch { this.driftRadar = null; }
    finally { this.driftRadarLoading = false; }
},

// The drift record for one release card (or null — no banner).
releaseDrift(releaseId) {
    return (this.driftRadar?.records || []).find(r => r.entity_id === releaseId) || null;
},

// Today Brief Drift section: a drifted release lands in its project at the
// Releases tab (the openOutcomeRecord pattern — open, then set the tab).
async openDriftRelease(row) {
    if (!row || !row.project_id) return;
    await this.openProjectRef(row.project_id, row.project_name);
    this.projectTab = 'releases';
},


// ===== Project KPI coverage (Rethink v2 Phase B2) =====
projectCoverage: null,      // GET /api/projects/{id}/coverage — the overview's lazy fetch
coverageLoadedFor: null,    // project id already fetched (lazy-once guard)
coverageLoading: false,

// ===== Coverage =====
async loadCoverage() {
    // Lazy loader: the overview fetches coverage the first time the tab shows
    // (x-effect on the overview section) — never part of the openProject burst.
    // One project loads it once; re-opening the same project reuses the payload.
    if (!this.selectedProject) return;
    if (this.coverageLoadedFor === this.selectedProject.id) return;
    this.coverageLoading = true;
    try {
        this.projectCoverage = await this.api('GET', `/projects/${this.selectedProject.id}/coverage`);
        this.coverageLoadedFor = this.selectedProject.id;
    } catch { this.projectCoverage = null; }
    finally { this.coverageLoading = false; }
},


// ===== User Management =====
async loadUsers() {
    this.usersLoading = true;
    try {
        this.users = await this.api('GET', '/users');
    } catch { this.users = []; }
    this.usersLoading = false;
},

// ===== People & roles (handoff 28) =====
gateRoles: [],
gateRolesLoading: false,
gateRolePicker: null,           // role_name whose member picker is open

async loadGateRoles() {
    if (!this.selectedProject) return;
    this.gateRolesLoading = true;
    try {
        this.gateRoles = await this.api('GET', `/projects/${this.selectedProject.id}/gate-roles`);
    } catch { this.gateRoles = []; }
    this.gateRolesLoading = false;
},

// The role's assigned holder (a user id) — the role cards show Unassigned
// when none.
gateRoleHolder(roleName) {
    const r = (this.gateRoles || []).find(x => x.role_name === roleName);
    return r ? r.user_id : null;
},

// 'N of 5 assigned' chip (handoff 28).
get gateAssignedCount() {
    return (this.gateRoles || []).filter(x => x.user_id).length;
},

// Assign a user to a gate role: POST /projects/{id}/assignments, then
// refresh the roles + assignments.
async assignGateUser(roleName, userId) {
    if (!this.selectedProject || !userId) return;
    const role = (this.gateRoles || []).find(x => x.role_name === roleName);
    if (!role) return;
    try {
        // Replace any existing holder for this role (one holder per gate)
        const existing = (this.projectAssignments || []).find(a => a.role_name === roleName);
        if (existing) await this.api('DELETE', `/assignments/${existing.id}`);
        await this.api('POST', `/projects/${this.selectedProject.id}/assignments`, {
            user_id: Number(userId),
            role_id: role.role_id,
            project_id: this.selectedProject.id,
        });
        this.gateRolePicker = null;
        await Promise.all([this.loadGateRoles(), this.loadStakeholders()]);
        this.showToast(roleName + ' assigned', 'success');
    } catch (e) { this.showToast(e.message || 'Failed to assign', 'error'); }
},

// Per-member facts for the Team cards: items here (project) + open total
// (tenant, from the workload strip).
memberItemsHere(userId) {
    return (this.backlogItems || []).filter(i => i.assigned_to === userId).length;
},

memberOpenTotal(userId) {
    const w = (this.workload || []).find(x => x.user_id === userId);
    return w ? w.total : null;
},


    // ─── Setup tab (handoff 29): details + GitHub sync + environments ───
    setupForm: { name: '', status: 'Active', client_id: null, description: '' },
    setupLead: null,
    setupSaving: false,
    setupEnvForm: { name: '', url: '' },
    initSetupForm() {
        const p = this.selectedProject || {};
        this.setupForm = {
            name: p.name || '',
            status: p.status || 'Active',
            client_id: p.client_id || null,
            description: p.description || '',
        };
        this.setupLead = p.project_manager_id || null;
        this.setupEnvForm = { name: '', url: '' };
    },
    async saveSetupDetails() {
        if (!this.selectedProject?.id) return;
        this.setupSaving = true;
        try {
            const updated = await this.api('PUT', `/projects/${this.selectedProject.id}`, this.setupForm);
            this.selectedProject = { ...this.selectedProject, ...updated };
            const idx = this.projects.findIndex(x => x.id === updated.id);
            if (idx >= 0) this.projects[idx] = { ...this.projects[idx], ...updated };
            if (this.setupLead !== (updated.project_manager_id ?? null)) {
                await this.api('PUT', `/projects/${this.selectedProject.id}/project-manager`, { project_manager_id: this.setupLead });
                this.selectedProject.project_manager_id = this.setupLead;
            }
            this.showToast('Details saved', 'success');
        } catch (e) {
            this.showToast(e.message || 'Failed to save details', 'error');
        } finally {
            this.setupSaving = false;
        }
    },
    async addSetupEnvironment() {
        const projectId = this.selectedProject?.id;
        if (!projectId || !this.setupEnvForm.name.trim()) return;
        try {
            await this.api('POST', `/projects/${projectId}/infra/environments`, {
                name: this.setupEnvForm.name.trim(),
                url: this.setupEnvForm.url.trim() || null,
            });
            this.setupEnvForm = { name: '', url: '' };
            this.infraEnvironments = await this.api('GET', `/projects/${projectId}/infra/environments`);
            this.showToast('Environment added', 'success');
        } catch (e) {
            this.showToast(e.message || 'Failed to add environment', 'error');
        }
    },
    async disconnectGithub() {
        const projectId = this.selectedProject?.id;
        if (!projectId) return;
        try {
            this.githubBoardConfig = await this.api('PUT', `/projects/${projectId}/github-config`, {
                ...this.githubBoardConfig,
                repo: '', project_node_id: '', project_title: '', project_url: '',
            });
            await this.loadGithubSyncStatus(projectId);
            this.showToast('Repository disconnected', 'success');
        } catch (e) {
            this.showToast(e.message || 'Failed to disconnect', 'error');
        }
    },
    githubExportPhaseOptions() {
        return ['Requirements', 'Design', 'Development', 'Testing', 'Ready for UAT'];
    },

};
