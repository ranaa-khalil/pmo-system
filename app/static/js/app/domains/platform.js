// Platform admin console (Super admin): overview, tenants, plans, users,
// reporting, audit log and platform settings — matching the approved design.
// Every change is checked on the server against the admin's platform role
// and written to the platform audit log.

export const platform = {
    // ---- shared ----
    pcMe: null,              // {id, role, perms}
    pcRoles: [],             // platform roles with perms and summaries
    pcPermLabels: {},
    pcCurrency: 'SAR',

    // ---- overview ----
    pcOverview: null,
    pcOverviewLoading: false,

    // ---- tenants ----
    pcTenants: [],
    pcTenantsLoading: false,
    pcTenantQ: '',
    pcTenantStatus: 'All',
    pcTenantPlan: 'all',
    pcTenantNear: false,
    pcTenantDrawer: { open: false, tried: false, busy: false, error: '', f: {} },

    // ---- plans ----
    pcPlanDrawer: { open: false, id: null, tried: false, busy: false, error: '', f: {}, orig: null, reason: '' },
    pcPlanDeactivate: { plan: null, to: 'keep', busy: false },

    // ---- users ----
    pcAdminModal: { open: false, tried: false, busy: false, error: '', f: { name: '', email: '', password: '', role: 'Support' } },

    // ---- settings ----
    pcSettingsTab: 'general',
    pcSettings: null,
    pcSettingsDraft: null,
    pcRoleDrawer: { open: false, tried: false, busy: false, error: '', f: { name: '', description: '', base_role: 'project_manager', levels: {}, is_active: true } },

    // ---- reporting ----
    pcReporting: null,
    pcReportingTab: 'reports',

    // ---- audit ----
    pcAudit: { items: [], actions: [] },
    pcAuditQ: '',
    pcAuditAction: '',

    pcPasswordModal: { open: false, user: null, password: '', tried: false },
    pcSavePassword() {
        const m = this.pcPasswordModal;
        m.tried = true;
        if (m.password.length < 8) return;
        const u = m.user, pwd = m.password;
        this.pcPasswordModal = { open: false, user: null, password: '', tried: false };
        this.adminSetPassword(u, pwd);
    },

    // ---- confirm with a reason (kept in the audit log) ----
    pcReasonModal: { open: false, title: '', body: '', confirm: 'Confirm', danger: false, reason: '', tried: false, run: null },
    pcReasonConfirm() {
        const m = this.pcReasonModal;
        m.tried = true;
        if (!m.reason.trim()) return;
        const run = m.run;
        const reason = m.reason.trim();
        this.pcReasonModal = { open: false, title: '', body: '', confirm: 'Confirm', danger: false, reason: '', tried: false, run: null };
        if (run) run(reason);
    },

    // ---- workspace announcement banner ----
    platformAnnouncement: null,
    announcementHidden: false,

    PC_STATUS_TONE: { Active: 'green', Trial: 'blue', Suspended: 'orange', Cancelled: 'gray' },
    PC_ROLE_TONE: { 'Super admin': 'purple', Support: 'blue', Billing: 'green', 'Customer Success': 'orange' },

    pcCan(perm) { return !!(this.pcMe && (this.pcMe.perms || []).includes(perm)); },
    pcTag(tone) {
        return 'inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded px-2 text-xs font-medium bg-tone-' + (tone || 'gray') + '-bg text-tone-' + (tone || 'gray');
    },
    pcMoney(n) {
        const v = Math.round(Number(n) || 0);
        return v.toLocaleString('en-US') + ' ' + (this.pcCurrency || 'SAR');
    },
    pcRel(iso) {
        if (!iso) return 'Never';
        const d = new Date(iso);
        if (isNaN(d)) return iso;
        const days = Math.round((Date.now() - d.getTime()) / 86400000);
        if (days <= 0) return 'Today';
        if (days === 1) return 'Yesterday';
        if (days < 30) return days + ' days ago';
        if (days < 365) return Math.round(days / 30) + ' months ago';
        return Math.round(days / 365) + ' years ago';
    },
    pcDate(iso) {
        if (!iso) return '—';
        const d = new Date(String(iso).length <= 10 ? iso + 'T00:00:00' : iso);
        return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    },
    pcDateTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        return isNaN(d) ? iso : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    },
    pcLimit(v) { return v === null || v === undefined || v >= 999999 ? 'Unlimited' : Number(v).toLocaleString('en-US'); },

    async pcLoadMe() {
        try {
            const r = await this.api('GET', '/admin/platform-roles');
            this.pcRoles = r.roles || [];
            this.pcPermLabels = r.perm_labels || {};
            this.pcMe = r.me;
        } catch (e) { /* the console still reads */ }
    },

    // ===== Overview =====
    async loadConsoleOverview() {
        this.pcOverviewLoading = true;
        try {
            this.pcOverview = await this.api('GET', '/admin/console/overview');
            this.pcCurrency = this.pcOverview.currency || 'SAR';
        } catch (e) { this.showToast(e.message, 'error'); }
        this.pcOverviewLoading = false;
    },
    get pcOverviewLead() {
        const o = this.pcOverview;
        if (!o) return '';
        const c = o.counts;
        const n = (o.attention || []).length;
        return `${c.total} ${c.total === 1 ? "tenant" : "tenants"}: ${c.active} active, ${c.trial} on trial, ${c.suspended} suspended, ${c.cancelled} cancelled. ` + (n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} a look.` : 'Nothing needs a look.');
    },
    get pcMonthMax() { return Math.max(1, ...((this.pcOverview?.months || []).map(m => m.count))); },
    get pcPlanBarTotal() { return Math.max(1, (this.pcOverview?.plans || []).reduce((a, p) => a + p.tenants, 0)); },
    PC_PLAN_COLORS: ['bg-faint', 'bg-fill-blue', 'bg-fill-purple', 'bg-fill-green', 'bg-fill-orange', 'bg-fill-red'],

    // ===== Tenants =====
    async loadConsoleTenants() {
        this.pcTenantsLoading = true;
        try { this.pcTenants = await this.api('GET', '/admin/console/tenants'); }
        catch (e) { this.showToast(e.message, 'error'); }
        this.pcTenantsLoading = false;
    },
    pcTenantCount(s) { return s === 'All' ? this.pcTenants.length : this.pcTenants.filter(t => t.display_status === s).length; },
    get pcTenantsShown() {
        const q = this.pcTenantQ.trim().toLowerCase();
        return this.pcTenants
            .filter(t => this.pcTenantStatus === 'All' || t.display_status === this.pcTenantStatus)
            .filter(t => this.pcTenantPlan === 'all' || String(t.plan_id) === String(this.pcTenantPlan))
            .filter(t => !this.pcTenantNear || (t.tightest && t.tightest.pct >= 0.8))
            .filter(t => !q || `${t.name} ${t.slug} ${(t.emails || []).join(' ')}`.toLowerCase().includes(q));
    },
    pcBarTone(pct) { return pct >= 1 ? 'bg-fill-red' : pct >= 0.8 ? 'bg-fill-orange' : 'bg-fill-green'; },
    pcSlugify(s) { return (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24); },
    openNewTenant() {
        const activePlans = (this.adminPlans || []).filter(p => p.is_active);
        const def = this.pcSettings?.default_plan_id || (activePlans[0] && activePlans[0].id) || '';
        this.pcTenantDrawer = { open: true, tried: false, busy: false, error: '', f: {
            name: '', slug: '', slugEdited: false, owner_name: '', owner_email: '', owner_password: '',
            plan_id: def, trial: true, billing_cycle: 'Yearly', billing_ref: '',
        } };
        if (!(this.adminPlans || []).length) this.loadAdminPlans();
    },
    get pcNewSlug() { const f = this.pcTenantDrawer.f; return f.slugEdited ? f.slug : this.pcSlugify(f.name); },
    get pcTenantErrs() {
        const f = this.pcTenantDrawer.f || {};
        const slug = this.pcNewSlug;
        return {
            name: !(f.name || '').trim() ? 'Enter the company name' : '',
            slug: !slug ? 'Choose a subdomain' : !/^[a-z0-9-]{3,24}$/.test(slug) ? '3–24 characters: lowercase letters, numbers and dashes' : this.pcTenants.some(t => t.slug === slug) ? 'That subdomain is taken' : '',
            owner_name: !(f.owner_name || '').trim() ? "Enter the Company Admin's name" : '',
            owner_email: !/^\S+@\S+\.\S+$/.test((f.owner_email || '').trim()) ? 'Enter a valid email' : '',
            owner_password: (f.owner_password || '').length < 8 ? 'At least 8 characters' : '',
            plan_id: !f.plan_id ? 'Choose a plan' : '',
        };
    },
    get pcNewTenantPlan() { return (this.adminPlans || []).find(p => String(p.id) === String(this.pcTenantDrawer.f.plan_id)) || null; },
    async saveNewTenant() {
        const d = this.pcTenantDrawer;
        d.tried = true;
        d.error = '';
        if (Object.values(this.pcTenantErrs).some(Boolean)) return;
        d.busy = true;
        try {
            const f = d.f;
            const res = await this.api('POST', '/admin/tenants', {
                tenant_name: f.name.trim(), slug: this.pcNewSlug, owner_name: f.owner_name.trim(),
                owner_email: f.owner_email.trim(), owner_password: f.owner_password, plan_id: parseInt(f.plan_id),
                trial: !!f.trial, billing_cycle: f.billing_cycle, billing_ref: f.billing_ref.trim(),
            });
            this.showToast(`${f.name.trim()} created · ${f.owner_name.trim()} can sign in now`, 'success');
            d.open = false;
            await this.loadConsoleTenants();
            if (res && res.tenant_id) this.loadTenantDetail(res.tenant_id);
        } catch (e) { d.error = e.message; }
        d.busy = false;
    },
    async pcSaveBilling(tenantId, values, msg) {
        try {
            await this.api('PUT', `/admin/tenants/${tenantId}/billing`, values);
            this.showToast(msg || 'Billing details saved', 'success');
            await this.loadTenantDetail(tenantId);
            this.loadConsoleTenants();
        } catch (e) { this.showToast(e.message, 'error'); }
    },

    // ===== Plans =====
    PC_LIMITS: [
        ['max_users', 'Members'], ['max_projects', 'Projects'], ['max_clients', 'Clients'], ['max_releases', 'Releases'],
        ['max_backlog_items', 'Backlog items'], ['max_ai_calls', 'AI calls / month'], ['max_portals', 'Client portals'],
    ],
    get pcPlansSorted() { return [...(this.adminPlans || [])].sort((a, b) => Number(!a.is_active) - Number(!b.is_active) || (a.sort_order || 0) - (b.sort_order || 0)); },
    pcPlanSave(p) { return p.price_monthly ? Math.round((1 - (p.price_yearly || 0) / (p.price_monthly * 12)) * 100) : 0; },
    openPlanDrawer(p = null) {
        const f = p ? { ...p } : { name: '', description: '', price_monthly: 0, price_yearly: 0, max_users: 10, max_projects: 5, max_clients: 5, max_releases: 50, max_backlog_items: 1000, max_ai_calls: 500, max_portals: 1, sort_order: (this.adminPlans || []).length };
        const unl = {};
        this.PC_LIMITS.forEach(([k]) => { unl[k] = f[k] === null || f[k] === undefined || f[k] >= 999999; if (unl[k]) f[k] = p ? 10 : f[k]; });
        f.unlimited = unl;
        this.pcPlanDrawer = { open: true, id: p ? p.id : null, tried: false, busy: false, error: '', f, orig: p ? { ...p } : null, reason: '' };
    },
    get pcPlanNameErr() {
        const f = this.pcPlanDrawer.f || {};
        if (!(f.name || '').trim()) return 'Name the plan';
        if ((this.adminPlans || []).some(x => x.id !== this.pcPlanDrawer.id && x.name.toLowerCase() === f.name.trim().toLowerCase())) return 'Another plan has this name';
        return '';
    },
    get pcPlanPriceChanged() {
        const d = this.pcPlanDrawer;
        return !!d.orig && (Number(d.orig.price_monthly) !== Number(d.f.price_monthly) || Number(d.orig.price_yearly) !== Number(d.f.price_yearly));
    },
    async savePlanDrawer() {
        const d = this.pcPlanDrawer;
        d.tried = true;
        d.error = '';
        const needReason = this.pcPlanPriceChanged && (d.orig?.tenant_count || 0) > 0;
        if (this.pcPlanNameErr || (needReason && !d.reason.trim())) return;
        const f = d.f;
        const body = { name: f.name.trim(), description: f.description || '', price_monthly: Math.max(0, parseInt(f.price_monthly) || 0), price_yearly: Math.max(0, parseInt(f.price_yearly) || 0), sort_order: parseInt(f.sort_order) || 0 };
        this.PC_LIMITS.forEach(([k]) => { body[k] = f.unlimited[k] ? 999999 : Math.max(0, parseInt(f[k]) || 0); });
        if (needReason) body.reason = d.reason.trim();
        d.busy = true;
        try {
            if (d.id) await this.api('PUT', `/admin/plans/${d.id}`, body);
            else await this.api('POST', '/admin/plans', body);
            this.showToast(d.id ? `${body.name} saved` : `${body.name} created`, 'success');
            d.open = false;
            await this.loadAdminPlans();
        } catch (e) { d.error = e.message; }
        d.busy = false;
    },
    pcPlanSwitch(p, on) {
        if (on) return this.pcActivatePlan(p);
        this.pcPlanDeactivate = { plan: p, to: 'keep', busy: false };
    },
    async pcActivatePlan(p) {
        try {
            await this.api('PUT', `/admin/plans/${p.id}`, { is_active: true });
            this.showToast(`${p.name} is active · new tenants can be put on it`, 'success');
            await this.loadAdminPlans();
        } catch (e) { this.showToast(e.message, 'error'); }
    },
    async pcConfirmDeactivate() {
        const d = this.pcPlanDeactivate;
        if (!d.plan) return;
        d.busy = true;
        try {
            await this.api('POST', `/admin/plans/${d.plan.id}/deactivate`, { move_to: d.to === 'keep' ? null : parseInt(d.to) });
            this.showToast(`${d.plan.name} is inactive`, 'success');
            this.pcPlanDeactivate = { plan: null, to: 'keep', busy: false };
            await this.loadAdminPlans();
        } catch (e) { this.showToast(e.message, 'error'); d.busy = false; }
    },

    // ===== Users: platform admins =====
    openAddAdmin() { this.pcAdminModal = { open: true, tried: false, busy: false, error: '', f: { name: '', email: '', password: '', role: 'Support' } }; },
    get pcAdminErrs() {
        const f = this.pcAdminModal.f;
        return {
            name: !f.name.trim() ? 'Enter a name' : '',
            email: !/^\S+@\S+\.\S+$/.test(f.email.trim()) ? 'Enter a valid email' : (this.adminUsers || []).some(a => (a.email || '').toLowerCase() === f.email.trim().toLowerCase()) ? 'Already an admin' : '',
            password: f.password.length < 8 ? 'At least 8 characters' : '',
        };
    },
    pcRoleSummary(role) { return (this.pcRoles.find(r => r.id === role) || {}).summary || ''; },
    async saveAdmin() {
        const m = this.pcAdminModal;
        m.tried = true;
        m.error = '';
        if (Object.values(this.pcAdminErrs).some(Boolean)) return;
        m.busy = true;
        try {
            await this.api('POST', '/admin/platform-admins', { name: m.f.name.trim(), email: m.f.email.trim(), password: m.f.password, role: m.f.role });
            this.showToast(`${m.f.name.trim()} added as ${m.f.role}`, 'success');
            m.open = false;
            await this.loadAdminUsers();
        } catch (e) { m.error = e.message; }
        m.busy = false;
    },
    async pcSetAdminRole(u, role) {
        try {
            await this.api('PUT', `/admin/platform-admins/${u.id}/role`, { role });
            this.showToast(`${u.name} is now ${role}`, 'success');
        } catch (e) { this.showToast(e.message, 'error'); }
        await this.loadAdminUsers();
    },

    // ===== Settings =====
    async loadPlatformSettings() {
        try {
            this.pcSettings = await this.api('GET', '/admin/settings');
            this.pcSettingsDraft = JSON.parse(JSON.stringify(this.pcSettings));
            this.pcCurrency = this.pcSettings.currency || 'SAR';
        } catch (e) { this.showToast(e.message, 'error'); }
    },
    get pcSettingsDirty() {
        if (!this.pcSettings || !this.pcSettingsDraft) return false;
        const pick = s => JSON.stringify([s.default_plan_id, s.trial_days, s.currency, s.email_from_name, s.announcement, s.support_minutes]);
        return pick(this.pcSettings) !== pick(this.pcSettingsDraft);
    },
    async savePlatformSettings() {
        const d = this.pcSettingsDraft;
        try {
            await this.api('PUT', '/admin/settings', {
                default_plan_id: d.default_plan_id ? parseInt(d.default_plan_id) : null,
                trial_days: Math.max(1, Math.min(90, parseInt(d.trial_days) || 14)),
                currency: d.currency, email_from_name: d.email_from_name,
                announcement: d.announcement, support_minutes: parseInt(d.support_minutes) || 30,
            });
            this.showToast('Platform settings saved', 'success');
            await this.loadPlatformSettings();
        } catch (e) { this.showToast(e.message, 'error'); }
    },
    setSettingsTab(t) {
        this.pcSettingsTab = t;
        if (t === 'roles') this.loadCustomRoles();
        try { window.history.replaceState({ route: 'admin-settings' }, '', t === 'general' ? '/admin/settings' : '/admin/settings?tab=' + t); } catch { /* ignore */ }
    },
    PC_LEVELS: [['none', 'None'], ['view', 'View'], ['edit', 'Edit']],
    PC_BASE_LEVELS: {
        company_admin: { clients: 'edit', projects: 'edit', work: 'edit', approvals: 'edit', reports: 'edit', client_portal: 'edit', users: 'edit', settings: 'edit' },
        account_manager: { clients: 'edit', projects: 'edit', work: 'edit', approvals: 'edit', reports: 'edit', client_portal: 'edit', users: 'view', settings: 'none' },
        project_manager: { clients: 'view', projects: 'edit', work: 'edit', approvals: 'edit', reports: 'view', client_portal: 'edit', users: 'view', settings: 'none' },
        team_member: { clients: 'none', projects: 'view', work: 'edit', approvals: 'edit', reports: 'view', client_portal: 'none', users: 'none', settings: 'none' },
    },
    pcBaseLabel(id) { return ({ company_admin: 'Company Admin', account_manager: 'Account Manager', project_manager: 'Project Manager', team_member: 'Team Member' })[id] || id; },
    openRoleDrawer(r = null) {
        const areas = this.pcRoleAreas.map(a => a.id);
        const levels = {};
        areas.forEach(a => { levels[a] = r ? ((r.levels || {})[a] || (r.areas?.[a] === false ? 'view' : 'edit')) : (this.PC_BASE_LEVELS.project_manager[a] || 'edit'); });
        this.pcRoleDrawer = { open: true, tried: false, busy: false, error: '', f: {
            id: r ? r.id : null, name: r ? r.name : '', description: r ? (r.description || '') : '',
            base_role: r ? r.base_role : 'project_manager', is_active: r ? r.is_active : true, user_count: r ? r.user_count : 0, levels,
        } };
    },
    // Approval gates follow who holds each gate role — never a custom role.
    get pcRoleAreas() { return (this.customRoles?.areas || []).filter(a => a.id !== 'approvals'); },
    pcRoleBaseChanged() {
        const f = this.pcRoleDrawer.f;
        const base = this.PC_BASE_LEVELS[f.base_role] || {};
        Object.keys(f.levels).forEach(a => { f.levels[a] = base[a] || 'edit'; });
    },
    pcLevelAllowed(area, lvl) {
        // A custom role can never do more than its base role.
        const order = { none: 0, view: 1, edit: 2 };
        const base = (this.PC_BASE_LEVELS[this.pcRoleDrawer.f.base_role] || {})[area] || 'edit';
        return order[lvl] <= order[base];
    },
    async saveRoleDrawer() {
        const d = this.pcRoleDrawer;
        d.tried = true;
        d.error = '';
        if (!d.f.name.trim()) return;
        d.busy = true;
        const body = { name: d.f.name.trim(), description: d.f.description.trim() || null, base_role: d.f.base_role, areas: { ...d.f.levels, approvals: 'edit' }, is_active: d.f.is_active };
        try {
            if (d.f.id) await this.api('PUT', `/admin/custom-roles/${d.f.id}`, body);
            else await this.api('POST', '/admin/custom-roles', body);
            this.showToast(d.f.id ? `${body.name} saved` : `${body.name} added`, 'success');
            d.open = false;
            await this.loadCustomRoles();
        } catch (e) { d.error = e.message; }
        d.busy = false;
    },
    pcRoleSummaryLevels(r) {
        const lv = r.levels || {};
        const edits = this.pcRoleAreas.filter(a => lv[a.id] === 'edit').map(a => a.label);
        const views = this.pcRoleAreas.filter(a => lv[a.id] === 'view').map(a => a.label);
        return [edits.length ? 'Edit: ' + edits.join(', ') : '', views.length ? 'View: ' + views.join(', ') : ''].filter(Boolean).join(' · ') || 'No access';
    },

    // ===== Reporting =====
    async loadReporting() {
        try { this.pcReporting = await this.api('GET', '/admin/reporting'); }
        catch (e) { this.showToast(e.message, 'error'); }
    },
    async pcTogglePackaging(plan, rid, on) {
        const next = on ? [...new Set([...(plan.reports || []), rid])] : (plan.reports || []).filter(x => x !== rid);
        try {
            await this.api('PUT', '/admin/reporting/packaging', { plan_id: plan.id, reports: next });
            this.showToast(`${plan.name} updated · tenants on it see the change in their next reports`, 'success');
            await this.loadReporting();
        } catch (e) { this.showToast(e.message, 'error'); }
    },

    // ===== Audit log =====
    async loadAudit() {
        const qs = new URLSearchParams();
        if (this.pcAuditQ.trim()) qs.set('q', this.pcAuditQ.trim());
        if (this.pcAuditAction) qs.set('action', this.pcAuditAction);
        try { this.pcAudit = await this.api('GET', '/admin/audit' + (qs.toString() ? '?' + qs : '')); }
        catch (e) { this.showToast(e.message, 'error'); }
    },

    // ===== Announcement (every workspace) =====
    async loadAnnouncement() {
        try {
            const a = await this.api('GET', '/platform/announcement');
            this.platformAnnouncement = a && a.on ? a : null;
            let hidden = '';
            try { hidden = localStorage.getItem('pmo_announcement_hidden') || ''; } catch { /* ignore */ }
            this.announcementHidden = !!(this.platformAnnouncement && hidden === this.platformAnnouncement.text);
        } catch { this.platformAnnouncement = null; }
    },
    hideAnnouncement() {
        this.announcementHidden = true;
        try { localStorage.setItem('pmo_announcement_hidden', this.platformAnnouncement?.text || ''); } catch { /* ignore */ }
    },
};
