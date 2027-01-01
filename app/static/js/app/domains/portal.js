// PMO System — domains/portal.js
// Client portal (P4): PM-side management (enable/disable, passcode shown once)
// + the client-facing portal session (separate scoped token, read-only).

export const portal = {
// ===== Portal management (PM side) =====
portalSetupFor: null,       // client being set up
portalSetupBusy: false,
portalSetupError: '',
portalPasscodeShown: null,  // {clientName, email, passcode} — shown ONCE
portalStatusCache: {},      // client_id -> {portal_enabled, share, invite_sent_at, last_signed_in_at}
portalShareItems: [
    { key: 'progress', label: 'Project and release progress', hint: 'Phases, target dates, items delivered' },
    { key: 'signoff', label: 'UAT sign-off', hint: 'Approve a release or send it back with a comment' },
    { key: 'validation', label: 'Requirement validation', hint: 'Confirm requirements and acceptance criteria' },
    { key: 'reports', label: 'Reports', hint: 'Status reports addressed to the client' },
    { key: 'decisions', label: 'Decisions', hint: 'Current decisions, read-only' },
    { key: 'requests', label: 'Requests', hint: 'Raise requests that land in the backlog' },
],
// Details form (handoff 11) — declared so the template's expressions never
// read a missing key (an undefined property in a merged-fragment store makes
// x-text effects throw and render empty)
clientDetailsForm: { name: '', contact_name: '', contact_email: '', description: '', account_manager_id: '' },
clientDetailsDirty: false,
clientDetailsSaving: false,

// Client users (team side, client detail)
clientPortalUsers: [],
clientPortalUsersFor: null,
clientUserForm: { open: false, name: '', email: '', password: '' },

async loadClientPortalUsers(clientId, force = false) {
    if (!clientId || (!force && this.clientPortalUsersFor === clientId)) return;
    this.clientPortalUsersFor = clientId;
    try {
        const [users, st] = await Promise.all([
            this.api('GET', `/clients/${clientId}/users`),
            this.api('GET', `/clients/${clientId}/portal`),
        ]);
        this.clientPortalUsers = users || [];
        this.portalStatusCache = { ...this.portalStatusCache, [clientId]: st };
    } catch (e) { this.clientPortalUsers = []; }
},

async addClientPortalUser() {
    const f = this.clientUserForm, c = this.selectedClient;
    if (!f.name.trim() || !f.email.trim()) return this.showToast('Enter a name and an email.', 'error');
    if ((f.password || '').length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('POST', `/clients/${c.id}/users`, { name: f.name.trim(), email: f.email.trim(), password: f.password });
        this.clientUserForm = { open: false, name: '', email: '', password: '' };
        await this.loadClientPortalUsers(c.id, true);
        this.showToast(`${f.name.trim()} can now sign in to the client portal`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async toggleClientPortalUser(cu) {
    try {
        await this.api('PUT', `/clients/${this.selectedClient.id}/users/${cu.id}`, { is_active: !cu.is_active });
        await this.loadClientPortalUsers(this.selectedClient.id, true);
    } catch (e) { this.showToast(e.message, 'error'); }
},

async setClientPortalUserPassword(cu) {
    const pwd = prompt(`New portal password for ${cu.name} (at least 8 characters):`);
    if (pwd === null) return;
    if (pwd.length < 8) return this.showToast('The password needs at least 8 characters.', 'error');
    try {
        await this.api('PUT', `/clients/${this.selectedClient.id}/users/${cu.id}/password`, { password: pwd });
        this.showToast(`Password changed for ${cu.name}`, 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

async removeClientPortalUser(cu) {
    if (!confirm(`Remove ${cu.name}'s portal access?`)) return;
    try {
        await this.api('DELETE', `/clients/${this.selectedClient.id}/users/${cu.id}`);
        await this.loadClientPortalUsers(this.selectedClient.id, true);
    } catch (e) { this.showToast(e.message, 'error'); }
},

// Project › Client tab (team side)
clientActivity: null,
demoProposeAt: {},

async loadClientActivity() {
    const pid = this.selectedProject?.id;
    if (!pid) return;
    try { this.clientActivity = await this.api('GET', `/projects/${pid}/client-activity`); }
    catch (e) { this.clientActivity = { requests: [], demos: [], decisions: [], can_manage: false }; }
},

async answerDemo(d, action, at) {
    if ((action === 'schedule' || action === 'propose') && !at) return this.showToast('Choose a time first.', 'error');
    try {
        await this.api('PUT', `/demos/${d.id}`, { action, at: at || null });
        await this.loadClientActivity();
        this.showToast({ schedule: 'Demo confirmed', propose: 'New time sent to the client', complete: 'Demo marked done', cancel: 'Demo cancelled' }[action], 'success');
    } catch (e) { this.showToast(e.message, 'error'); }
},

// ===== Client portal session (client side) =====
portalMode: false,          // true = portal view active (replaces the SPA shell)
portalMenuOpen: false,
portalSession: null,
    showPortalLogin: false,        // {id, name}
portalLoginForm: { email: '', password: '' },
portalMe: null,             // {client, user, counts, projects} — null on legacy passcode sessions
portalReadOnly: false,
portalSection: 'home',      // home | approvals | requests | demos
portalProjectId: null,
portalApprovals: [],
portalRequests: [],
portalRequest: null,        // open request (details + conversation)
portalMessage: '',
portalDemos: [],
portalDecisionNote: {},
portalRequestForm: { project_id: null, title: '', description: '' },
portalDemoForm: { project_id: null, scope: '', times: ['', '', ''] },
portalLoginBusy: false,
portalLoginError: '',
portalData: null,           // {projects, releases, milestones, share}
portalTab: 'progress',
portalTabs: ['progress', 'signoffs', 'validate', 'reports', 'history', 'requests'],
portalTabData: { signoffs: null, validate: null, reports: null, history: null, requests: null },
portalSignoffForm: { release_id: '', action: 'approve', comment: '' },
portalRequestForm: { project_id: '', title: '', details: '' },
portalActionBusy: false,
portalLoading: false,
portalError: '',

portalStatus(clientId) {
    return (this.portalStatusCache || {})[clientId] || null;
},

async togglePortalSetup(c) {
    if (this.portalSetupFor && this.portalSetupFor.id === c.id) {
        this.portalSetupFor = null;
        return;
    }
    this.portalSetupFor = { ...c };
    this.portalSetupError = '';
    this.portalPasscodeShown = null;
    // Fetch current portal status
    try {
        const st = await this.api('GET', `/clients/${c.id}/portal`);
        this.portalStatusCache = { ...this.portalStatusCache, [c.id]: st };
    } catch (e) { /* status unknown — buttons still work */ }
},

async enablePortal(c = null) {
    // From a client's page the switch passes the client; from the list, the
    // settings panel already chose it (portalSetupFor).
    if (c) this.portalSetupFor = { ...c };
    if (!this.portalSetupFor || this.portalSetupBusy) return;
    this.portalSetupBusy = true;
    this.portalSetupError = '';
    try {
        const data = await this.api('POST', `/clients/${this.portalSetupFor.id}/portal`, {});
        this.portalPasscodeShown = {
            clientName: this.portalSetupFor.name,
            email: this.portalSetupFor.contact_email,
            passcode: data.passcode,
        };
        this.portalStatusCache = { ...this.portalStatusCache, [this.portalSetupFor.id]: { ...this.portalStatus(this.portalSetupFor.id), portal_enabled: true, share: data.share, invite_sent_at: data.invite_sent ? new Date().toISOString() : null } };
        this.toast = { show: true, type: data.invite_sent ? 'success' : 'error',
            message: data.invite_sent ? 'Portal on · invite emailed to ' + (this.portalSetupFor.contact_email || 'the client') : "Portal on, but the invite email couldn't be sent. Share the passcode yourself or use Resend invite." };
        setTimeout(() => { this.toast.show = false; }, 4000);
    } catch (e) {
        this.portalSetupError = e.message || 'Failed to enable portal';
        this.toast = { show: true, message: this.portalSetupError, type: 'error' };
        setTimeout(() => { this.toast.show = false; }, 4000);
    } finally {
        this.portalSetupBusy = false;
    }
},

async disablePortal(c) {
    if (this.portalSetupBusy) return;
    this.portalSetupBusy = true;
    this.portalSetupError = '';
    try {
        await this.api('DELETE', `/clients/${c.id}/portal`);
        this.portalStatusCache = { ...this.portalStatusCache, [c.id]: { portal_enabled: false } };
        this.portalSetupFor = null;
        this.toast = { show: true, message: `Portal disabled for ${c.name}`, type: 'success' };
        setTimeout(() => { this.toast.show = false; }, 3000);
    } catch (e) {
        this.portalSetupError = e.message || 'Failed to disable portal';
    } finally {
        this.portalSetupBusy = false;
    }
},

portalDate(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
},

async savePortalShare(c, key, checked) {
    const st = this.portalStatus(c.id) || {};
    const share = { ...(st.share || {}), [key]: checked };
    this.portalStatusCache = { ...this.portalStatusCache, [c.id]: { ...st, share } };
    try {
        const res = await this.api('PUT', `/clients/${c.id}/portal/share`, { share });
        this.portalStatusCache = { ...this.portalStatusCache, [c.id]: { ...this.portalStatus(c.id), share: res.share } };
    } catch (e) {
        this.portalStatusCache = { ...this.portalStatusCache, [c.id]: st };
        this.toast = { show: true, message: e.message || 'Failed to save the share settings', type: 'error' };
        setTimeout(() => { this.toast.show = false; }, 3000);
    }
},

async resendPortalInvite(c) {
    try {
        const res = await this.api('POST', `/clients/${c.id}/portal/resend-invite`, {});
        this.portalStatusCache = { ...this.portalStatusCache, [c.id]: { ...this.portalStatus(c.id), invite_sent_at: res.invite_sent_at } };
        this.toast = { show: true, message: 'Invite sent to ' + (c.contact_email || 'the client'), type: 'success' };
        setTimeout(() => { this.toast.show = false; }, 3000);
    } catch (e) {
        this.toast = { show: true, message: e.message || 'Failed to send the invite', type: 'error' };
        setTimeout(() => { this.toast.show = false; }, 3000);
    }
},

copyPortalPasscode() {
    if (!this.portalPasscodeShown) return;
    navigator.clipboard?.writeText(this.portalPasscodeShown.passcode).catch(() => {});
},

// ===== Portal session (client side) =====
async portalLogin() {
    this.portalLoginBusy = true;
    this.portalLoginError = '';
    try {
        const res = await fetch('/api/portal/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // One box: a client account's password, or the legacy shared passcode.
            body: JSON.stringify({ email: this.portalLoginForm.email, password: this.portalLoginForm.password, passcode: this.portalLoginForm.password }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Invalid email or password');
        this.portalSession = data.client;
        localStorage.setItem('pmo_portal_token', data.access_token);
        this.portalMode = true;
        this.portalLoginForm = { email: '', password: '' };
        await this.loadPortal();
    } catch (e) {
        this.portalLoginError = e.message;
    } finally {
        this.portalLoginBusy = false;
    }
},

setPortalTab(t) {
    this.portalTab = t;
    const loaders = {
        signoffs: 'loadPortalSignoffs', validate: 'loadPortalValidate',
        reports: 'loadPortalReports', history: 'loadPortalHistory',
        requests: 'loadPortalRequests',
    };
    // Always refetch: the team can share a report or move a release to UAT
    // while the client has the portal open. Cached rows stay visible meanwhile.
    if (loaders[t]) this[loaders[t]]();
    if (t === 'signoffs' || t === 'progress') this.loadPortalOverview && this.loadPortalOverview(true);
},

async _portalGet(path) {
    const token = localStorage.getItem('pmo_portal_token');
    const res = await fetch('/api/portal/' + path, { cache: 'no-store', headers: { 'Authorization': 'Bearer ' + token } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Failed to load');
    return data;
},

async _portalPost(path, body) {
    const token = localStorage.getItem('pmo_portal_token');
    const res = await fetch('/api/portal/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Failed');
    return data;
},

async loadPortalSignoffs() {
    try { this.portalTabData = { ...this.portalTabData, signoffs: await this._portalGet('signoff') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, signoffs: { items: [] } }; }
},

PORTAL_ICONS: {
    progress: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
    signoffs: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    validate: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    reports: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
    demos: '<path d="M2 3h20M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3M7 21l5-5 5 5"/>',
    requests: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v6M9 10h6"/>',
    history: '<path d="m14 13-7.5 7.5a2.12 2.12 0 0 1-3-3L11 10"/><path d="m16 16 6-6M8 8l6-6M9 7l8 8M21 11l-8-8"/>',
},
portalIcon(id, size = 16) {
    return `<svg width="${size}" height="${size}" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${this.PORTAL_ICONS[id] || ''}</svg>`;
},
portalProject: null,        // project page open in the portal (id)
portalValidateOpen: null,   // expanded requirement in To validate
portalValidateBusy: null,

portalTabLabel(t) {
    return ({ progress: 'Home', signoffs: 'Release approval', validate: 'To validate', reports: 'Reports', demos: 'Demos', requests: 'Requests', history: 'Your history' })[t] || '';
},
get portalNav() {
    const share = this.portalData?.share || {};
    const c = this.portalData?.counts || {};
    return [
        ['progress', 'Home', share.progress !== false, 0],
        ['signoffs', 'Release approval', share.signoff !== false, c.waiting_signoff || 0],
        ['validate', 'To validate', share.validation !== false, c.to_validate || 0],
        ['reports', 'Reports', share.reports !== false, 0],
        ['demos', 'Demos', true, (this.portalDemos || []).filter(d => d.status === 'Proposed').length],
        ['requests', 'Requests', share.requests !== false, 0],
        ['history', 'Your history', true, 0],
    ].filter(x => x[2]);
},
portalGoTab(t) { this.portalProject = null; this.setPortalTab(t); this.portalMenuOpen = false; },
portalOpenProjectPage(id) {
    this.portalProject = id;
    this.portalMenuOpen = false;
    if (this.portalTabData.reports === null) this.loadPortalReports();
    if (this.portalTabData.requests === null) this.loadPortalRequests();
},
get portalProjectOpen() { return this.portalProject ? (this.portalData?.projects || []).find(p => p.id === this.portalProject) || null : null; },
portalProjectReleases(pid) {
    return (this.portalData?.releases || []).filter(r => r.project_id === pid && !['Post-Release', 'Retrospective'].includes(r.status))
        .sort((a, b) => String(a.target_date || '9999').localeCompare(String(b.target_date || '9999')));
},
portalProjectMilestones(pid) { return (this.portalData?.milestones || []).filter(m => m.project_id === pid); },
portalFirstName() { return ((this.portalMe?.user?.name || this.portalSession?.name || 'there').split(' ')[0]); },
portalViewerName() { return this.portalMe?.user?.name || this.portalSession?.name || 'Client'; },
portalInitials() { return this.portalViewerName().split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase(); },
portalDate(iso) {
    if (!iso) return '—';
    const d = new Date(String(iso).length <= 10 ? iso + 'T00:00:00' : iso);
    return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
},
portalPhaseTone(status) {
    if (['Released', 'Release', 'Post-Release', 'Retrospective'].includes(status)) return 'bg-tone-green-bg text-tone-green';
    if (status === 'UAT') return 'bg-tone-orange-bg text-tone-orange';
    if (['Testing', 'Ready for UAT', 'Pre-Release'].includes(status)) return 'bg-tone-blue-bg text-tone-blue';
    return 'bg-tone-gray-bg text-muted';
},
get portalReportGroups() {
    const list = (this.portalReports || []).length ? this.portalReports.map(r => ({ id: r.id, project_id: r.project_id, project_name: r.project_name, title: r.title, sent_at: r.sent_at, markdown: r.markdown }))
        : ((this.portalTabData.reports?.items || []).map(r => ({ id: r.id, project_id: null, project_name: r.project_name, title: 'Client status update', sent_at: r.generated_at, markdown: null })));
    const groups = {};
    list.forEach(r => { const k = r.project_name || 'Across your projects'; (groups[k] = groups[k] || { name: k, project_id: r.project_id, items: [] }).items.push(r); });
    return Object.values(groups);
},
portalReportsFor(pid) { return this.portalReportGroups.filter(g => g.project_id === pid).flatMap(g => g.items); },
get portalRequestsList() { return this.portalTabData.requests?.items || []; },
portalRequestStep(phase) {
    if (['Pre-Release', 'Release', 'Post-Release', 'Retrospective', 'Done'].includes(phase)) return 4;
    if (['Ready for UAT', 'UAT'].includes(phase)) return 3;
    if (['Development', 'Testing'].includes(phase)) return 2;
    if (['Requirements', 'Design'].includes(phase)) return 1;
    return 0;
},

async portalValidatePart(it, part) {
    const key = part === 'criteria' ? 'criteria_validated' : 'requirement_validated';
    const next = !it[key];
    this.portalValidateBusy = it.id + part;
    it[key] = next;  // show it straight away
    try {
        await this._portalPost('validate', { item_id: it.id, part, validated: next });
        this.showToast && this.showToast(next ? (part === 'criteria' ? 'Acceptance criteria validated' : 'Requirement validated') : 'Validation undone', 'success');
        await Promise.all([this.loadPortalValidate(), this.loadPortalOverview(true)]);
    } catch (e) {
        it[key] = !next;
        this.portalError = e.message;
    }
    this.portalValidateBusy = null;
},

async loadPortalValidate() {
    try { this.portalTabData = { ...this.portalTabData, validate: await this._portalGet('validate') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, validate: { items: [] } }; }
},

async loadPortalReports() {
    try { this.portalTabData = { ...this.portalTabData, reports: await this._portalGet('report-summary') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, reports: { items: [] } }; }
    if (!this.portalReadOnly) {
        try { this.portalReports = await this.portalFetch('GET', '/reports'); } catch (e) { /* summary above still shows */ }
    }
},

async loadPortalHistory() {
    try { this.portalTabData = { ...this.portalTabData, history: await this._portalGet('history') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, history: { items: [], requests_count: 0 } }; }
},

async loadPortalRequests() {
    try { this.portalTabData = { ...this.portalTabData, requests: await this._portalGet('request-summary') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, requests: { items: [] } }; }
},

async portalSignoff(action) {
    if (this.portalActionBusy) return;
    this.portalActionBusy = true;
    try {
        await this._portalPost('signoff', {
            release_id: this.portalSignoffForm.release_id,
            action,
            comment: action === 'approve' ? '' : this.portalSignoffForm.comment,
        });
        this.portalSignoffForm = { release_id: '', action: 'approve', comment: '' };
        this.portalError = '';
        this.showToast && this.showToast(action === 'approve' ? 'Approved. The team does the final sign-off next.' : 'Sent back to the team with your note.', 'success');
        await this.loadPortalSignoffs();
        await this.loadPortalOverview();
    } catch (e) {
        this.portalError = e.message;
    } finally {
        this.portalActionBusy = false;
    }
},

async portalValidateToggle(item) {
    try {
        await this._portalPost('validate', { item_id: item.id, validated: !item.requirement_validated });
        await this.loadPortalValidate();
    } catch (e) {
        this.portalError = e.message;
    }
},

async portalSendRequest() {
    if (this.portalActionBusy) return;
    this.portalActionBusy = true;
    try {
        await this._portalPost('request-summary', this.portalRequestForm);
        this.portalRequestForm = { project_id: '', title: '', details: '' };
        this.showToast && this.showToast('Request sent to the team.', 'success');
        await this.loadPortalRequests();
    } catch (e) {
        this.portalError = e.message;
    } finally {
        this.portalActionBusy = false;
    }
},

async loadPortalOverview(quiet = false) {
    // quiet: background refresh on tab switch, keep the current view on screen
    if (!quiet) this.portalLoading = true;
    this.portalError = '';
    try {
        const token = localStorage.getItem('pmo_portal_token');
        const res = await fetch('/api/portal/overview', {
            cache: 'no-store',
            headers: { 'Authorization': `Bearer ${token}` },
        });
        if (res.status === 401) { this.portalLogout(); return; }
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to load portal data');
        this.portalData = data;
        if (data.client) this.portalSession = data.client;
    } catch (e) {
        this.portalError = e.message || 'Failed to load portal data';
    } finally {
        this.portalLoading = false;
    }
},

portalLogout() {
    localStorage.removeItem('pmo_portal_token');
    this.portalSession = null;
    this.portalData = null;
    this.portalMe = null;
    this.portalMode = false;
    this.portalSection = 'home';
    this.portalProjectId = null;
    this.portalRequest = null;
},

// ===== Portal (client side): sections =====
async portalFetch(method, url, body) {
    const token = localStorage.getItem('pmo_portal_token');
    const opts = { method, cache: 'no-store', headers: { 'Authorization': `Bearer ${token}` } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch('/api/portal' + url, opts);
    if (res.status === 401) { this.portalLogout(); throw new Error('Your session ended. Sign in again.'); }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
        const d = data && data.detail;
        throw new Error(Array.isArray(d) ? (d[0]?.msg || 'Something went wrong') : (d || 'Something went wrong'));
    }
    return data;
},

async loadPortal() {
    await this.loadPortalOverview();
    try {
        this.portalMe = await this.portalFetch('GET', '/me');
        this.portalReadOnly = false;
        const first = (this.portalMe.projects[0] || {}).id || null;
        this.portalRequestForm.project_id = this.portalRequestForm.project_id || first;
        this.portalDemoForm.project_id = this.portalDemoForm.project_id || first;
        const [a, q, d, r] = await Promise.all([
            this.portalFetch('GET', '/approvals'),
            this.portalFetch('GET', '/requests'),
            this.portalFetch('GET', '/demos'),
            this.portalFetch('GET', '/reports').catch(() => []),
        ]);
        this.portalApprovals = a; this.portalRequests = q; this.portalDemos = d; this.portalReports = r;
        if (this.portalSection === 'home' && this.portalMe.counts.approvals) this.portalSection = 'approvals';
    } catch (e) {
        // Legacy shared-passcode session: progress only, read-only.
        this.portalMe = null;
        this.portalReadOnly = true;
        if (this.portalData) this.portalMe = { projects: (this.portalData.projects || []).map(p => ({ id: p.id, name: p.name })), counts: {} };
        try { this.portalRequests = await this.portalFetch('GET', '/requests'); this.portalDemos = await this.portalFetch('GET', '/demos'); } catch (_) {}
    }
},

portalReports: [],
portalReportOpen: null,

portalSections() {
    const c = this.portalMe?.counts || {};
    const all = [
        { id: 'home', label: 'Home' },
        { id: 'approvals', label: 'Release approval', count: c.approvals || 0, needsAccount: true },
        { id: 'requests', label: 'Requests' },
        { id: 'demos', label: 'Demos', count: c.demos || 0 },
        { id: 'reports', label: 'Reports', needsAccount: true },
    ];
    return all.filter(s => !(s.needsAccount && this.portalReadOnly));
},

portalGo(section) {
    this.portalSection = section;
    this.portalProjectId = null;
    document.querySelector('[x-show*=portalMode] .overflow-y-auto')?.scrollTo?.(0, 0);
},

portalOpenProject(id) {
    this.portalProjectId = id;
},

async portalDecide(r, decision) {
    const comment = (this.portalDecisionNote[r.id] || '').trim();
    if (decision === 'Changes requested' && !comment) { this.portalError = 'Tell the team what needs to change.'; return; }
    this.portalError = '';
    try {
        const updated = await this.portalFetch('POST', `/releases/${r.id}/decision`, { decision, comment });
        this.portalApprovals = this.portalApprovals.map(x => x.id === r.id ? updated : x);
        this.portalDecisionNote = { ...this.portalDecisionNote, [r.id]: '' };
        this.portalMe = await this.portalFetch('GET', '/me');
        this.showToast && this.showToast(decision === 'Approved' ? `You approved v${r.version}` : 'Your change request was sent', 'success');
    } catch (e) { this.portalError = e.message; }
},

async portalCreateRequest() {
    const f = this.portalRequestForm;
    if (!f.title.trim()) return;
    try {
        const created = await this.portalFetch('POST', '/requests', { project_id: f.project_id, title: f.title.trim(), description: f.description.trim() });
        this.portalRequests = [created, ...this.portalRequests];
        this.portalRequestForm = { ...f, title: '', description: '' };
        this.showToast && this.showToast('Request sent to the project team', 'success');
    } catch (e) { this.portalError = e.message; }
},

async portalOpenRequest(id) {
    try { this.portalRequest = await this.portalFetch('GET', `/requests/${id}`); this.portalMessage = ''; }
    catch (e) { this.portalError = e.message; }
},

async portalSendMessage() {
    const body = this.portalMessage.trim();
    if (!body || !this.portalRequest) return;
    try {
        this.portalRequest = await this.portalFetch('POST', `/requests/${this.portalRequest.id}/messages`, { body });
        this.portalMessage = '';
        this.portalRequests = this.portalRequests.map(q => q.id === this.portalRequest.id ? { ...q, message_count: this.portalRequest.messages.length } : q);
    } catch (e) { this.portalError = e.message; }
},

async portalRequestDemo() {
    const f = this.portalDemoForm;
    const times = f.times.filter(Boolean);
    if (!f.scope.trim()) { this.portalError = 'Describe what you would like to see.'; return; }
    if (!times.length) { this.portalError = 'Suggest at least one time.'; return; }
    this.portalError = '';
    try {
        const d = await this.portalFetch('POST', '/demos', { project_id: f.project_id, scope: f.scope.trim(), preferred_times: times });
        this.portalDemos = [d, ...this.portalDemos];
        this.portalDemoForm = { ...f, scope: '', times: ['', '', ''] };
        this.showToast && this.showToast('Demo request sent', 'success');
    } catch (e) { this.portalError = e.message; }
},

async portalDemoAction(d, action) {
    try {
        const updated = await this.portalFetch('POST', `/demos/${d.id}/${action}`);
        this.portalDemos = this.portalDemos.map(x => x.id === d.id ? updated : x);
        this.portalMe = await this.portalFetch('GET', '/me');
    } catch (e) { this.portalError = e.message; }
},

portalDemoTone(status) {
    return { Requested: 'bg-tone-blue-bg text-tone-blue', Proposed: 'bg-tone-yellow-bg text-tone-yellow', Scheduled: 'bg-tone-green-bg text-tone-green',
             Completed: 'bg-tone-gray-bg text-muted', Cancelled: 'bg-tone-gray-bg text-faint' }[status] || 'bg-tone-gray-bg text-muted';
},

portalFmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
},

portalStatusColor(status) {
    if (status === 'Active') return 'bg-tone-green-bg text-tone-green';
    if (status === 'On Hold') return 'bg-tone-yellow-bg text-tone-yellow';
    if (status === 'Released') return 'bg-tone-green-bg text-tone-green';
    return 'bg-callout text-muted';
},

portalPhasePct(release) {
    // V-cycle progress: map release status to % of the 7-phase cycle
    const order = ['Planning', 'In Progress', 'Testing', 'UAT', 'Pre-Release', 'Released', 'Post-Release'];
    const idx = order.indexOf(release.status);
    if (idx < 0) return 0;
    return Math.round(((idx + 1) / order.length) * 100);
},
};
