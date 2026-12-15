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

// ===== Client portal session (client side) =====
portalMode: false,          // true = portal view active (replaces the SPA shell)
portalSession: null,
    showPortalLogin: false,        // {id, name}
portalLoginForm: { email: '', passcode: '' },
portalLoginBusy: false,
portalLoginError: '',
portalData: null,           // {projects, releases, milestones, share}
portalTab: 'progress',
portalTabs: ['progress', 'signoffs', 'validate', 'reports', 'decisions', 'requests'],
portalTabData: { signoffs: null, validate: null, reports: null, decisions: null, requests: null },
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

async enablePortal() {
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
        this.portalStatusCache = { ...this.portalStatusCache, [this.portalSetupFor.id]: { portal_enabled: true } };
    } catch (e) {
        this.portalSetupError = e.message || 'Failed to enable portal';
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
            body: JSON.stringify(this.portalLoginForm),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Invalid email or passcode');
        this.portalSession = data.client;
        localStorage.setItem('pmo_portal_token', data.access_token);
        this.portalMode = true;
        this.portalLoginForm = { email: '', passcode: '' };
        await this.loadPortalOverview();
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
        reports: 'loadPortalReports', decisions: 'loadPortalDecisions',
        requests: 'loadPortalRequests',
    };
    if (loaders[t] && this.portalTabData[t] === null) this[loaders[t]]();
},

async _portalGet(path) {
    const token = localStorage.getItem('pmo_portal_token');
    const res = await fetch('/api/portal/' + path, { headers: { 'Authorization': 'Bearer ' + token } });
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

async loadPortalValidate() {
    try { this.portalTabData = { ...this.portalTabData, validate: await this._portalGet('validate') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, validate: { items: [] } }; }
},

async loadPortalReports() {
    try { this.portalTabData = { ...this.portalTabData, reports: await this._portalGet('reports') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, reports: { items: [] } }; }
},

async loadPortalDecisions() {
    try { this.portalTabData = { ...this.portalTabData, decisions: await this._portalGet('decisions') }; }
    catch (e) { this.portalTabData = { ...this.portalTabData, decisions: { items: [] } }; }
},

async loadPortalRequests() {
    try { this.portalTabData = { ...this.portalTabData, requests: await this._portalGet('requests') }; }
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
        await this._portalPost('requests', this.portalRequestForm);
        this.portalRequestForm = { project_id: '', title: '', details: '' };
        await this.loadPortalRequests();
    } catch (e) {
        this.portalError = e.message;
    } finally {
        this.portalActionBusy = false;
    }
},

async loadPortalOverview() {
    this.portalLoading = true;
    this.portalError = '';
    try {
        const token = localStorage.getItem('pmo_portal_token');
        const res = await fetch('/api/portal/overview', {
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
    this.portalMode = false;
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
