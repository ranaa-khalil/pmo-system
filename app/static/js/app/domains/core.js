// PMO System — app/core.js
// Core domain of the Alpine pmoApp() store.
// Fragments are verbatim from the original monolith; pmo-app.js assembles them.

export const core = {
// ===== Auth state =====
isLoggedIn: false,
authToken: null,
currentUser: null,
loginForm: { email: '', password: '' },
showPassword: false,
registerForm: { full_name: '', email: '', password: '', tenant_name: '' },
loginError: '',
loginTouched: { email: false, password: false },
get loginEmailError() {
    const email = (this.loginForm.email || '').trim();
    if (!email) return 'Enter your work email';
    return /^\S+@\S+\.\S+$/.test(email) ? '' : "That doesn't look like an email address";
},
get loginPasswordError() {
    return this.loginForm.password ? '' : 'Enter your password';
},


// ===== App state =====
route: 'today',
clients: [],
projects: [],
projectFilter: '',
projectStatusFilter: 'all',
projectSearch: '',
inviteOpen: false,
usersLoading: false,
profileStats: { open_items: 0, open_tasks: 0, gate_roles: 0, roles: [] },
    profileForm: { name: '', title: '', department: '', tone: 'blue' },
    pwForm: { current: '', next: '', confirm: '' },
    prefs: {},
clientModalOpen: false,
projectModalOpen: false,
editingClient: {},
editingProject: { name: '', client_id: '', description: '', status: 'Active', health: '', budget_hours: '', budget_amount: '', github_repo: '', version_prefix: '' },
    // Slack digest integration (D4: second)
    slackConfig: { configured: false, enabled: false, webhook_masked: null, digest_time: '09:00' },
    slackWebhook: '',
    slackSaving: false,
    slackTesting: false,
toast: { show: false, message: '', type: 'success' },
currentTime: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),


// ===== ⌘K command palette =====
paletteOpen: false,
paletteQuery: '',
paletteSelected: 0,
_paletteBound: false,

// ===== Per-user UI preferences =====
// Dashboard widget layout: ordered visible-widget keys (per-user via /me/preferences)
DASH_WIDGET_KEYS: ['stats', 'charts', 'projects', 'kpis', 'mytasks', 'activity', 'workload'],
dashWidgets: ['stats', 'charts', 'projects', 'kpis', 'mytasks', 'activity', 'workload'],
widgetPickerOpen: false,
draggingWidget: null,


// ===== Notification state =====
notifications: [],
unreadCount: 0,
notifPanelOpen: false,
activityFeed: [],
activityLoading: false,


// ===== Dashboard stats =====
dashStats: null,
dashLoading: false,
dashError: null,
dashChartError: null,


// ===== Greeting methods =====
greetingPrefix() {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    if (h < 21) return 'Good evening';
    return 'Working late';
},

greetingMessage() {
    const h = new Date().getHours();
    const msgs = {
        morning: [
            "Fresh day, fresh wins — let's make it count.",
            "Every release brings you closer to the vision. Let's move.",
            "Your projects are waiting. Let's ship something great today.",
        ],
        afternoon: [
            "Halfway through — keep the momentum going.",
            "Approvals are moving, releases are rolling. Stay on track.",
            "The best releases happen when you stay focused. Keep going.",
        ],
        evening: [
            "Wrapping up strong — review what moved today.",
            "End the day with clarity. Check your pending approvals.",
        ],
        late: [
            "Burning the midnight oil — don't forget to rest too.",
        ],
    };
    let pool;
    if (h < 12) pool = msgs.morning;
    else if (h < 17) pool = msgs.afternoon;
    else if (h < 21) pool = msgs.evening;
    else pool = msgs.late;
    return pool[Math.floor(Math.random() * pool.length)];
},

async loadDashboard() {
    this.dashLoading = true;
    this.dashError = null;
    try {
        this.dashStats = await this.api('GET', '/dashboard');
        this.dashLoading = false;
        // setTimeout ensures Alpine.js has processed all x-show updates
        // and the canvas is visible before Chart.js initializes
        setTimeout(() => this.renderCharts(), 150);
    } catch (e) {
        this.dashStats = null;
        this.dashLoading = false;
        this.dashError = e?.message || 'Failed to load dashboard data';
        console.error('Dashboard load error:', e);
    }
},


// ===== Notification & Activity methods =====
async loadNotifications() {
    try {
        const data = await this.api('GET', '/notifications');
        this.notifications = data.notifications || [];
        this.unreadCount = data.unread_count || 0;
    } catch (e) { /* silent fail */ }
},

async loadActivity() {
    this.activityLoading = true;
    try {
        this.activityFeed = await this.api('GET', '/activity?limit=15');
    } catch (e) {
        console.error('Failed to load activity:', e);
    } finally {
        this.activityLoading = false;
    }
},

// ===== Team workload (workload strip widget) =====
workload: [],
workloadLoading: false,
async loadWorkload() {
    this.workloadLoading = true;
    try {
        this.workload = await this.api('GET', '/workload');
    } catch { this.workload = []; }
    this.workloadLoading = false;
},

toggleNotifPanel() {
    this.notifPanelOpen = !this.notifPanelOpen;
},

