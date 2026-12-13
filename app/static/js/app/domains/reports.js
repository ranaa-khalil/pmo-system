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
    reportsDraftId: null,
    reportsDegraded: false,
    reportsSelected: null, // the selected locked record

    // Audience radiogroup (screen 08): Client / Leadership / Team
    REPORT_AUDIENCES: [
        { key: 'client', label: 'Client', profile: 'client' },
        { key: 'exec_weekly', label: 'Leadership', profile: 'exec_weekly' },
        { key: 'team_daily', label: 'Team', profile: 'team_daily' },
    ],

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
            this.showToast(`Report locked — chain entry #${result.entry.seq}`, 'success');
            this.reportsDraft = '';
            this.reportsDraftId = null;
            this.reportsDegraded = false;
            this.reportsList = await this.api('GET', '/reports');
            if (this.reportsList.length) this.viewReportsEntry(this.reportsList[0]);
        } catch (e) { this.showToast(e?.message || 'Send failed.', 'error'); }
        this.reportsSending = false;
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
