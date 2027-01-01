/**
 * The design's defaults with no demo people or projects: what a real workspace
 * or the platform console starts from. Shared by the stores and by the build,
 * which writes them to /defaults.json so the server can fill any list a
 * workspace hasn't saved yet (a change to one plan must not drop the others).
 */
import type { AdminState } from "./admin-types";
import { createAdminSeed } from "./admin-seed";
import { createSeed } from "./seed";
import type { AppState } from "./types";

export function blankState(): AppState {
  const s = createSeed();
  return {
    ...s,
    currentUserId: "",
    users: [], clients: [], projects: [], releases: [], items: [], kpis: [], objectives: [], milestones: [], personas: [],
    stakeholders: [], decisions: [], tasks: [], raid: [], reports: [], activity: [], demos: [],
    portfolios: [], sentReports: [], reportSchedules: [], reportSnapshots: [], reportPrefs: {}, readNotificationsAt: null,
  };
}

export function blankAdmin(): AdminState {
  return { ...createAdminSeed(), tenants: [], users: [], admins: [], audit: [], apiKeys: [], support: null };
}
