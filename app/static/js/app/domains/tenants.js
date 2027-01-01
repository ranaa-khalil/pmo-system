// Tenants domain of the Alpine pmoApp() store.
// Fragments are verbatim from the original monolith; pmo-app.js assembles them.

export const tenants = {
// ===== Tenant state =====
currentTenant: null,
// Loading flags declared up front (QA F5): the x-if templates in
// clients.html/projects.html evaluate them at first render — undeclared
// store keys throw uncaught ReferenceErrors on every boot.
clientsLoading: false,
projectsLoading: false,
tenantEditForm: { name: '' },
tenantMembers: [],
inviteForm: { email: '', role: 'member' },
integrations: {},
integrationForm: { github_token: '', ai_api_key: '', ai_base_url: '', ai_model: '' },
usageMetrics: [],
// P4 automation + lifecycle state
automationRules: [],
    ruleDraft: { trigger: '', action: '', role: 'gate_owner' },
    savingRule: false,
automationScan: null,
// Officer (route 10) state — rules ON by default, one click off
officerStatus: null,
officerRulesOn: true,
officerRulesSaving: false,
officerScanning: false,
officerScanResult: null,
officerLastRuns: [],
lifecycleTemplates: [],
lifecycleTypes: [],
lifecycleForm: { project_type: '', name: '', description: '', item_phases: '', release_stages: '', gate_roles: {}, fields_text: '' },
showLifecycleForm: false,


// ===== Super Admin state =====
allTenants: [],
adminInsights: null,
adminTab: 'dashboard',
adminPlans: [],
showCreateTenantForm: false,
showPlanForm: false,
editingPlanId: null,
planForm: { name: '', description: '', max_users: 3, max_projects: 1, max_clients: 5, price_monthly: 0, price_yearly: 0, is_active: true, sort_order: 0 },
selectedTenantDetail: null,
adminAddUserForm: { name: '', email: '', password: '', role: 'member' },
adminResetPasswordForm: { user_id: null, new_password: '' },
adminBrandingForm: { app_name: '', primary_color: '#7c3aed', logo_url: '', hide_powered_by: false },
newTenantForm: { tenant_name: '', owner_name: '', owner_email: '', owner_password: '', plan_id: '' },
newUserForm: { tenant_id: '', name: '', email: '', password: '', role: 'member' },
tenantCreateForm: { name: '', email: '', password: '', role: 'member' },
showAddUserForm: false,
projectHealth: null,
// Users (Settings › Users): two-step add/edit
userAccounts: [],
userOptions: null,
userRoleFilter: 'all',
userModal: null,
// Client conversation on client requests (work item panel)
workItemClientThread: null,
workItemClientReply: '',


// ===== Tenant management methods =====
async loadTenant() {
    try {
        this.currentTenant = await this.api('GET', '/tenant');
        this.tenantEditForm.name = this.currentTenant.name || '';
        // Populate branding form
        const b = this.currentTenant?.branding || {};
        const logo = this.currentTenant?.logo_url || '';
        this.tenantBrandingForm = {
            app_name: b.app_name || '',
            primary_color: b.primary_color || '#7c3aed',
            logo_url: logo || b.logo_url || '',
            hide_powered_by: b.hide_powered_by || false,
        };
        // Sync tenantBranding so sidebar, login screen, and title update reactively
        this.tenantBranding = {
            app_name: b.app_name || '',
            primary_color: b.primary_color || '#7c3aed',
            logo_url: logo || b.logo_url || '',
            hide_powered_by: b.hide_powered_by || false,
            slug: this.currentTenant?.slug || '',
            name: this.currentTenant?.name || '',
        };
    } catch { this.currentTenant = null; }
},

async saveTenant() {
    try {
        await this.api('PUT', '/tenant', { name: this.tenantEditForm.name });
        await this.loadTenant();
        this.showToast('Tenant name updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async saveTenantBranding() {
    try {
        await this.api('PUT', '/tenant/branding', this.tenantBrandingForm);
        await this.loadTenant();
        this.applyBranding();
        this.showToast('Branding saved', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadTenantLimits() {
    try {
        const data = await this.api('GET', '/tenant/limits');
        this.tenantLimitsForm = {
            max_users: data.limits.max_users >= 999999 ? 999999 : data.limits.max_users,
            max_projects: data.limits.max_projects >= 999999 ? 999999 : data.limits.max_projects,
            max_clients: data.limits.max_clients >= 999999 ? 999999 : data.limits.max_clients,
        };
        // ai_capabilities: LLM burn per capability (copilot.reasoned /
        // copilot.briefing / ...) — rendered under the Plan tiles.
        this.usageCurrent = { ...data.current, plan_name: data.plan_name, ai_capabilities: data.ai_capabilities || {} };
    } catch { /* ignore */ }
},

async uploadTenantLogo(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
        this.showToast('Logo file too large (max 2 MB)', 'error');
        return;
    }
    const formData = new FormData();
    formData.append('file', file);
    try {
        const resp = await fetch('/api/tenant/logo', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + this.authToken },
            body: formData,
        });
        if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.detail || 'Upload failed');
        }
        const data = await resp.json();
        this.tenantBrandingForm.logo_url = data.logo_url;
        await this.loadTenant();
        this.applyBranding();
        this.showToast('Logo uploaded', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminUploadTenantLogo(event, tenantId) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
        this.showToast('Logo file too large (max 2 MB)', 'error');
        return;
    }
    const formData = new FormData();
    formData.append('file', file);
    try {
        const resp = await fetch(`/api/admin/tenants/${tenantId}/logo`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + this.authToken },
            body: formData,
        });
        if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.detail || 'Upload failed');
        }
        const data = await resp.json();
        this.adminBrandingForm.logo_url = data.logo_url;
        await this.loadTenantDetail(tenantId);
        this.showToast('Logo uploaded', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

// ===== Users: add people with a password, a role, and access per project =====
async loadUserAccounts() {
    if (!this.canManageUsers) return;
    try {
        const [rows, opts] = await Promise.all([
            this.api('GET', '/tenant/user-accounts'),
            this.api('GET', '/tenant/user-accounts/options'),
        ]);
        this.userAccounts = rows || [];
        this.userOptions = opts;
    } catch (e) { this.showToast(e.message, 'error'); }
},

userRoleClass(role) {
    return {
        company_admin: 'bg-tone-purple-bg text-tone-purple',
        account_manager: 'bg-tone-blue-bg text-tone-blue',
        project_manager: 'bg-tone-orange-bg text-tone-orange',
        team_member: 'bg-tone-green-bg text-tone-green',
    }[role] || 'bg-tone-gray-bg text-muted';
},

userRoleHelp(role) {
    return {
        company_admin: 'Runs the workspace: users, clients, projects and settings.',
        account_manager: 'Looks after their clients and creates projects for them.',
        project_manager: 'Runs the projects they manage and assigns the team.',
        team_member: 'Works on the projects they are given.',
    }[role] || '';
},

async openAddUser() {
    if (!this.userOptions) await this.loadUserAccounts();
    this.userModal = { mode: 'create', step: 1, error: '', saving: false, isOwner: false,
        form: { name: '', email: '', password: '', role: 'team_member', pick: 'team_member', custom_role_id: null, access: {}, client_ids: [] } };
},

async openEditUser(u) {
    if (!this.userOptions) await this.loadUserAccounts();
    const access = {};
    (u.access || []).forEach(a => { access[a.project_id] = a.project_role; });
    this.userModal = { mode: 'edit', step: 2, error: '', saving: false, isOwner: u.is_owner,
        form: { user_id: u.user_id, name: u.name, email: u.email, role: u.role, pick: u.custom_role_id ? 'custom:' + u.custom_role_id : u.role, custom_role_id: u.custom_role_id || null, access, client_ids: [...(u.client_ids || [])] } };
},

userModalNext() {
    const f = this.userModal.form;
    if (!f.name.trim()) return (this.userModal.error = "Enter the person's name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return (this.userModal.error = 'Enter a valid email address.');
    if (this.userAccounts.some(u => u.email.toLowerCase() === f.email.trim().toLowerCase())) return (this.userModal.error = 'Someone in this workspace already uses this email.');
    if ((f.password || '').length < 8) return (this.userModal.error = 'The password needs at least 8 characters.');
    this.userModal.error = '';
    this.userModal.step = 2;
},

userPickRole() {
    const f = this.userModal.form;
    if (String(f.pick).startsWith('custom:')) {
        const cr = (this.userOptions?.custom_roles || []).find(r => 'custom:' + r.id === f.pick);
        f.custom_role_id = cr ? cr.id : null;
        f.role = cr ? cr.base_role : 'team_member';
    } else {
        f.custom_role_id = null;
        f.role = f.pick;
    }
    this.userRoleChanged();
},

userPickHelp() {
    const f = this.userModal.form;
    if (!f.custom_role_id) return this.userRoleHelp(f.role);
    const cr = (this.userOptions?.custom_roles || []).find(r => r.id === f.custom_role_id);
    if (!cr) return '';
    const off = (this.userOptions?.areas || []).filter(a => cr.areas[a.id] === false).map(a => a.label.toLowerCase());
    return `Like a ${cr.base_role_label}` + (off.length ? `, but can't change: ${off.join(', ')}.` : '.') + (cr.description ? ' ' + cr.description : '');
},

userRoleChanged() {
    // A different main role keeps the chosen projects; only clients belong to account managers.
    if (this.userModal.form.role !== 'account_manager') this.userModal.form.client_ids = [];
},

toggleUserProject(projectId, on) {
    const access = { ...this.userModal.form.access };
    if (on) access[projectId] = (this.userOptions?.default_project_role || {})[this.userModal.form.role] || 'Project Manager';
    else delete access[projectId];
    this.userModal.form.access = access;
},

async saveUserAccount() {
    const m = this.userModal, f = m.form;
    if (m.mode === 'edit' && !f.name.trim()) return (m.error = "Enter the person's name.");
    const access = Object.entries(f.access).map(([pid, role]) => ({ project_id: Number(pid), project_role: role }));
    m.saving = true; m.error = '';
    try {
        if (m.mode === 'create') {
            await this.api('POST', '/tenant/user-accounts', { name: f.name.trim(), email: f.email.trim(), password: f.password, role: f.role, custom_role_id: f.custom_role_id, access, client_ids: f.client_ids });
            this.showToast(`${f.name.trim()} added. They can sign in now.`, 'success');
        } else {
            await this.api('PUT', `/tenant/user-accounts/${f.user_id}`, { name: f.name.trim(), email: f.email.trim(), role: f.role, custom_role_id: f.custom_role_id, access, client_ids: f.client_ids });
            this.showToast(`${f.name.trim()} saved`, 'success');
        }
        this.userModal = null;
        await this.loadUserAccounts();
        this.loadMembers && this.loadMembers();
        this.loadUsage && this.loadUsage();
    } catch (e) { m.error = e.message; } finally { if (this.userModal) this.userModal.saving = false; }
},

async resetUserPassword(u) {
    const pwd = prompt(`New password for ${u.name} (at least 8 characters):`);
    if (pwd === null) return;
    if (pwd.length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('PUT', `/tenant/user-accounts/${u.user_id}/password`, { password: pwd });
        this.showToast(`Password changed for ${u.name}. They were signed out everywhere.`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadMembers() {
    try {
        this.tenantMembers = await this.api('GET', '/tenant/members');
    } catch { this.tenantMembers = []; }
},

async inviteMember() {
    try {
        await this.api('POST', '/tenant/invite', this.inviteForm);
        this.inviteForm = { email: '', role: 'member' };
        await this.loadMembers();
        this.showToast('Invitation sent', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async removeMember(userId) {
    if (!confirm('Remove this member from the workspace?')) return;
    try {
        await this.api('DELETE', `/api/tenant/members/${userId}`);
        await this.loadMembers();
        this.showToast('Member removed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async changeMemberRole(userId, newRole) {
    try {
        await this.api('PUT', `/tenant/members/${userId}?role=${newRole}`);
        await this.loadMembers();
        this.showToast('Role updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},


// ===== Super Admin methods =====
async loadAdminInsights() {
    try {
        this.adminInsights = await this.api('GET', '/admin/insights');
        this.allTenants = this.adminInsights?.tenants || [];
    } catch (e) { this.showToast('Failed to load insights', 'error'); }
},

async loadAdminPlans() {
    try {
        this.adminPlans = await this.api('GET', '/admin/plans');
    } catch (e) { this.showToast('Failed to load plans', 'error'); }
},

// ── Platform admin console: Users and Roles ──
adminUsers: [],
adminUsersTab: 'tenant',
adminUserSearch: '',
adminUserTenant: '',
adminUserRole: 'all',
adminAdminForm: { open: false, name: '', email: '', password: '' },

get filteredAdminUsers() {
    const q = (this.adminUserSearch || '').trim().toLowerCase();
    return (this.adminUsers || []).filter(u =>
        this.adminUsersTab === 'platform' || (
            (!this.adminUserTenant || String(u.tenant_id) === String(this.adminUserTenant)) &&
            (this.adminUserRole === 'all' || u.role === this.adminUserRole) &&
            (!q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
        ));
},

async loadAdminUsers() {
    try { this.adminUsers = await this.api('GET', `/admin/users?kind=${this.adminUsersTab}`); }
    catch (e) { this.adminUsers = []; this.showToast(e.message, 'error'); }
},

async addPlatformAdmin() {
    const f = this.adminAdminForm;
    if (!f.name.trim() || !f.email.trim()) return this.showToast('Add a name and an email.', 'error');
    if ((f.password || '').length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('POST', '/admin/platform-admins', { name: f.name, email: f.email, password: f.password });
        this.showToast(`${f.name} can now sign in as a platform admin`, 'success');
        this.adminAdminForm = { open: false, name: '', email: '', password: '' };
        await this.loadAdminUsers();
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminSetPassword(u, pwd = null) {
    if (pwd === null) { this.pcPasswordModal = { open: true, user: u, password: '', tried: false }; return; }
    if (pwd.length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('PUT', `/admin/users/${u.id}/password`, { password: pwd });
        this.showToast(u.is_you ? 'Your password was changed.' : `Password changed for ${u.name}. They were signed out everywhere.`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminToggleUser(u) {
    try {
        await this.api('PUT', `/admin/users/${u.id}/active`, { is_active: !u.is_active });
        this.showToast(u.is_active ? `${u.name} can no longer sign in` : `${u.name} can sign in again`, 'success');
        await this.loadAdminUsers();
    } catch (e) { this.showToast(e.message, 'error'); }
},

async openTenantDetail(tenantId) {
    this.route = 'admin-tenants';
    await this.loadTenantDetail(tenantId);
},

adminRoleColumns: [
    { id: 'company_admin', label: 'Company Admin', cls: 'bg-violet-50 text-violet-700' },
    { id: 'account_manager', label: 'Account Manager', cls: 'bg-sky-50 text-sky-700' },
    { id: 'project_manager', label: 'Project Manager', cls: 'bg-blue-50 text-blue-700' },
    { id: 'team_member', label: 'Team Member', cls: 'bg-emerald-50 text-emerald-700' },
    { id: 'client', label: 'Client user', cls: 'bg-amber-50 text-amber-700' },
],
// [what, [company admin, account manager, project manager, team member, client user]]
adminRoleRows: [
    ['See projects', ['All', 'Their clients', 'Their projects', 'Their projects', 'Their company']],
    ['Add and edit clients', ['yes', 'Their clients', 'no', 'no', 'no']],
    ['Create projects', ['yes', 'For their clients', 'no', 'no', 'no']],
    ['Run a project (plan, releases, risks, project roles)', ['yes', 'yes', 'Their projects', 'no', 'no']],
    ['Work on items and tasks', ['yes', 'yes', 'yes', 'yes', 'no']],
    ['Approve gates', ['When in the chain', 'When in the chain', 'When in the chain', 'When in the chain', 'no']],
    ['Get and send reports', ['All reports', 'As set in Reports', 'As set in Reports', 'As set in Reports', 'Reads client updates']],
    ['Add users and set roles', ['yes', 'no', 'no', 'no', 'no']],
    ['Workspace settings, branding and integrations', ['yes', 'no', 'no', 'no', 'no']],
    ['Client portal: approve UAT, ask for changes, request demos', ['no', 'no', 'no', 'no', 'yes']],
],

customRoles: null,
customRoleForm: null,

async loadCustomRoles() {
    try { this.customRoles = await this.api('GET', '/admin/custom-roles'); }
    catch (e) { this.showToast(e.message, 'error'); }
},

customRoleOff(r) {
    return (this.customRoles?.areas || []).filter(a => r.areas[a.id] === false).map(a => a.label).join(', ');
},

openCustomRole(r) {
    const areas = {};
    (this.customRoles?.areas || []).forEach(a => { areas[a.id] = r ? r.areas[a.id] !== false : true; });
    this.customRoleForm = r
        ? { id: r.id, name: r.name, description: r.description, base_role: r.base_role, areas, is_active: r.is_active, user_count: r.user_count }
        : { id: null, name: '', description: '', base_role: 'project_manager', areas, is_active: true, user_count: 0 };
},

async saveCustomRole() {
    const f = this.customRoleForm;
    if (!f.name.trim()) return this.showToast('Give the role a name.', 'error');
    const body = { name: f.name, description: f.description, base_role: f.base_role, areas: f.areas, is_active: f.is_active };
    try {
        await this.api(f.id ? 'PUT' : 'POST', f.id ? `/admin/custom-roles/${f.id}` : '/admin/custom-roles', body);
        this.showToast(f.id ? `${f.name} saved` : `${f.name} added. Company Admins can now give it to users.`, 'success');
        this.customRoleForm = null;
        await this.loadCustomRoles();
    } catch (e) { this.showToast(e.message, 'error'); }
},

async toggleCustomRole(r) {
    try {
        await this.api('PUT', `/admin/custom-roles/${r.id}`, { name: r.name, description: r.description, base_role: r.base_role, areas: r.areas, is_active: !r.is_active });
        this.showToast(r.is_active ? `${r.name} is off. People with it go back to their base role's full access.` : `${r.name} is on`, 'success');
        await this.loadCustomRoles();
    } catch (e) { this.showToast(e.message, 'error'); }
},

async deleteCustomRole(r) {
    if (!confirm(`Delete the ${r.name} role?`)) return;
    try {
        await this.api('DELETE', `/admin/custom-roles/${r.id}`);
        await this.loadCustomRoles();
        this.showToast(`${r.name} deleted`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async togglePlanActive(p) {
    const next = !p.is_active;
    if (!next) {
        const n = p.tenant_count || 0;
        const msg = n
            ? `Turn off the ${p.name} plan?\n\nNo new tenant can be given it. The ${n} tenant${n === 1 ? '' : 's'} already on it keep${n === 1 ? 's' : ''} it until you move ${n === 1 ? 'it' : 'them'} to another plan (Tenants, then the plan list on each row).`
            : `Turn off the ${p.name} plan?\n\nNo new tenant can be given it. No tenant uses it today.`;
        if (!confirm(msg)) return;
    }
    try {
        await this.api('PUT', `/admin/plans/${p.id}`, { is_active: next });
        p.is_active = next;
        this.showToast(next ? `${p.name} is on` : `${p.name} is off. Tenants already on it keep it.`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async createTenant() {
    try {
        const f = this.newTenantForm;
        if (!f.tenant_name?.trim() || !f.owner_name?.trim() || !f.owner_email?.trim()) throw new Error('Fill in the company name, owner name and owner email.');
        if ((f.owner_password || '').length < 8) throw new Error('The owner password needs at least 8 characters.');
        if (!f.plan_id) throw new Error('Choose a plan for the new tenant.');
        await this.api('POST', '/admin/tenants', { ...f, plan_id: parseInt(f.plan_id) });
        this.newTenantForm = { tenant_name: '', owner_name: '', owner_email: '', owner_password: '', plan_id: '' };
        this.showCreateTenantForm = false;
        await this.loadAdminInsights();
        this.showToast('Tenant created', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async createUserInTenant() {
    try {
        await this.api('POST', `/api/admin/tenants/${this.newUserForm.tenant_id}/users`, this.newUserForm);
        this.newUserForm = { tenant_id: '', name: '', email: '', password: '', role: 'member' };
        await this.loadAdminInsights();
        this.showToast('User created', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async assignTenantPlan(tenantId, planId) {
    try {
        await this.api('PUT', `/admin/tenants/${tenantId}/plan`, { plan_id: parseInt(planId) });
        await this.loadAdminInsights();
        this.showToast('Plan assigned', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async updateTenantStatus(tenantId, status, reason = null) {
    if (status !== 'active' && reason === null) {
        const name = this.selectedTenantDetail?.tenant?.name || 'this tenant';
        this.pcReasonModal = {
            open: true, reason: '', tried: false, danger: true,
            title: (status === 'suspended' ? 'Suspend ' : 'Cancel ') + name + '?',
            body: status === 'suspended' ? 'Its members are signed out and can\'t sign in until you reactivate it. Their data stays.' : 'The tenant stops using Obelion. Its data stays, and you can reactivate it later.',
            confirm: status === 'suspended' ? 'Suspend tenant' : 'Cancel tenant',
            run: (r) => this.updateTenantStatus(tenantId, status, r),
        };
        return;
    }
    try {
        await this.api('PUT', `/admin/tenants/${tenantId}/status?status=${status}` + (reason ? `&reason=${encodeURIComponent(reason)}` : ''));
        await this.loadAdminInsights();
        if (this.route === 'admin-tenants') this.loadConsoleTenants();
        if (this.selectedTenantDetail?.tenant?.id === tenantId) await this.loadTenantDetail(tenantId);
        this.showToast(`Status updated to ${status}`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

// ─── Plan Management ───

resetPlanForm() {
    this.planForm = { name: '', description: '', max_users: 3, max_projects: 1, max_clients: 5, price_monthly: 0, price_yearly: 0, is_active: true, sort_order: 0 };
    this.editingPlanId = null;
},

editPlan(plan) {
    this.editingPlanId = plan.id;
    this.planForm = {
        name: plan.name,
        description: plan.description || '',
        max_users: plan.max_users,
        max_projects: plan.max_projects,
        max_clients: plan.max_clients,
        price_monthly: plan.price_monthly,
        price_yearly: plan.price_yearly,
        is_active: plan.is_active,
        sort_order: plan.sort_order,
    };
    this.showPlanForm = true;
},

async savePlan() {
    try {
        const data = { ...this.planForm };
        // Convert numeric fields
        data.max_users = parseInt(data.max_users) || 999999;
        data.max_projects = parseInt(data.max_projects) || 999999;
        data.max_clients = parseInt(data.max_clients) || 999999;
        data.price_monthly = parseInt(data.price_monthly) || 0;
        data.price_yearly = parseInt(data.price_yearly) || 0;
        data.sort_order = parseInt(data.sort_order) || 0;
        if (this.editingPlanId) {
            await this.api('PUT', `/admin/plans/${this.editingPlanId}`, data);
            this.showToast('Plan updated — limits propagated to tenants', 'success');
        } else {
            await this.api('POST', '/admin/plans', data);
            this.showToast('Plan created', 'success');
        }
        this.showPlanForm = false;
        this.resetPlanForm();
        await this.loadAdminPlans();
        await this.loadAdminInsights();
    } catch (e) { this.showToast(e.message, 'error'); }
},

async deletePlan(planId, planName) {
    if (!confirm(`Delete plan "${planName}"? Tenants on this plan will keep their current limits but become unassigned.`)) return;
    try {
        await this.api('DELETE', `/admin/plans/${planId}`);
        await this.loadAdminPlans();
        await this.loadAdminInsights();
        this.showToast('Plan deleted', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadTenantDetail(tenantId) {
    try {
        this.selectedTenantDetail = await this.api('GET', `/admin/tenants/${tenantId}`);
        // Populate branding form from tenant data
        const b = this.selectedTenantDetail?.tenant?.branding || {};
        const logo = this.selectedTenantDetail?.tenant?.logo_url || '';
        this.adminBrandingForm = {
            app_name: b.app_name || '',
            primary_color: b.primary_color || '#7c3aed',
            logo_url: logo || b.logo_url || '',
            hide_powered_by: b.hide_powered_by || false,
        };
    } catch (e) { this.showToast('Failed to load tenant detail', 'error'); }
},

async adminAddMember(tenantId) {
    try {
        await this.api('POST', `/admin/tenants/${tenantId}/members`, { name: this.adminAddUserForm.name, email: this.adminAddUserForm.email, password: this.adminAddUserForm.password, role: this.adminAddUserForm.role });
        this.adminAddUserForm = { name: '', email: '', password: '', role: 'member' };
        await this.loadTenantDetail(tenantId);
        await this.loadAdminInsights();
        this.showToast('User added', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminRemoveMember(tenantId, userId) {
    if (!confirm('Remove this user from the tenant?')) return;
    try {
        await this.api('DELETE', `/admin/tenants/${tenantId}/members/${userId}`);
        await this.loadTenantDetail(tenantId);
        await this.loadAdminInsights();
        this.showToast('User removed', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminChangeMemberRole(tenantId, userId, newRole) {
    try {
        await this.api('PUT', `/admin/tenants/${tenantId}/members/${userId}?role=${newRole}`);
        await this.loadTenantDetail(tenantId);
        this.showToast('Role updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminResetPassword(tenantId, userId) {
    const pwd = prompt('New password (at least 8 characters):');
    if (pwd === null) return;
    if (pwd.length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('PUT', `/admin/users/${userId}/password`, { password: pwd });
        this.showToast('Password changed. They were signed out everywhere.', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminToggleMemberActive(tenantId, userId, currentActive) {
    try {
        await this.api('PUT', `/admin/tenants/${tenantId}/members/${userId}?is_active=${!currentActive}`);
        await this.loadTenantDetail(tenantId);
        this.showToast(`User ${!currentActive ? 'activated' : 'deactivated'}`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async adminUpdateBranding(tenantId) {
    try {
        await this.api('PUT', `/admin/tenants/${tenantId}/branding`, this.adminBrandingForm);
        await this.loadTenantDetail(tenantId);
        this.showToast('Branding updated', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},


// ===== Tenant Admin: User Management =====
async tenantCreateUser() {
    try {
        await this.api('POST', `/tenant/users?name=${encodeURIComponent(this.tenantCreateForm.name)}&email=${encodeURIComponent(this.tenantCreateForm.email)}&password=${encodeURIComponent(this.tenantCreateForm.password)}&role=${this.tenantCreateForm.role}`);
        this.tenantCreateForm = { name: '', email: '', password: '', role: 'member' };
        await this.loadMembers();
        await this.loadUsage();
        this.showToast('User added', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async tenantResetPassword(userId) {
    const pwd = prompt('Enter new password (min 8 characters):');
    if (!pwd || pwd.length < 8) { if (pwd) this.showToast('Password too short', 'error'); return; }
    try {
        await this.api('PUT', `/tenant/user-accounts/${userId}/password`, { password: pwd });
        this.showToast('Password reset', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async tenantToggleActive(userId, currentActive) {
    try {
        await this.api('PUT', `/tenant/members/${userId}/toggle-active`);
        await this.loadMembers();
        this.showToast(`User ${!currentActive ? 'activated' : 'deactivated'}`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadIntegrations() {
    try {
        this.integrations = await this.api('GET', '/tenant/settings');
    } catch { this.integrations = {}; }
},

async saveIntegrations() {
    try {
        const payload = {};
        if (this.integrationForm.github_token) payload.github_token = this.integrationForm.github_token;
        if (this.integrationForm.ai_api_key) payload.ai_api_key = this.integrationForm.ai_api_key;
        if (this.integrationForm.ai_base_url) payload.ai_base_url = this.integrationForm.ai_base_url;
        if (this.integrationForm.ai_model) payload.ai_model = this.integrationForm.ai_model;
        await this.api('PUT', '/tenant/settings', payload);
        await this.loadIntegrations();
        this.integrationForm = { github_token: '', ai_api_key: '', ai_base_url: '', ai_model: '' };
        this.showToast('Integrations saved', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadUsage() {
    try {
        const data = await this.api('GET', '/tenant/usage');
        const limits = await this.api('GET', '/tenant/usage/history?days=1');
        const current = limits.current || {};
        const lim = limits.limits || {};
        this.usageMetrics = [
            { key: 'users', label: 'Team Members', current: current.users || 0, limit: lim.users || 3 },
            { key: 'projects', label: 'Projects', current: current.projects || 0, limit: lim.projects || 1 },
            { key: 'releases', label: 'Releases', current: current.releases || 0, limit: lim.releases || 999999 },
            { key: 'backlog_items', label: 'Backlog Items', current: current.backlog_items || 0, limit: lim.backlog_items || 999999 },
        ];
    } catch { this.usageMetrics = []; }
},

async createUser() {
    try {
        await this.api('POST', '/users', this.userForm);
        this.userForm = { name: '', email: '', password: '', system_role: 'member' };
        await this.loadUsers();
        this.showToast('User created', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async deleteUser(id) {
    try {
        await this.api('DELETE', `/users/${id}`);
        await this.loadUsers();
        this.showToast('User deleted', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async assignRole() {
    try {
        await this.api('POST', `/projects/${this.assignmentForm.project_id}/assignments`, this.assignmentForm);
        this.assignmentForm = { user_id: '', role_id: '', project_id: '' };
        await this.loadUsers();
        this.showToast('RACI role assigned', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

assignableUsers(roleName) {
    // All system users, but exclude those already assigned to THIS role on
    // this project. While a change-assignee dropdown is open for this role,
    // keep the current assignee selectable (swap back to them).
    const editingThis = this.editAssign && this.editAssign.role === roleName;
    const assignedIds = this.projectAssignments
        .filter(a => a.role_name === roleName && (!editingThis || a.id !== this.editAssign.id))
        .map(a => a.user_id);
    return (this.users || []).filter(u => !assignedIds.includes(u.id));
},

filterReqUsers(roleName) {
    const q = (this.reqUserSearch[roleName] || '').toLowerCase().trim();
    const pool = this.assignableUsers(roleName);
    if (!q) {
        this.reqUserResults = pool.slice(0, 10);
    } else {
        this.reqUserResults = pool.filter(u =>
            (u.name || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q)
        ).slice(0, 10);
    }
},

async assignRequiredRole(roleName, userId) {
    if (!userId || !this.selectedProject) return;
    this.reqUserFocused = null;
    this.reqUserSearch[roleName] = '';
    const role = (this.roles || []).find(r => r.name === roleName);
    if (!role) { this.showToast(`Role '${roleName}' not found`, 'error'); return; }
    try {
        await this.api('POST', `/projects/${this.selectedProject.id}/assignments`, {
            user_id: parseInt(userId),
            role_id: role.id,
            project_id: this.selectedProject.id,
        });
        this.projectAssignments = await this.api('GET', `/projects/${this.selectedProject.id}/assignments`);
        this.showToast(`${roleName} assigned`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async assignAM() {
    try {
        await this.api('PUT', `/clients/${this.amForm.client_id}/account-manager`, { account_manager_id: parseInt(this.amForm.user_id) });
        this.amForm = { client_id: '', user_id: '' };
        await this.loadUsers();
        await this.loadClients();
        this.showToast('Account Manager assigned', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async assignPM() {
    try {
        await this.api('PUT', `/projects/${this.pmForm.project_id}/project-manager`, { project_manager_id: parseInt(this.pmForm.user_id) });
        this.pmForm = { project_id: '', user_id: '' };
        await this.loadUsers();
        this.showToast('Project Manager assigned', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async loadClients() {
    this.clientsLoading = true;
    try { this.clients = await this.api('GET', '/clients'); }
    catch (e) { this.showToast('Failed to load clients: ' + e.message, 'error'); }
    this.clientsLoading = false;
},

getClientName(id) { return this.clients.find(c => c.id === id)?.name || 'Unknown'; },

getUserName(id) {
    const u = (this.users || []).find(u => u.id === id);
    return u ? (u.full_name || u.name || '') : '';
},

userInitials(name) {
    const n = name || (this.currentUser && (this.currentUser.full_name || this.currentUser.name)) || '';
    const parts = n.split ? n.split(' ').filter(Boolean) : [];
    return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : n.slice(0, 2).toUpperCase();
},

teamRoleLabel(u) {
    // Screen 12's identity line: the system role at a glance.
    const map = { super_admin: 'Owner', tenant_admin: 'Admin' };
    return map[u.system_role] || 'Member';
},

teamRoleFilter: 'Everyone',

get teamRoleFilters() {
    // Handoff 12's filter chips: Everyone + one per distinct department (proto 12).
    const counts = {};
    for (const u of (this.users || [])) {
        const dept = u.department || 'No department';
        counts[dept] = (counts[dept] || 0) + 1;
    }
    return [
        { label: 'Everyone', n: (this.users || []).length },
        ...Object.keys(counts).sort().map(label => ({ label, n: counts[label] })),
    ];
},

get teamFilteredUsers() {
    // The chips filter the people rows by department (proto 12).
    if (!this.teamRoleFilter || this.teamRoleFilter === 'Everyone') return this.users || [];
    return (this.users || []).filter(u => (u.department || 'No department') === this.teamRoleFilter);
},

async loadProfileStats() {
    // Screen 14: my at-a-glance stats + gate roles (server read, /auth/me/stats).
    try {
        this.profileStats = await this.api('GET', '/auth/me/stats');
    } catch { /* keep defaults */ }
},

clientProjectsOf(c) {
    // Screen 10's Engagements column: the client's projects, newest-first.
    return (this.projects || []).filter(p => p.client_id === c.id);
},

get clientsSubtitle() {
    // Screen 10: "6 clients · 6 projects · 1 with a client portal".
    const list = this.clients || [];
    const portal = list.filter(c => c.portal_enabled).length;
    const np = (this.projects || []).length;
    return list.length + (list.length === 1 ? ' client · ' : ' clients · ') + np + (np === 1 ? ' project · ' : ' projects · ') + portal + ' with a client portal';
},

openClient(client) {
    this.selectedClient = client;
    this.route = 'client-detail';
},

backToClients() {
    this.selectedClient = null;
    this.route = 'clients';
},

openClientModal(client = null) {
    this.editingClient = client ? { ...client } : { name: '', contact_name: '', contact_email: '', description: '', industry: '' };
    this.clientModalOpen = true;
},

async saveClient() {
    try {
        if (this.editingClient.id) {
            const updated = await this.api('PUT', '/clients/' + this.editingClient.id, this.editingClient);
            this.showToast('Client updated successfully');
            // Update selectedClient if we're on the detail page
            if (this.selectedClient && this.selectedClient.id === this.editingClient.id) {
                this.selectedClient = { ...this.selectedClient, ...updated };
            }
        } else {
            await this.api('POST', '/clients', this.editingClient);
            this.showToast('Client created successfully');
        }
        this.clientModalOpen = false;
        await this.loadClients();
    } catch (e) { this.showToast('Failed: ' + e.message, 'error'); }
},

async deleteClient(client) {
    if (!confirm('Delete "' + client.name + '"? This will also delete related projects.')) return;
    try {
        await this.api('DELETE', '/clients/' + client.id);
        this.showToast('Client deleted');
        await Promise.all([this.loadClients(), this.loadProjects()]);
    } catch (e) { this.showToast('Failed: ' + e.message, 'error'); }
},

async loadProjects() {
    this.projectsLoading = true;
    try {
        // Full list every time — the Projects page filters client-side
        // (status pill + client select + search, screen 09), so the old
        // ?client_id re-fetch is gone.
        this.projects = await this.api('GET', '/projects');
    } catch (e) { this.showToast('Failed to load projects: ' + e.message, 'error'); }
    this.projectsLoading = false;
},

// ===== Projects page (screen 09): status pill + client select + search =====
get projectStatusCounts() {
    const list = this.projects || [];
    return {
        all: list.length,
        active: list.filter(p => p.status === 'Active').length,
        onhold: list.filter(p => p.status === 'On Hold').length,
        completed: list.filter(p => p.status === 'Completed').length,
    };
},

get projectsSubtitle() {
    const counts = this.projectStatusCounts;
    const clientIds = new Set((this.projects || []).map(p => p.client_id));
    return counts.active + ' active across ' + clientIds.size + ' client' + (clientIds.size === 1 ? '' : 's');
},

get filteredProjects() {
    const status = this.projectStatusFilter || 'all';
    const q = (this.projectSearch || '').trim().toLowerCase();
    const client = this.projectFilter ? String(this.projectFilter) : '';
    return (this.projects || []).filter(p => {
        if (status === 'active' && p.status !== 'Active') return false;
        if (status === 'onhold' && p.status !== 'On Hold') return false;
        if (status === 'completed' && p.status !== 'Completed') return false;
        if (client && String(p.client_id) !== client) return false;
        if (q) {
            const hay = ((p.name || '') + ' ' + (p.description || '') + ' ' + this.getClientName(p.client_id)).toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
},

// Card date — "30 Sep" (screen 09's next-release line).
projectCardDate(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d)) return dateStr;
    return d.getDate() + ' ' + d.toLocaleDateString('en-US', { month: 'short' });
},

// Card health tag tone — health.py's thresholds (80/60/40).
projectHealthTone(score) {
    if (score == null) return { bg: 'bg-callout', text: 'text-muted' };
    if (score >= 80) return { bg: 'bg-tone-green-bg', text: 'text-tone-green' };
    if (score >= 60) return { bg: 'bg-tone-yellow-bg', text: 'text-tone-yellow' };
    if (score >= 40) return { bg: 'bg-tone-orange-bg', text: 'text-tone-orange' };
    return { bg: 'bg-tone-red-bg', text: 'text-tone-red' };
},

// Card avatar tone — deterministic cycle by position (screen 09).
projectCardTone(i) {
    const tones = [
        { bg: 'bg-tone-purple-bg', text: 'text-tone-purple' },
        { bg: 'bg-tone-blue-bg', text: 'text-tone-blue' },
        { bg: 'bg-tone-pink-bg', text: 'text-tone-pink' },
        { bg: 'bg-tone-orange-bg', text: 'text-tone-orange' },
    ];
    return tones[i % tones.length];
},

    // ─── New-project wizard (handoff 30): 4 steps — Basics | Team & roles | GitHub & resources | Review ───
    wizardOpen: false,
    wizardStep: 0,
    wizardTried: false,
    wizardSteps: ["Basics", "Team & roles", "GitHub & resources", "Review"],
    wizardForm: {
        name: '', clientId: '', newClient: '', startVersion: '1.0.0',
        targetDate: '', description: '', leadId: '', roles: {},
        gh: { connected: false, repo: '', board: '', exportPhase: '', prefix: '' },
        brief: '', docs: '', figma: '',
    },
    wizardGateRoles: [
        { name: 'Product Manager', description: 'Owns the plan and the work; approves leaving UAT' },
        { name: 'Product Owner', description: 'Owns acceptance; approves leaving Planning' },
        { name: 'Tech Lead', description: 'Owns the build; approves leaving In Progress' },
        { name: 'QA Lead', description: 'Owns quality; approves leaving Testing' },
        { name: 'DevOps Lead', description: 'Owns deployment; approves Pre-Release and Released' },
    ],
    openNewProjectWizard(preset = {}) {
        this.wizardForm = {
            name: '', tone: 'blue', clientId: (this.clients && this.clients[0] ? this.clients[0].id : ''),
            newClient: '', startVersion: '1.0.0', targetDate: '', description: '',
            leadId: '', roles: {},
            gh: { connected: false, repo: '', board: '', exportPhase: '', prefix: '' },
            brief: '', docs: '', figma: '',
        };
        Object.assign(this.wizardForm, preset || {});
        this.wizardStep = 0;
        this.wizardTried = false;
        this.wizardOpen = true;
    },
    get wizardErrors() {
        const f = this.wizardForm;
        return {
            name: !f.name || !f.name.trim() ? "Give the project a name." : "",
            client: f.clientId === "__new" && !(f.newClient || "").trim() ? "Name the new client, or pick an existing one." : "",
            version: !f.startVersion || !/^\d+\.\d+\.\d+$/.test(f.startVersion.trim()) ? "Use three numbers, e.g. 1.0.0." : "",
            repo: f.gh && f.gh.connected && !(f.gh.repo || "").includes("/") ? "Use owner/repository." : "",
        };
    },
    wizardValid(step) {
        const e = this.wizardErrors;
        if (step === 0) return !e.name && !e.client && !e.version;
        if (step === 2) return !(this.wizardForm.gh && this.wizardForm.gh.connected && e.repo);
        return true;
    },
    wizardStepReachable(step) {
        for (let previous = 0; previous < step; previous += 1) {
            if (!this.wizardValid(previous)) return false;
        }
        return true;
    },
    wizardMissing(step) {
        const e = this.wizardErrors;
        if (step === 0) return [e.name, e.client, e.version].filter(Boolean);
        if (step === 2) return this.wizardForm.gh && this.wizardForm.gh.connected && e.repo ? [e.repo] : [];
        return [];
    },
    async createWizardClient() {
        const name = (this.wizardForm.newClient || "").trim();
        if (!name) return null;
        const created = await this.api('POST', '/clients', { name });
        await this.loadClients();
        return created.id ?? (this.clients.find(c => c.name === name) || {}).id ?? null;
    },
    async createProjectFromWizard() {
        const step = 3;
        if (!this.wizardValid(0) || !this.wizardValid(2)) { this.wizardTried = true; this.wizardStep = !this.wizardValid(0) ? 0 : 2; return; }
        try {
            const f = this.wizardForm;
            const clientId = f.clientId === "__new" ? await this.createWizardClient() : f.clientId;
            if (!clientId) { this.showToast(this.wizardErrors.client, 'error'); return; }
            const project = await this.api('POST', '/projects', {
                name: f.name.trim(), client_id: clientId,
                description: f.description || null,
                version_prefix: f.startVersion ? f.startVersion.split('.').slice(0, 2).join('.') : null,
                start_date: f.targetDate || null,
            });
            const pid = project.id;
            if (f.leadId) await this.api('PUT', `/projects/${pid}/project-manager`, { project_manager_id: f.leadId });
            const roleNames = Object.keys(f.roles || {}).filter(r => f.roles[r]);
            if (roleNames.length) {
                const defs = await this.api('GET', `/projects/${pid}/gate-roles`);
                for (const rn of roleNames) {
                    const def = (defs || []).find(d => d.role_name === rn);
                    if (def) await this.api('POST', `/projects/${pid}/assignments`, { project_id: pid, user_id: f.roles[rn], role_id: def.role_id });
                }
            }
            if (f.gh.connected && f.gh.repo) {
                await this.api('PUT', `/projects/${pid}/github-config`, {
                    repo: f.gh.repo, auto_export: !!f.gh.exportPhase,
                    export_trigger_phase: f.gh.exportPhase || null,
                    issue_title_prefix: f.gh.prefix || '', default_labels: 'from-pmo',
                });
            }
            this.wizardOpen = false;
            this.showToast('Project created successfully');
            await this.loadProjects();
            if (typeof this.openProject === 'function') {
                const full = (this.projects || []).find(p => p.id === pid);
                if (full) this.openProject(full);
            }
        } catch (e) {
            this.showToast(e.message || 'Failed to create the project', 'error');
        }
    },
openProjectModal(project = null) {
    this.editingProject = project ? { ...project } : { name: '', client_id: '', status: 'Active', github_repo: '', description: '', version_prefix: '', dev_url: '', uat_url: '', prod_url: '' };
    this.projectModalOpen = true;
},

async saveProject() {
    try {
        if (this.editingProject.id) {
            await this.api('PUT', '/projects/' + this.editingProject.id, this.editingProject);
            this.showToast('Project updated successfully');
        } else {
            await this.api('POST', '/projects', this.editingProject);
            this.showToast('Project created successfully');
        }
        this.projectModalOpen = false;
        await this.loadProjects();
    } catch (e) { this.showToast('Failed: ' + e.message, 'error'); }
},

async deleteProject(project) {
    if (!confirm('Delete "' + project.name + '"?')) return;
    try {
        await this.api('DELETE', '/projects/' + project.id);
        this.showToast('Project deleted');
        await this.loadProjects();
    } catch (e) { this.showToast('Failed: ' + e.message, 'error'); }
},

showToast(message, type = 'success') {
    this.toast = { show: true, message, type };
    setTimeout(() => this.toast.show = false, 3000);
},

// ===== P4 automation methods =====
async loadAutomation() {
    try {
        const data = await this.api('GET', '/automation/rules');
        this.automationRules = data.rules || data || [];
    } catch { this.automationRules = []; }
},
async createAutomationRule() {
    const d = this.ruleDraft || {};
    if (!d.trigger) { this.showToast('Select a trigger first', 'error'); return; }
    if (!d.action) { this.showToast('Select an action first', 'error'); return; }
    const action = d.action === 'notify' ? { type: 'notify', role: d.role || 'gate_owner' } : { type: d.action };
    this.savingRule = true;
    try {
        await this.api('POST', '/automation/rules', {
            name: 'When ' + d.trigger + ' → ' + d.action,
            trigger: d.trigger,
            actions: [action],
        });
        this.ruleDraft = { trigger: '', action: '', role: 'gate_owner' };
        await this.loadAutomation();
        this.showToast('Automation rule created');
    } catch (e) { this.showToast(e.message || 'Could not create rule', 'error'); }
    finally { this.savingRule = false; }
},

// ===== Agent Library: NL rule generation =====
agentDescription: '',
agentDraft: null,
async generateAgentDraft() {
    const description = (this.agentDescription || '').trim();
    if (!description) { this.showToast('Describe the automation first', 'error'); return; }
    try {
        this.agentDraft = await this.api('POST', '/automation/generate', { description });
    } catch (e) { this.showToast(e.message || "Couldn't map that to a trigger", 'error'); }
},
async saveAgentDraft() {
    if (!this.agentDraft) return;
    try {
        await this.api('POST', '/automation/rules', {
            name: this.agentDraft.name || this.agentDescription.slice(0, 100),
            trigger: this.agentDraft.trigger,
            conditions: this.agentDraft.conditions,
            actions: this.agentDraft.actions,
            description: this.agentDraft.nl_description,
        });
        this.agentDraft = null;
        this.agentDescription = '';
        await this.loadAutomation();
        this.showToast('Agent saved — enable it to run', 'success');
    } catch (e) { this.showToast(e.message || 'Failed to save agent', 'error'); }
},

async runAutomationScan() {
    try {
        this.automationScan = await this.api('POST', '/automation/scan', {});
        this.automationScan.scanning = false;
        await this.loadAutomation();
        const n = (this.automationScan.proposals || []).length;
        this.showToast(n ? `Scan found ${n} pattern${n === 1 ? '' : 's'} — review and enable` : 'Scan complete — no repeated patterns yet');
    } catch (e) { this.showToast(e.message, 'error'); }
},

// ===== Officer (route 10): rules master switch, Scan now, last runs =====
async loadOfficerStatus() {
    try {
        this.officerStatus = await this.api('GET', '/officer/status');
        this.officerRulesOn = this.officerStatus.rules_enabled !== false;
        const jobs = (this.officerStatus.scheduler && this.officerStatus.scheduler.jobs) || {};
        this.officerLastRuns = Object.keys(jobs).map(name => {
            const info = jobs[name] || {};
            const last = info.last_run;
            let label = '—';
            if (last) label = 'window ' + (last.window || '?') + ' · ' + (last.tenants || 0) + ' tenants';
            return { name: name, last: label };
        });
    } catch { this.officerStatus = null; this.officerLastRuns = []; }
},

async toggleOfficerRules() {
    const target = !this.officerRulesOn;
    this.officerRulesSaving = true;
    try {
        await this.api('PUT', '/officer/rules', { enabled: target });
        this.officerRulesOn = target;
        this.showToast(target ? 'Rules on — the sweep runs hourly' : 'Rules off — the sweep pauses for this tenant', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
    finally { this.officerRulesSaving = false; }
},

async runOfficerScan() {
    this.officerScanning = true;
    try {
        const res = await this.api('POST', '/officer/scan', {});
        if (res.rules === 'off') {
            this.officerScanResult = null;
            this.showToast('Rules are off — turn them on to scan', 'error');
        } else {
            this.officerScanResult = res;
            this.showToast('Scan complete — evaluated ' + (res.evaluated || 0) + ', fired ' + (res.fired || 0), 'success');
        }
        await this.loadOfficerStatus();
    } catch (e) { this.showToast(e.message, 'error'); }
    finally { this.officerScanning = false; }
},

async enableRule(id) {
    try {
        await this.api('POST', `/ai/automation/rules/${id}/enable`, {});
        await this.loadAutomation();
        this.showToast('Rule enabled — it now runs on every scan', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async disableRule(id) {
    try {
        await this.api('POST', `/ai/automation/rules/${id}/disable`, {});
        await this.loadAutomation();
        this.showToast('Rule disabled', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async deleteRule(id) {
    if (!confirm('Delete this automation rule?')) return;
    try {
        await this.api('DELETE', `/ai/automation/rules/${id}`);
        await this.loadAutomation();
        this.showToast('Rule deleted');
    } catch (e) { this.showToast(e.message, 'error'); }
},

// ===== P4 lifecycle template builder methods =====
async loadLifecycle() {
    try {
        const data = await this.api('GET', '/lifecycle/templates');
        this.lifecycleTemplates = data.templates || [];
        this.lifecycleTypes = await this.api('GET', '/lifecycle/types');
    } catch { this.lifecycleTemplates = []; this.lifecycleTypes = []; }
},

// The release ladder as typed — drives the per-stage gate-role inputs
lifecycleStageList() {
    return (this.lifecycleForm.release_stages || '').split(',').map(s => s.trim()).filter(Boolean);
},

async saveLifecycleTemplate() {
    const f = this.lifecycleForm;
    try {
        await this.api('POST', '/lifecycle/templates', {
            project_type: f.project_type,
            name: f.name,
            description: f.description || null,
            item_phases: f.item_phases.split(',').map(s => s.trim()).filter(Boolean),
            release_stages: f.release_stages.split(',').map(s => s.trim()).filter(Boolean),
            gate_deliverables: {},
            gate_roles: { ...(f.gate_roles || {}) },
            fields: [],
        });
        this.showLifecycleForm = false;
        this.lifecycleForm = { project_type: '', name: '', description: '', item_phases: '', release_stages: '', gate_roles: {}, fields_text: '' };
        await this.loadLifecycle();
        this.showToast('Lifecycle template saved — new projects of this type use it', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async editLifecycleTemplate(t) {
    this.lifecycleForm = {
        project_type: t.project_type,
        name: t.name,
        description: t.description || '',
        item_phases: (t.item_phases || []).join(', '),
        release_stages: (t.release_stages || []).join(', '),
        gate_roles: { ...(t.gate_roles || {}) },
        fields_text: '',
    };
    this.showLifecycleForm = true;
},

async deleteLifecycleTemplate(id) {
    if (!confirm('Remove this template? The project type falls back to the built-in lifecycle.')) return;
    try {
        await this.api('DELETE', `/lifecycle/templates/${id}`);
        await this.loadLifecycle();
        this.showToast('Template removed — built-in lifecycle restored', 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

};
