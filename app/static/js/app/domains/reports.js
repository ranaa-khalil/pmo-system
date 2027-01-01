// PMO System — reports domain (screen 08: the global Reports page).
//
// Drafts a stakeholder update for ANY project per audience from live data and
// lists the locked records across every project, newest first, from the
// immutable chain. The ONE draft door is POST /projects/{id}/reports/draft
// and the ONE send door is POST /projects/{id}/reports/send — this module
// adds the cross-project list (GET /reports) and the page state around them.
// Audiences map to the brief service's profiles: Client→client,
// Leadership→exec_weekly, Team→team_daily.
export const reports = {
    // State (screen 08)
    reportsList: [],
    reportsLoading: false,
    reportsLoaded: false,
    reportsProjectId: null,
    reportsAudience: 'client',
    reportsBusy: false,
    reportsSending: false,
    reportsDraft: '',
    reportsEditing: false,
    reportsDraftId: null,
    reportsDegraded: false,
    reportsSelected: null, // the selected locked record
    reportsView: 'catalog',
    reportsSelectedTemplate: null,

    // Audience radiogroup (screen 08): Client / Leadership / Team
    REPORT_AUDIENCES: [
        { key: 'status', label: 'Project status snapshot', profile: 'status' },
        { key: 'exec_weekly', label: 'Executive weekly verdict', profile: 'exec_weekly' },
        { key: 'pm_weekly', label: 'PM operational weekly', profile: 'pm_weekly' },
        { key: 'approver_gate', label: 'Approver gate digest', profile: 'approver_gate' },
        { key: 'client', label: 'Client', profile: 'client' },
        { key: 'team_daily', label: 'Team', profile: 'team_daily' },
    ],

    selectReportTemplate(report) {
        this.reportsSelectedTemplate = report;
        this.reportsAudience = report.id;
        if (!this.reportsProjectId && this.projects.length) this.reportsProjectId = this.projects[0].id;
        this.reportsSelected = null;
        this.reportsDraft = '';
        this.reportsView = 'draft';
    },

    // Report access (Company Admin, Reports page): which roles get each report.
    reportCatalog: null,     // {reports: [{id,label,description}], can_configure}
    reportSettings: null,    // {roles, reports} for the access grid

    get reportAudiencesAllowed() {
        // Only the audiences this person's role gets (server-checked again on draft and send).
        if (!this.reportCatalog) return this.REPORT_AUDIENCES;
        const ids = new Set((this.reportCatalog.reports || []).map(r => r.id));
        return this.REPORT_AUDIENCES.filter(a => ids.has(a.profile));
    },

    async loadReportAccess() {
        try {
            this.reportCatalog = await this.api('GET', '/reports/catalog');
            const allowed = this.reportAudiencesAllowed;
            if (allowed.length && !allowed.some(a => a.key === this.reportsAudience)) this.reportsAudience = allowed[0].key;
            this.reportSettings = this.reportCatalog.can_configure ? await this.api('GET', '/reports/settings') : null;
        } catch (e) { this.reportCatalog = null; this.reportSettings = null; }
    },

    async saveReportSettings() {
        const body = { reports: {} };
        (this.reportSettings?.reports || []).forEach(r => { body.reports[r.id] = { enabled: !!r.enabled, roles: r.roles }; });
        try {
            this.reportSettings = await this.api('PUT', '/reports/settings', body);
            this.reportCatalog = await this.api('GET', '/reports/catalog');
            this.showToast('Report access saved', 'success');
        } catch (e) { this.showToast(e.message, 'error'); }
    },

    async loadReports() {
        if (this.reportsLoaded || this.reportsLoading) return;
        this.reportsLoading = true;
        try {
            this.reportsList = await this.api('GET', '/reports');
            this.reportsLoaded = true;
            if (this.reportsList.length) this.viewReportsEntry(this.reportsList[0]);
            else if (!this.reportsProjectId && this.projects.length) {
                this.reportsProjectId = this.projects[0].id;
            }
        } catch (e) { this.showToast(e?.message || 'Reports failed to load.', 'error'); }
        this.reportsLoading = false;
    },

    viewReportsEntry(r) {
        this.reportsSelected = r;
        this.reportsDraft = '';
        this.reportsDraftId = null;
        this.reportsDegraded = false;
    },

    // "Draft it" (screen 08): the ONE draft door, per audience.
    async draftReportsUpdate() {
        if (this.reportsBusy || !this.reportsProjectId) return;
        this.reportsBusy = true;
        const profile = (this.REPORT_AUDIENCES.find(a => a.key === this.reportsAudience) || {}).profile || 'exec_weekly';
        try {
            const data = await this.api('POST', `/projects/${this.reportsProjectId}/reports/draft`, { audience: profile });
            this.reportsDraft = data.markdown || '';
            this.reportsEditing = false;
            this.reportsDraftId = data.report_id || null;
            this.reportsDegraded = !!data.degraded;
            this.reportsSelected = null;
        } catch (e) { this.showToast(e?.message || 'Draft generation failed.', 'error'); }
        this.reportsBusy = false;
    },

    // Edit until you send; then they're locked as a record (screen 08).
    async sendReportsDraft() {
        if (!this.reportsDraft.trim() || this.reportsSending || !this.reportsProjectId) return;
        this.reportsSending = true;
        const profile = (this.REPORT_AUDIENCES.find(a => a.key === this.reportsAudience) || {}).profile || null;
        try {
            const result = await this.api('POST', `/projects/${this.reportsProjectId}/reports/send`, {
                audience: profile,
                markdown: this.reportsDraft,
                report_id: this.reportsDraftId,
            });
            this.showToast('Report sent. It is saved under the project\'s sent reports.', 'success');
            this.reportsDraft = '';
            this.reportsDraftId = null;
            this.reportsDegraded = false;
            this.reportsList = await this.api('GET', '/reports');
            if (this.reportsList.length) this.viewReportsEntry(this.reportsList[0]);
        } catch (e) { this.showToast(e?.message || 'Send failed.', 'error'); }
        this.reportsSending = false;
    },

    // Safe preview: escape first, then markdown (no raw HTML from the draft).
    reportHtml(md) {
        const esc = String(md || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        try {
            if (typeof marked !== 'undefined') return marked.parse(esc, { breaks: true, gfm: true });
        } catch { /* fall through */ }
        return esc.replace(/\n/g, '<br>');
    },

    // "Print or save as PDF": the report alone on a clean page.
    printReport() {
        const md = this.reportsSelected ? this.reportsBody : this.reportsDraft;
        const w = window.open('', '_blank');
        if (!w) { this.showToast('Allow pop-ups to print the report.', 'error'); return; }
        const title = this.reportsSelected ? this.reportsTitle(this.reportsSelected) : 'Report draft';
        w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + title.replace(/</g, '&lt;') + '</title>'
            + '<style>body{font:14px/1.6 -apple-system,Segoe UI,Inter,sans-serif;color:#1f1f1f;max-width:720px;margin:40px auto;padding:0 24px}h1{font-size:22px}h2{font-size:17px;margin-top:24px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px}</style>'
            + '</head><body>' + this.reportHtml(md) + '</body></html>');
        w.document.close();
        w.focus();
        setTimeout(() => w.print(), 300);
    },

    async copyReportsDraft() {
        const text = this.reportsSelected ? this.reportsBody : this.reportsDraft;
        try {
            await navigator.clipboard.writeText(text || '');
            this.showToast('Copied to clipboard.', 'success');
        } catch { this.showToast('Copy failed.', 'error'); }
    },

    // "PNU Cloud — weekly update, 30 Nov 2026" (screen 08 list rows).
    reportsTitle(r) {
        const d = r.created_at ? new Date(r.created_at) : null;
        const date = d && !isNaN(d)
            ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
            : '';
        return `${r.project_name || '—'} — weekly update, ${date}`;
    },

    get reportsAudienceLabel() {
        const r = this.reportsSelected;
        if (!r) return '';
        return (this.REPORT_AUDIENCES.find(a => a.profile === r.audience) || {}).label || 'Leadership';
    },

    reportsAudienceLabelKey(r) {
        if (!r) return '';
        return (this.REPORT_AUDIENCES.find(a => a.profile === r.audience) || {}).label || 'Leadership';
    },

    reportsShortDate(r) {
        const d = r && r.created_at ? new Date(r.created_at) : null;
        return d && !isNaN(d) ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }) : '';
    },

    reportsLongDate(r) {
        const d = r && r.created_at ? new Date(r.created_at) : null;
        return d && !isNaN(d) ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    },

    get reportsBody() {
        return (this.reportsSelected && (this.reportsSelected.report || '')) || '';
    },
};