async markNotifRead(notif) {
    if (notif.read) return;
    try {
        await this.api('PUT', `/notifications/${notif.id}/read`);
        notif.read = true;
        this.unreadCount = Math.max(0, this.unreadCount - 1);
    } catch (e) { /* silent fail */ }
},

// Notification row click — mark read + deep-link via the model's link field
// (Unified v2: link carries a route id like '/today' or a project path
// '/projects/<id>/approvals' → project detail drawer, openWorkItemFromToday pattern)
async openNotification(notif) {
    if (!notif) return;
    this.markNotifRead(notif);
    const link = (notif.link || '').trim();
    if (!link) return;
    this.notifPanelOpen = false;
    const route = link.replace(/^\/+/, '');
    if (this.navItems.some(i => i.id === route)) { this.navigate(route); return; }
    const projectId = notif.project_id || (route.match(/^projects\/(\d+)/) || [])[1];
    if (projectId) { await this.openProjectById(projectId); }
},

async markAllNotifsRead() {
    try {
        await this.api('PUT', '/notifications/read-all');
        this.notifications.forEach(n => n.read = true);
        this.unreadCount = 0;
    } catch (e) { /* silent fail */ }
},

async deleteNotif(notif) {
    try {
        await this.api('DELETE', `/notifications/${notif.id}`);
        this.notifications = this.notifications.filter(n => n.id !== notif.id);
        if (!notif.read) this.unreadCount = Math.max(0, this.unreadCount - 1);
    } catch (e) { /* silent fail */ }
},

notifIcon(type) {
    const icons = {
        approval_request: '📋', approval_approved: '✅', approval_rejected: '❌',
        task_due: '⏰', task_overdue: '⚠️', release_advanced: '🚀',
        item_sent_back: '↩️', phase_changed: '📊',
    };
    return icons[type] || '🔔';
},

notifColor(type) {
    const colors = {
        approval_request: 'bg-tone-blue-bg text-tone-blue',
        approval_approved: 'bg-tone-green-bg text-tone-green',
        approval_rejected: 'bg-tone-red-bg text-tone-red',
        task_due: 'bg-tone-yellow-bg text-tone-yellow',
        task_overdue: 'bg-tone-red-bg text-tone-red',
        release_advanced: 'bg-tone-purple-bg text-accent',
        item_sent_back: 'bg-tone-orange-bg text-tone-orange',
    };
    return colors[type] || 'bg-callout text-muted';
},

formatTimeAgo(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    const now = new Date();
    const diff = Math.floor((now - date) / 1000);
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
},

// Handoff 02: the home Recent activity rows carry absolute timestamps
// ('9 Dec 2026, 02:00'). formatTimeAgo stays for the notification panel.
formatTimeAbs(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d)) return '';
    const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    return date + ', ' + time;
},

activityIcon(action) {
    const icons = {
        created: '✨', updated: '✏️', deleted: '🗑️', advanced: '➡️',
        approved: '✅', rejected: '❌', assigned: '👤', sent_back: '↩️',
        signed_off: '📝',
    };
    return icons[action] || '•';
},

activityColor(action) {
    const colors = {
        created: 'text-tone-green', updated: 'text-tone-blue',
        deleted: 'text-tone-red', advanced: 'text-accent',
        approved: 'text-tone-green', rejected: 'text-tone-red',
        assigned: 'text-tone-yellow', sent_back: 'text-tone-orange',
    };
    return colors[action] || 'text-faint';
},

async loadProjectHealth(projectId) {
    try {
        this.projectHealth = await this.api('GET', `/projects/${projectId}/health`);
    } catch (e) {
        this.projectHealth = null;
    }
},

healthColor(score) {
    if (score >= 80) return 'text-tone-green bg-tone-green-bg';
    if (score >= 60) return 'text-tone-yellow bg-tone-yellow-bg';
    if (score >= 40) return 'text-tone-orange bg-tone-orange-bg';
    return 'text-tone-red bg-tone-red-bg';
},

healthBarColor(score) {
    if (score >= 80) return 'bg-fill-green';
    if (score >= 60) return 'bg-fill-orange';
    if (score >= 40) return 'bg-fill-orange';
    return 'bg-fill-red';
},

exportBacklog(projectId) {
    const token = localStorage.getItem('pmo_token');
    window.open(`/api/export/backlog/${projectId}?token=${token}`, '_blank');
},

exportTasks() {
    const token = localStorage.getItem('pmo_token');
    window.open(`/api/export/tasks?token=${token}`, '_blank');
},

exportKPIs(projectId) {
    const token = localStorage.getItem('pmo_token');
    window.open(`/api/export/kpis/${projectId}?token=${token}`, '_blank');
},


// ===== Auth =====
async login() {
    this.loginTouched = { email: true, password: true };
    if (this.loginEmailError || this.loginPasswordError) return;
    this.loginLoading = true;
    this.loginError = '';
    try {
        const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this.loginForm),
        });
        const data = await res.json();
        if (!res.ok && res.status === 401) {
            // Client accounts use the same visible form, but retain a scoped
            // portal token and never enter the staff workspace.
            const portalRes = await fetch('/api/portal/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: this.loginForm.email,
                    password: this.loginForm.password,
                    passcode: this.loginForm.password,
                }),
            });
            if (!portalRes.ok) throw new Error('Invalid email or password');
            const portal = await portalRes.json();
            localStorage.setItem('pmo_portal_token', portal.access_token);
            this.portalSession = portal.client;
            this.portalMode = true;
            this.loginForm = { email: '', password: '' };
            this.loginTouched = { email: false, password: false };
            await this.loadPortal();
            window.history.replaceState({}, '', '/portal');
            return;
        }
        if (!res.ok) throw new Error(data.detail || 'Login failed');
        this.authToken = data.access_token;
        localStorage.setItem('pmo_token', this.authToken);
        const user = await this.api('GET', '/auth/me');
        this.currentUser = user;
        this.isLoggedIn = true;
        this.loginForm = { email: '', password: '' };
        this.loginTouched = { email: false, password: false };
        if (user.system_role === 'super_admin') {
            this.resetBranding();  // Super admin: no tenant branding
            this.route = 'admin-dashboard';
            await this.loadAdminInsights();
            await this.loadAdminPlans();
            this.pcLoadMe();
            this.navigate('admin-dashboard');
        } else {
            this.route = 'today';
            await this.loadTenant();  // Load tenant branding for sidebar/logo
            this.applyBranding();  // Apply CSS variables + title
            this.initPaletteShortcuts();  // Global ⌘K/Ctrl+K
            await Promise.all([this.loadClients(), this.loadProjects(), this.loadToday(), this.loadRoles(), this.loadNotifications(), this.loadActivity(), this.checkAIStatus(), this.loadPreferences(), this.loadSlack(), this.loadProfileStats(), this.loadAnnouncement()]);
            setInterval(() => this.loadNotifications(), 30000);
            const next = new URLSearchParams(window.location.search).get('next');
            const nextRoute = next && this.routeFromPath(next);
            this.navigate(nextRoute || 'today');
        }
    } catch (e) {
        this.loginError = e.message;
    } finally {
        this.loginLoading = false;
    }
},

useUrlResetToken() {
    this.forgotPasswordStep = 'reset';
    this.showForgotPassword = true;
    this.hasResetTokenFromUrl = false;
},

async requestPasswordReset() {
    this.forgotPasswordLoading = true;
    this.forgotPasswordError = '';
    try {
        const res = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: this.forgotPasswordEmail }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to send reset email');
        // Always show "check your email" — never auto-open the reset form
        this.forgotPasswordStep = 'email_sent';
    } catch (e) {
        this.forgotPasswordError = e.message;
    } finally {
        this.forgotPasswordLoading = false;
    }
},

async confirmPasswordReset() {
    this.forgotPasswordError = '';
    if (this.forgotPasswordNewPassword.length < 8) {
        this.forgotPasswordError = 'Password must be at least 8 characters';
        return;
    }
    if (this.forgotPasswordNewPassword !== this.forgotPasswordConfirmPassword) {
        this.forgotPasswordError = 'Passwords do not match';
        return;
    }
    this.forgotPasswordLoading = true;
    try {
        const res = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token: this.forgotPasswordToken,
                new_password: this.forgotPasswordNewPassword,
            }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to reset password');
        this.forgotPasswordStep = 'success';
    } catch (e) {
        this.forgotPasswordError = e.message;
    } finally {
        this.forgotPasswordLoading = false;
    }
},

async register() {
    this.loginError = '';
    try {
        const res = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: this.registerForm.full_name,
                email: this.registerForm.email,
                password: this.registerForm.password,
                tenant_name: this.registerForm.tenant_name,
            }),
        });
        if (!res.ok) {
            const data = await res.json();
            throw new Error(data.detail || 'Registration failed');
        }
        // Auto-login after register
        this.loginForm.email = this.registerForm.email;
        this.loginForm.password = this.registerForm.password;
        this.registerForm = { full_name: '', email: '', password: '', tenant_name: '' };
        this.showRegister = false;
        await this.login();
    } catch (e) {
        this.loginError = e.message;
    }
},

logout() {
    localStorage.removeItem('pmo_token');
    this.authToken = null;
    this.currentUser = null;
    this.isLoggedIn = false;
    this.route = 'dashboard';
    this.resetBranding();
},

navigate(route) {
    if (this.route === 'dashboard' && route !== 'dashboard') { this.destroyCharts(); }
    // Stale-overlay rule (handoff 21): the item drawer must never stay
    // mounted behind another page — close it whenever navigation leaves
    // the project workspace.
    if (route !== 'project-detail' && this.selectedWorkItem) { this.closeWorkItem(); }
    // Platform admins live in the console; tenant users never see it.
    if (this.currentUser) {
        const adminRoute = String(route).startsWith('admin-') || route === 'profile';
        if (this.isSuperAdmin && !adminRoute) route = 'admin-dashboard';
        else if (!this.isSuperAdmin && String(route).startsWith('admin-')) route = 'today';
    }
    this.route = route;
    if (route === 'roadmap') {
        this.loadAllRoadmaps().then(() => {
            this.$nextTick(() => {
                const el = this.$refs.roadmapScroll;
                if (el) {
                    const todayX = 280 + this.todayOffset * this.timelineZoom;
                    el.scrollLeft = Math.max(0, todayX - el.clientWidth / 2);
                }
            });
        });
        // Item Gantt: default to the first project
        if (!this.ganttProjectId && this.projects.length) {
            this.ganttProjectId = this.projects[0].id;
        }
        if (this.ganttProjectId) this.loadGantt();
    }
    if (route === 'dashboard') { setTimeout(() => this.renderCharts(), 150); this.refreshTaskSummary(); this.loadWorkload();
        // A failed login-time burst leaves dashStats null and the charts
        // dead ('Unable to load chart') — recover on route entry instead of
        // waiting for a manual Refresh. A loaded dashStats is NOT re-fetched
        // here (the 16-query burst is heavy; Refresh covers staleness).
        if (!this.dashStats) this.loadDashboard(); }
    if (route === 'tasks') { this.loadTasks(); }
    if (route === 'reports') { this.loadReports(); this.loadReportAccess(); }
    if (route === 'team') { this.canManageUsers ? this.loadUserAccounts() : this.loadUsers(); }
    if (route === 'today') { this.loadToday(); }
    if (route === 'work') { this.loadWork(); if (this.workViewMode === 'timeline') this.syncWorkGantt(); }
    if (route === 'settings') { this.loadItemTypes(); }
    if (route === 'projects' || route === 'project-detail') { this.loadItemTypes(); }
    if (route === 'settings') { this.loadTenant(); this.loadMembers(); this.loadUserAccounts(); this.loadIntegrations(); this.loadTenantLimits(); this.loadAutomation(); this.loadLifecycle(); this.loadOfficerStatus(); }
    if (route === 'admin-roles') { this.pcSettingsTab = 'roles'; this.route = route = 'admin-settings'; }
    if (route.startsWith('admin-')) { if (!this.pcMe) this.pcLoadMe(); }
    if (route === 'admin-dashboard') { this.selectedTenantDetail = null; this.loadConsoleOverview(); this.loadAdminPlans(); }
    if (route === 'admin-tenants') { this.loadConsoleTenants(); this.loadAdminPlans(); if (!this.pcSettings) this.loadPlatformSettings(); }
    if (route === 'admin-plans') { this.selectedTenantDetail = null; this.loadAdminPlans(); }
    if (route === 'admin-users') { this.selectedTenantDetail = null; this.loadAdminUsers(); }
    if (route === 'admin-reporting') { this.selectedTenantDetail = null; this.loadReporting(); }
    if (route === 'admin-audit') { this.selectedTenantDetail = null; this.loadAudit(); }
    if (route === 'admin-settings') {
        this.selectedTenantDetail = null; this.loadPlatformSettings(); this.loadAdminPlans();
        const tab = new URLSearchParams(window.location.search).get('tab');
        if (tab) this.pcSettingsTab = tab;
        if (this.pcSettingsTab === 'roles') this.loadCustomRoles();
    }
    // Per-screen document title (handoff 01-04): '<Page> · <app name>'.
    const brand = (this.tenantBranding && this.tenantBranding.app_name) || 'Obelion PMO';
    document.title = this.pageTitle ? this.pageTitle + ' · ' + brand : brand + ' — PMO System';
    // URL routing (screens 02/03/05): every nav paints a shareable path.
    // The legacy '#/p/{id}/{tab}' project deep-link machinery stays.
    const path = this.pathForRoute(route);
    if (path && window.location.pathname !== path) {
        try { window.history.pushState({ route }, '', path); } catch { /* ignore */ }
    }
},

// ===== URL routing (redesign Phase 2, screens 02/03/05) =====
// Real paths instead of a single SPA state: /tasks, /work, /decisions, ...
// The project hash deep-links (#/p/{id}/{tab}) stay for existing shares.
ROUTE_PATHS: {
    today: '/home', tasks: '/tasks', work: '/work', roadmap: '/roadmap',
    decisions: '/decisions', projects: '/projects', clients: '/clients',
    team: '/team', profile: '/profile',
    settings: '/settings', docs: '/docs', dashboard: '/dashboard',
    reports: '/reports',
    'admin-dashboard': '/admin', 'admin-tenants': '/admin/tenants', 'admin-plans': '/admin/plans',
    'admin-users': '/admin/users', 'admin-reporting': '/admin/reporting', 'admin-audit': '/admin/audit',
    'admin-settings': '/admin/settings', 'admin-roles': '/admin/roles',
},
pathForRoute(route) {
    return this.ROUTE_PATHS[route] || null;
},
routeFromPath(path) {
    const clean = (path || '/').replace(/\/+$/, '') || '/';
    for (const [route, p] of Object.entries(this.ROUTE_PATHS)) {
        if (p === clean) return route;
    }
    return null;
},
initFromURL() {
    const path = window.location.pathname;
    // /projects/{id} → the existing project hash deep-link (screen 05):
    // rewrite to /projects/#/p/{id} and let the proven machinery open it.
    const pm = path.match(/^\/projects\/(\d+)(?:\/([a-z-]+))?/);
    if (pm) {
        // The opener needs a tab (#/p/{id}/{tab}); no trailing slash, so the
        // list route's own path write doesn't wipe the hash.
        const tab = this.isValidProjectTab(pm[2]) ? pm[2] : 'cockpit';
        try { window.history.replaceState({}, '', '/projects#/p/' + pm[1] + '/' + tab); } catch { /* ignore */ }
        this._projectLinkBoot = true;
        this.tryProjectDeepLink();
        return;
    }
    let route = this.routeFromPath(path);
    // The boot pass right after a /projects/{id} link: the project is opening,
    // so don't send it back to the list (once only; Back still works after).
    if (route === 'projects' && this._projectLinkBoot) { this._projectLinkBoot = false; return; }
    if (this.isSuperAdmin && !(route || '').startsWith('admin-') && route !== 'profile') route = 'admin-dashboard';
    if (this.isSuperAdmin && route === this.route) {
        // Boot already set the route: still load its data and fix the address.
        this.navigate(route);
    } else if (route && route !== this.route && route !== 'project-detail') {
        this.navigate(route);
    } else if (route === 'today' && !this.today && !this.todayLoading) {
        // Restore path: the boot above leaves this.route at its default
        // ('today'), so the navigate() branch never runs and loadToday()
        // would never fire — Home rendered empty (no home summary,
        // needs-you, drift radar) until the user navigated away and back.
        this.loadToday();
    }
},

async loadAllRoadmaps() {
    for (const p of this.projects) {
        try {
            p._roadmaps = await this.api('GET', `/projects/${p.id}/roadmaps`);
        } catch { p._roadmaps = []; }
    }
},


// ===== ⌘K palette methods =====
initPaletteShortcuts() {
    if (this._paletteBound) return;
    this._paletteBound = true;
    window.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            this.togglePalette();
        } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
            // Screens 02/46: ⌘\ collapses the sidebar (persisted).
            e.preventDefault();
            this.toggleSidebarCollapsed();
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
            // Screens 02/31: ⌘J opens Copilot — the topbar button's label.
            e.preventDefault();
            this.toggleCopilot();
        } else if (e.key === 'Escape' && this.paletteOpen) {
            this.closePalette();
        } else if (e.key === 'Escape' && this.shortcutsOpen) {
            this.shortcutsOpen = false;
        } else if (e.key === '?' && !this.paletteOpen && !this.shortcutsOpen) {
            // Screens 02/33: "?" opens the shortcuts sheet — not while typing.
            const t = e.target;
            const tag = t && (t.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
            if (this.paletteOpen || this.copilotOpen || this.notifPanelOpen) return;
            e.preventDefault();
            this.shortcutsOpen = true;
        }
    });
},
togglePalette() { this.paletteOpen ? this.closePalette() : this.openPalette(); },
openPalette() {
    this.paletteQuery = '';
    this.paletteSelected = 0;
    this.paletteOpen = true;
    // Tasks may not be loaded yet — fetch in the background
    if (this.tasks.length === 0 && this.isLoggedIn) this.loadTasks();
    // Work items too (screens 03/05: the palette is the workspace search)
    if ((this.workItems || []).length === 0 && this.isLoggedIn) this.loadWork();
    // Insights (screen 32: Gates/Blocked/Late/KPIs) need the today + dashboards
    if (!this.today && this.isLoggedIn) this.loadToday();
    if (!this.dashStats && this.isLoggedIn) this.loadDashboard();
    this.$nextTick(() => {
        const el = document.getElementById('palette-input');
        if (el) el.focus();
    });
},
closePalette() { this.paletteOpen = false; },
get paletteResults() {
    const q = (this.paletteQuery || '').trim().toLowerCase();
    const results = [];
    // Rethink MVP #4: AI commands lead the palette — "Ask AI about the
    // current view" is the first result when a project is open, and the
    // kickoff/guided capabilities stay reachable without the drawer tabs.
    const aiCommands = [
        { type: 'new_project', label: 'New project', icon: '＋', sub: '⏎', section: 'Actions' },
        { type: 'copilot', label: 'Ask Copilot', icon: '⚡', sub: '⌘J', section: 'Actions' },
        { type: 'dark_mode', label: 'Switch to dark mode', icon: '◐', sub: '', section: 'Actions' },
        { type: 'ai_ask', label: this.selectedProject ? `Ask AI about ${this.selectedProject.name}` : 'Ask AI about the current view', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_intake', label: 'New project kickoff', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_feature', label: 'Feature intake', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_risk', label: 'Risk entry', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_release', label: 'Release planning', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_escalation', label: 'Escalation', icon: '⚡', sub: 'AI', section: 'Actions' },
        { type: 'ai_draft', label: 'Draft status update', icon: '⚡', sub: 'AI', section: 'Actions' },
    ];
    for (const a of aiCommands) {
        if (!q || a.label.toLowerCase().includes(q) || a.sub.toLowerCase().includes(q)) results.push(a);
    }
    const views = [
        { type: 'view', label: 'Home', route: 'today', icon: '📅', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Tasks', route: 'tasks', icon: '✅', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Work board', route: 'work', icon: '🗂️', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Roadmap', route: 'roadmap', icon: '🛣️', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Decisions', route: 'decisions', icon: '⚖️', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Reports', route: 'reports', icon: '📈', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'All projects', route: 'projects', icon: '📁', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Clients', route: 'clients', icon: '🏢', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Team', route: 'team', icon: '👥', sub: 'View', section: 'Pages' },
        { type: 'view', label: 'Settings', route: 'settings', icon: '⚙️', sub: 'View', section: 'Pages' },
    ];
    for (const v of views) {
        if (!q || v.label.toLowerCase().includes(q)) results.push(v);
    }
    for (const p of this.projects) {
        if (!q || p.name.toLowerCase().includes(q)) results.push({ type: 'project', label: p.name, project: p, icon: '📁', sub: 'Project', section: 'Pages' });
    }
    // Screen 32 insights: Gates / Blocked / Late / KPIs over the live data.
    const gates = ((this.today || {}).needs_you || []).filter(r => r.kind === 'approval').length;
    const blockedRow = ((this.today || {}).needs_you || []).find(r => r.kind === 'blocked');
    const lateRow = (((this.today || {}).drift_radar || {}).records || [])[0];
    const kpis = ((this.dashStats || {}).kpi_progress || []);
    if (!q || 'gates'.includes(q) || 'wait'.includes(q)) results.push({ type: 'insight_gates', label: `Gates ${gates} wait on you`, sub: 'Insight', section: 'Insights' });
    if (blockedRow && (!q || (blockedRow.title || '').toLowerCase().includes(q) || 'blocked'.includes(q))) {
        results.push({ type: 'insight_blocked', label: `Blocked ${blockedRow.title}`, item: blockedRow, sub: 'Insight', section: 'Insights' });
    }
    if (lateRow && (!q || (lateRow.title || '').toLowerCase().includes(q) || 'late'.includes(q))) {
        results.push({ type: 'insight_late', label: `Late ${lateRow.drift_days || 0} days: ${lateRow.title}`, release: lateRow, sub: 'Insight', section: 'Insights' });
    }
    if (kpis.length && (!q || 'kpis'.includes(q))) {
        results.push({ type: 'insight_kpis', label: `KPIs ${kpis.length} off target: ${kpis[0].name}`, kpi: kpis[0], sub: 'Insight', section: 'Insights' });
    }
    for (const c of this.clients) {
        if (!q || c.name.toLowerCase().includes(q)) results.push({ type: 'client', label: c.name, icon: '🏢', sub: 'Client', section: 'Results' });
    }
    for (const t of this.tasks) {
        if (!q || (t.title || '').toLowerCase().includes(q)) results.push({ type: 'task', label: t.title, task: t, icon: '✅', sub: 'Task', section: 'Results' });
    }
    // Screens 03/05: the palette is the workspace search — backlog items,
    // decisions, people and releases are searchable too.
    for (const b of (this.workItems || [])) {
        if (!q || (b.title || '').toLowerCase().includes(q)) results.push({ type: 'item', label: b.title, item: b, icon: '🗂️', sub: 'Item', section: 'Results' });
    }
    for (const d of (this.decisions || [])) {
        if (!q || (d.title || '').toLowerCase().includes(q)) results.push({ type: 'decision', label: d.title, decision: d, icon: '⚖️', sub: 'Decision', section: 'Results' });
    }
    for (const m of (this.members || [])) {
        if (!q || (m.full_name || m.name || '').toLowerCase().includes(q)) results.push({ type: 'person', label: m.full_name || m.name, member: m, icon: '👤', sub: 'Person', section: 'Results' });
    }
    for (const r of ((this.selectedProject || {}).releases || [])) {
        if (!q || (r.name || '').toLowerCase().includes(q)) results.push({ type: 'release', label: r.name, release: r, icon: '🚀', sub: 'Release', section: 'Results' });
    }
    return results.slice(0, 16);
},
paletteHandleKey(e) {
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.paletteSelected = Math.min(this.paletteSelected + 1, this.paletteResults.length - 1);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.paletteSelected = Math.max(this.paletteSelected - 1, 0);
    } else if (e.key === 'Enter') {
        e.preventDefault();
        const r = this.paletteResults[this.paletteSelected];
        if (r) this.paletteGo(r);
    }
},
paletteGo(result) {
    this.closePalette();
    if (result.type === 'view' && result.route === 'team') {
        this.navigate('team');
    }
    else if (result.type === 'view') { this.navigate(result.route); }
    else if (result.type === 'insight_gates') { this.navigate('today'); }
    else if (result.type === 'insight_blocked' && result.item) { this.openWorkItem(result.item); }
    else if (result.type === 'insight_late' && result.release) { this.openDriftRelease(result.release); }
    else if (result.type === 'insight_kpis' && result.kpi) { this.openProjectRef(result.kpi.project_id, result.kpi.project_name); }
    else if (result.type === 'project') {
        // Deep-link straight into the project (screens 02/03 project rows)
        if (result.project) { this.openProjectRef(result.project.id, result.project.name); }
        else { this.navigate('projects'); }
    }
    else if (result.type === 'client') { this.navigate('clients'); }
    else if (result.type === 'task') { this.navigate('tasks'); this.openTaskModal(result.task); }
    else if (result.type === 'item') { this.openWorkItem(result.item); }
    else if (result.type === 'decision') { this.openDecision(result.decision); }
    else if (result.type === 'person') {
        // The directory is the Team page (screen 12).
        this.navigate('team');
    }
    else if (result.type === 'release') { this.openRelease(result.release); }
    // Rethink MVP #4: AI commands — ask is a launcher (pre-filled input, no
    // surprise LLM call); capabilities reuse the existing starters.
    else if (result.type === 'ai_ask') { this.aiAskCurrentView(); }
    else if (result.type === 'new_project') { this.openNewProjectWizard(); }
    else if (result.type === 'copilot') { this.copilotOpen = true; if (!this.copilotMessages.length) this.seedCopilotGreeting(); }
    else if (result.type === 'dark_mode') { this.themePref = this.themePref === 'dark' ? 'light' : 'dark'; this.applyTheme(); }
    else if (result.type === 'ai_intake') { this.copilotStartProjectKickoff(); }
    else if (result.type === 'ai_feature') { this.copilotStartFeatureIntake(); }
    else if (result.type === 'ai_risk') { this.copilotStartRiskIntake(); }
    else if (result.type === 'ai_release') { this.copilotStartReleaseIntake(); }
    else if (result.type === 'ai_escalation') { this.interviewStart('escalation', this.selectedProject ? this.selectedProject.id : null); }
    else if (result.type === 'ai_draft') { this.openDraftDesk(); }
},

// Rethink MVP #4: open the ONE Ask surface pre-filled for the current view —
// a launcher, not an auto-fire (the user presses enter; no surprise LLM call).
aiAskCurrentView() {
    this.copilotOpen = true;
    if (!this.copilotMessages.length) this.seedCopilotGreeting();
    if (this.selectedProject) this.copilotInput = `What needs attention in ${this.selectedProject.name}?`;
    else if (this.route === 'tasks') this.copilotInput = 'What is overdue for me?';
    else if (this.route === 'work') this.copilotInput = 'What should I work on next?';
    else this.copilotInput = 'What is overdue for me?';
},


// ===== Preferences & dashboard widget layout =====

async loadSlack() {
    try {
        this.slackConfig = await this.api('GET', '/integrations/slack');
    } catch { this.slackConfig = { configured: false, enabled: false, webhook_masked: null, digest_time: '09:00' }; }
},

async saveSlack() {
    if (!this.slackWebhook || !this.slackWebhook.startsWith('https://hooks.slack.com/')) {
        this.showToast('Paste a Slack Incoming Webhook URL (https://hooks.slack.com/...)', 'error'); return;
    }
    this.slackSaving = true;
    try {
        this.slackConfig = await this.api('PUT', '/integrations/slack', {
            webhook_url: this.slackWebhook,
            enabled: true,
            digest_time: this.slackConfig?.digest_time || '09:00',
        });
        this.slackWebhook = '';
        this.showToast('Slack digest saved', 'success');
    } catch(e) { this.showToast(e.message || 'Could not save Slack config', 'error'); }
    finally { this.slackSaving = false; }
},

async testSlack() {
    this.slackTesting = true;
    try {
        await this.api('POST', '/integrations/slack/test');
        this.showToast('Test message sent to Slack', 'success');
    } catch(e) { this.showToast(e.message || 'Slack test failed', 'error'); }
    finally { this.slackTesting = false; }
},

async sendSlackDigest() {
    try {
        await this.api('POST', '/integrations/slack/digest');
        this.showToast('Digest sent to Slack', 'success');
    } catch(e) { this.showToast(e.message || 'Could not send digest', 'error'); }
},

async loadPreferences() {
    try {
        const prefs = await this.api('GET', '/me/preferences');
        if (prefs.theme && ['light', 'dark', 'system'].includes(prefs.theme)) {
            // Per-user theme wins over the localStorage default
            this.themePref = prefs.theme;
            try { localStorage.setItem('obelion-pmo:theme', prefs.theme); } catch { /* ignore */ }
        }
        this.initTheme();
        if (prefs.task_view_mode && ['list', 'board', 'calendar'].includes(prefs.task_view_mode)) {
            this.taskViewMode = prefs.task_view_mode;
        }
        if (prefs.work_view_mode && ['board', 'timeline', 'list'].includes(prefs.work_view_mode)) {
            this.workViewMode = prefs.work_view_mode;
        }
        if (prefs.work_group_by && ['phase', 'epic', 'assignee', 'type'].includes(prefs.work_group_by)) {
            this.workGroupBy = prefs.work_group_by;
        }
        if (prefs.work_filter && ['all', 'mine', 'blocked', 'overdue'].includes(prefs.work_filter)) {
            this.workFilter = prefs.work_filter;
        }
        if (prefs.work_project_filter) {
            this.workProjectFilter = String(prefs.work_project_filter);
        }
        if (Array.isArray(prefs.dashboard_widgets) && prefs.dashboard_widgets.length) {
            const valid = prefs.dashboard_widgets.filter(k => this.DASH_WIDGET_KEYS.includes(k));
            if (valid.length) this.dashWidgets = valid;
        }
    } catch { /* defaults are fine */ }
},
dashWidgetVisible(key) { return this.dashWidgets.includes(key); },
dashWidgetOrder(key) { const i = this.dashWidgets.indexOf(key); return i === -1 ? 99 : i; },
dashWidgetLabel(key) {
    const labels = {
        stats: 'Stat cards', charts: 'Charts',
        projects: 'Project health', kpis: 'KPI progress', mytasks: 'My Tasks', activity: 'Activity feed',
        workload: 'Team workload',
    };
    return labels[key] || key;
},
toggleDashWidget(key) {
    if (this.dashWidgets.includes(key)) {
        if (this.dashWidgets.length <= 1) { this.showToast('At least one widget must stay visible', 'error'); return; }
        this.dashWidgets = this.dashWidgets.filter(k => k !== key);
    } else {
        this.dashWidgets = [...this.dashWidgets, key];
    }
    this.persistDashWidgets();
},
persistDashWidgets() {
    this.api('PUT', '/me/preferences', { key: 'dashboard_widgets', value: this.dashWidgets }).catch(() => {});
},
onWidgetDrop(targetKey) {
    const from = this.dashWidgets.indexOf(this.draggingWidget);
    const to = this.dashWidgets.indexOf(targetKey);
    this.draggingWidget = null;
    if (from === -1 || to === -1 || from === to) return;
    const next = [...this.dashWidgets];
    next.splice(to, 0, next.splice(from, 1)[0]);
    this.dashWidgets = next;
    this.persistDashWidgets();
},


// ===== Share links (public read-only views) =====
showShareModal: false,
shareLinks: [],
shareForm: { scope: 'dashboard', project_id: null, password: '', expires_in_days: 30 },
async openShareModal(scope = 'dashboard') {
    this.shareForm = { scope, project_id: null, password: '', expires_in_days: 30 };
    this.showShareModal = true;
    await this.loadShareLinks();
},
async loadShareLinks() {
    try { this.shareLinks = await this.api('GET', '/share-links'); } catch { this.shareLinks = []; }
},
async createShareLink() {
    try {
        const link = await this.api('POST', '/share-links', {
            scope: this.shareForm.scope,
            project_id: this.shareForm.scope === 'project' ? this.shareForm.project_id : null,
            password: this.shareForm.password || null,
            expires_in_days: this.shareForm.expires_in_days || 30,
        });
        this.shareForm.password = '';
        await this.loadShareLinks();
        this.copyShareLink(link);
    } catch (e) { this.showToast(e.message || 'Failed to create link', 'error'); }
},
async revokeShareLink(link) {
    try {
        await this.api('DELETE', `/share-links/${link.id}`);
        await this.loadShareLinks();
        this.showToast('Link revoked', 'success');
    } catch (e) { this.showToast('Failed to revoke', 'error'); }
},
copyShareLink(link) {
    const url = window.location.origin + link.url;
    navigator.clipboard.writeText(url).then(
        () => this.showToast('Share link copied', 'success'),
        () => window.prompt('Copy this share link:', url),
    );
},


// ===== Theme: Light / Dark / Match system (redesign Phase 1) =====
// Stored per user — localStorage for the pre-paint inline script (no flash),
// /me/preferences 'theme' as the per-user store. The inline head script
// applies .dark before first paint; this section owns switches afterwards.
themePref: (() => { try { return localStorage.getItem('obelion-pmo:theme') || 'system'; } catch { return 'system'; } })(),
themeMqBound: false,
uiDark: false,

resolvedTheme() {
    const pref = this.themePref || 'system';
    if (pref === 'system') {
        try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
        catch { return 'light'; }
    }
    return pref;
},
applyTheme() {
    const dark = this.resolvedTheme() === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light', !dark);
    // Reactive mirror so the topbar sun/moon button re-renders.
    this.uiDark = dark;
},
// Topbar theme button (screen 02): a plain light↔dark toggle — 'system' stays
// available via the user menu / settings switch, not the top bar.
toggleThemeLightDark() {
    this.setTheme(this.resolvedTheme() === 'dark' ? 'light' : 'dark');
},
themeDark() {
    return this.resolvedTheme() === 'dark';
},
setTheme(pref) {
    if (!['light', 'dark', 'system'].includes(pref)) return;
    // Cross-fade colours briefly so the switch feels smooth, not a flash.
    document.documentElement.classList.add('theme-transition');
    setTimeout(() => document.documentElement.classList.remove('theme-transition'), 260);
    this.themePref = pref;
    this.applyTheme();
    try { localStorage.setItem('obelion-pmo:theme', pref); } catch { /* ignore */ }
    if (this.isLoggedIn) {
        this.api('PUT', '/me/preferences', { key: 'theme', value: pref }).catch(() => {});
    }
},
cycleTheme() {
    const order = ['light', 'dark', 'system'];
    this.setTheme(order[(order.indexOf(this.themePref) + 1) % order.length]);
},
themeTooltip() {
    const label = { light: 'Light', dark: 'Dark', system: 'Match system' };
    const order = ['light', 'dark', 'system'];
    const next = order[(order.indexOf(this.themePref) + 1) % order.length];
    return `${label[this.themePref]} · switch to ${label[next]}`;
},
initTheme() {
    this.applyTheme();
    if (this.themeMqBound) return;
    this.themeMqBound = true;
    try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
            if (this.themePref === 'system') this.applyTheme();
        });
    } catch { /* older browsers: no addEventListener on MediaQueryList */ }
},

};
