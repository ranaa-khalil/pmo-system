/* ─────────────────────────────────────────────────────────────
   Obelion PMO data model.
   Two linked lifecycles, as in the product:
   - each backlog ITEM walks five phases, ending at Ready for UAT;
   - each RELEASE walks the seven-phase V-cycle, gated by RACI roles.
   ───────────────────────────────────────────────────────────── */

export const ITEM_PHASES = ["Requirements", "Design", "Development", "Testing", "Ready for UAT"] as const;
export type ItemPhase = (typeof ITEM_PHASES)[number];

export const RELEASE_PHASES = ["Planning", "In Progress", "Testing", "UAT", "Pre-Release", "Released", "Post-Release"] as const;
export type ReleasePhase = (typeof RELEASE_PHASES)[number];

export const RACI_ROLES = ["Product Manager", "Product Owner", "Tech Lead", "QA Lead", "DevOps Lead"] as const;
export type RaciRole = (typeof RACI_ROLES)[number];

/** The gate-keeper who must approve before a release may LEAVE a phase. */
export const GATE_KEEPER: Record<ReleasePhase, RaciRole | null> = {
  Planning: "Product Owner",
  "In Progress": "Tech Lead",
  Testing: "QA Lead",
  UAT: "Product Manager",
  "Pre-Release": "DevOps Lead",
  Released: "DevOps Lead",
  "Post-Release": null,
};

export const RACI_DUTY: Record<RaciRole, string> = {
  "Product Manager": "Owns the plan and the work; approves leaving UAT",
  "Product Owner": "Owns acceptance; approves leaving Planning",
  "Tech Lead": "Owns the build; approves leaving In Progress",
  "QA Lead": "Owns quality; approves leaving Testing",
  "DevOps Lead": "Owns deployment; approves Pre-Release and Released",
};

export const ITEM_TYPES = ["Epic", "Feature", "Story", "Bug", "Chore"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export type Tone = "gray" | "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink";

export type ItemStatus = "Todo" | "In progress" | "Blocked" | "Done";
export const ITEM_STATUSES: ItemStatus[] = ["Todo", "In progress", "Blocked", "Done"];

export type Priority = "Critical" | "High" | "Medium" | "Low";
export const PRIORITIES: Priority[] = ["Critical", "High", "Medium", "Low"];

export type TaskStatus = "Pending" | "In progress" | "Done";
export const TASK_STATUSES: TaskStatus[] = ["Pending", "In progress", "Done"];

export type RaidType = "Risk" | "Assumption" | "Issue" | "Dependency";
export const RAID_TYPES: RaidType[] = ["Risk", "Assumption", "Issue", "Dependency"];
export const SEVERITIES = ["Low", "Medium", "High", "Critical"] as const;
export const PROBABILITIES = ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Probability = (typeof PROBABILITIES)[number];

/** Canonical roles (Roles, Permissions & Access Control v3.2). A role belongs to an assignment: user × role × scope. */
export type SystemRole = "Company Admin" | "Project Manager" | "Team Member" | "Observer" | "Client";
export const SYSTEM_ROLES: SystemRole[] = ["Company Admin", "Project Manager", "Team Member", "Observer", "Client"];
/** Internal roles (everyone except clients). */
export const STAFF_ROLES: SystemRole[] = ["Company Admin", "Project Manager", "Team Member", "Observer"];
/** A person's role on one project. */
export type ProjectRole = "Project Manager" | "Team Member" | "Observer" | "Client";
export const ROLE_HELP: Record<SystemRole, string> = {
  "Company Admin": "Whole workspace: users, roles, access, settings, clients and governance",
  "Project Manager": "Runs assigned projects, or every project of an assigned client portfolio",
  "Team Member": "Works on assigned projects: items, tasks, risks and updates",
  Observer: "Read-only view of assigned projects",
  Client: "Client portal only: published progress, reports and the release approval",
};

/* ── Custom workspace roles (defined by a platform Super admin) ── */

/** The areas a workspace role can be given access to. */
export type PermArea = "work" | "plan" | "releases" | "risks" | "decisions" | "reports" | "clients" | "users" | "settings";
export type PermLevel = "none" | "view" | "edit";
export const PERM_AREAS: { id: PermArea; label: string; help: string }[] = [
  { id: "work", label: "Projects and work items", help: "Items, tasks, the work board and requirements" },
  { id: "plan", label: "Plan and roadmap", help: "Strategy, KPIs, milestones and the roadmap" },
  { id: "releases", label: "Releases and demos", help: "Releases, gate requests and client demos" },
  { id: "risks", label: "Risks and issues", help: "The RAID log" },
  { id: "decisions", label: "Decisions", help: "The decision log" },
  { id: "reports", label: "Reports", help: "View: get reports granted to the role. Edit: also change report settings" },
  { id: "clients", label: "Clients and portal", help: "Client accounts and what their portal shows" },
  { id: "users", label: "Users", help: "View: see the user directory. Edit: add users and change their access" },
  { id: "settings", label: "Workspace settings", help: "Workspace name, rules and integrations" },
];
/** What the built-in roles can do, in the same terms. Fixed. */
export const BUILTIN_PERMS: Record<"Company Admin" | "Project Manager" | "Team Member" | "Observer", Record<PermArea, PermLevel>> = {
  "Company Admin": { work: "edit", plan: "edit", releases: "edit", risks: "edit", decisions: "edit", reports: "edit", clients: "edit", users: "edit", settings: "edit" },
  "Project Manager": { work: "edit", plan: "edit", releases: "edit", risks: "edit", decisions: "edit", reports: "view", clients: "view", users: "view", settings: "none" },
  "Team Member": { work: "edit", plan: "view", releases: "view", risks: "edit", decisions: "view", reports: "view", clients: "none", users: "view", settings: "none" },
  Observer: { work: "view", plan: "view", releases: "view", risks: "view", decisions: "view", reports: "view", clients: "none", users: "view", settings: "none" },
};
export type RoleBase = "Project Manager" | "Team Member" | "Observer";
export interface WorkspaceRole {
  id: string;
  name: string;
  description: string;
  /** Built-in role it starts from. Decides project membership and which gates the person can hold. */
  base: RoleBase;
  perms: Record<PermArea, PermLevel>;
  /** Plans that include this role. Empty means every plan. */
  planIds: string[];
  active: boolean;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  password: string; // demo only
  tone: Tone;
  role: SystemRole;
  title: string;
  department: string;
  active: boolean;
  /** Locked by platform support: can't sign in until unlocked. */
  locked?: boolean;
  /** Client users: the one client account they belong to. */
  clientId?: string | null;
  /** Project Managers: client accounts whose projects they manage (client-portfolio assignment). */
  portfolioClientIds?: string[];
  /** A custom role defined by the platform. `role` then holds its base role. */
  customRoleId?: string | null;
  createdAt?: string;
}

export interface Client {
  id: string;
  name: string;
  contactName: string;
  contactEmail: string;
  industry: string;
  accountManagerId: string | null;
  portal: { enabled: boolean; issuedAt: string | null; share?: PortalShare; lastSeen?: string | null };
}

/** A client asks the project team to demonstrate something. The project manager confirms a time or proposes another. */
export type DemoStatus = "Requested" | "New time proposed" | "Scheduled" | "Done" | "Cancelled";
export interface DemoRequest {
  id: string;
  projectId: string;
  /** The client user who asked. */
  requestedBy: string;
  createdAt: string;
  /** What they want to see. */
  scope: string;
  releaseId: string | null;
  itemIds: string[];
  /** Up to three preferred start times, local "YYYY-MM-DDTHH:mm". */
  slots: string[];
  durationMin: number;
  format: "Online" | "On site";
  status: DemoStatus;
  /** Agreed time once scheduled. */
  scheduledAt: string | null;
  /** A time the project manager proposed instead. */
  proposedAt: string | null;
  link: string;
  history: { at: string; by: string; text: string }[];
}

export interface PortalShare {
  demos?: boolean;
  progress: boolean;
  uat: boolean;
  requirements: boolean;
  reports: boolean;
  decisions: boolean;
  requests: boolean;
}

export interface Environment {
  id: string;
  name: string;
  url: string;
  status: "Healthy" | "Degraded" | "Down";
}

export interface Resource {
  id: string;
  kind: "Brief" | "Docs" | "Figma" | "Drive" | "Other";
  label: string;
  url: string;
}

export interface GithubConfig {
  connected: boolean;
  repo: string;
  board: string;
  prefix: string;
  exportPhase: ItemPhase | null; // items reaching this phase become GitHub issues
  labels: string;
  includeAcceptance: boolean;
  lastSync: string | null;
}

export interface Project {
  id: string;
  name: string;
  letter: string;
  tone: Tone;
  clientId: string;
  leadId: string;
  status: "Active" | "On hold" | "Completed";
  description: string;
  vision: string;
  startVersion: string;
  roles: Record<RaciRole, string | null>;
  github: GithubConfig;
  resources: Resource[];
  environments: Environment[];
  createdAt: string;
  /** Used by rule-based report portfolios. */
  department?: string;
  programme?: string;
  type?: string;
  tags?: string[];
  /** Project assignments: user id → role on this project. Company Admins don't need one. */
  members: Record<string, ProjectRole>;
  /** The environment clients test releases in (UAT). */
  uatEnvId?: string;
}

export interface Comment {
  id: string;
  userId: string;
  at: string;
  text: string;
  /** Part of the conversation with the client (shown in the client portal). Otherwise internal. */
  toClient?: boolean;
}

export interface BacklogItem {
  id: string;
  projectId: string;
  code: string;
  type: ItemType;
  title: string;
  description: string;
  acceptance: string[];
  phase: ItemPhase;
  status: ItemStatus;
  priority: Priority;
  releaseId: string | null;
  ownerId: string | null;
  epicId: string | null;
  personaId: string | null;
  kpiId: string | null;
  points: number | null;
  tags: string[];
  dependsOn: string[];
  source: "Client request" | "Internal" | "Copilot";
  blockedSince?: string;
  github: { number: number; state: "open" | "closed" } | null;
  comments: Comment[];
  createdAt: string;
  /** Manual override of computed readiness; undefined means "follow the rule". */
  readyOverride?: boolean;
  /** Requirement validated by the Product Owner and by the client. */
  reqValidation?: Validation;
  /** Acceptance criteria validated by the Product Owner and by the client. */
  acValidation?: Validation;
}

export interface Stamp {
  by: string; // user id, or the client contact's name
  at: string;
}
export interface Validation {
  po?: Stamp;
  client?: Stamp;
}

export interface Evidence {
  url: string;
  note: string;
  by: string;
  at: string;
}

export interface Signoff {
  id: string;
  from: ReleasePhase;
  to: ReleasePhase;
  role: RaciRole;
  userId: string;
  at: string;
  outcome: "Approved" | "Sent back" | "Reopened";
  note: string;
}

export interface Release {
  id: string;
  projectId: string;
  version: string;
  name: string;
  phase: ReleasePhase;
  targetDate: string;
  milestoneId: string | null;
  gate: { requestedAt: string; requestedBy: string } | null; // request to LEAVE the current phase
  evidence: Record<string, Evidence>; // keyed by check id
  signoffs: Signoff[];
  notes: string;
  scope: { frozenAt: string; by: string; itemIds: string[] } | null;
  measurement: { metric: string; value: string; source: string; lesson: string } | null;
  /** When the release entered each phase, and when a gate sent it back. */
  phaseHistory?: { phase: ReleasePhase; enteredAt: string; sendBacks: string[] }[];
  /** Shown to the client in the portal. */
  published?: boolean;
  /** Overrides the project's UAT environment for this release. */
  uatUrl?: string;
}

export interface Kpi {
  id: string;
  projectId: string;
  name: string;
  unit: string;
  current: number;
  target: number;
  direction: "higher" | "lower";
  objectiveId: string | null;
  /** Measured values over time, oldest first. */
  history?: { date: string; value: number }[];
}

export interface Objective {
  id: string;
  projectId: string;
  title: string;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  date: string;
  done: boolean;
  /** The first agreed date; date moves when re-planned. */
  baseline?: string;
  doneAt?: string;
  /** Shown to the client in the portal. */
  published?: boolean;
}

export interface Persona {
  id: string;
  projectId: string;
  name: string;
  role: string;
  goals: string;
  pains: string;
}

export interface Stakeholder {
  id: string;
  projectId: string;
  name: string;
  company: string;
  role: string;
  raci: "Consulted" | "Informed";
  email: string;
}

export interface Decision {
  id: string;
  number: number;
  projectId: string | null;
  title: string;
  rationale: string;
  alternatives: string[];
  decidedBy: string;
  date: string;
  source: "Manual" | "Gate" | "AI" | "Client";
  supersedes: string | null;
  supersededBy: string | null;
  releaseId: string | null;
  itemIds?: string[];
  notified?: string[]; // user ids told about it
  /** Gate decisions: the phase change they caused (from === to when sent back). */
  phase?: { from: string; to: string };
}

export interface Task {
  id: string;
  title: string;
  projectId: string | null;
  assigneeId: string;
  status: TaskStatus;
  priority: Priority;
  due: string;
}

export interface RaidEntry {
  id: string;
  projectId: string;
  type: RaidType;
  title: string;
  severity: Severity;
  probability: Probability;
  status: "Open" | "Mitigating" | "Closed";
  ownerId: string | null;
  mitigation: string;
  raisedAt?: string;
  /** A decision someone must take, with an owner and a due date. */
  decision?: { question: string; ownerId: string | null; due: string } | null;
}

export interface Report {
  id: string;
  projectId: string;
  audience: "Client" | "Leadership" | "Team";
  title: string;
  body: string;
  status: "Draft" | "Sent";
  createdAt: string;
  sentAt: string | null;
  authorId: string;
}

export const RULE_TRIGGERS = [
  "Item enters Blocked",
  "Item sent back a phase",
  "Task goes overdue",
  "Approval waits more than 2 days",
  "KPI falls off target",
  "Release advances a phase",
] as const;
export const RULE_ACTIONS = ["Notify a role", "Create a follow-up task", "Flag in the daily briefing"] as const;
export const RULE_TARGETS = ["Gate owner", "Item owner", "Project Manager", "Company Admin"] as const;

export interface Rule {
  id: string;
  trigger: (typeof RULE_TRIGGERS)[number];
  action: (typeof RULE_ACTIONS)[number];
  target: (typeof RULE_TARGETS)[number];
  enabled: boolean;
}

export interface Integrations {
  github: { connected: boolean; account: string };
  slack: { connected: boolean; channel: string };
  figma: { connected: boolean; team: string };
  ai: { connected: boolean; model: string; used: number; limit: number };
}

export interface Activity {
  id: string;
  at: string;
  actorId: string;
  projectId: string | null;
  text: string;
}

export interface AppState {
  version: number;
  workspace: { name: string };
  currentUserId: string;
  users: User[];
  clients: Client[];
  projects: Project[];
  releases: Release[];
  items: BacklogItem[];
  kpis: Kpi[];
  objectives: Objective[];
  milestones: Milestone[];
  personas: Persona[];
  stakeholders: Stakeholder[];
  decisions: Decision[];
  tasks: Task[];
  raid: RaidEntry[];
  reports: Report[];
  rules: Rule[];
  integrations: Integrations;
  activity: Activity[];
  readNotificationsAt: string | null;
  demos: DemoRequest[];
  /** Custom roles available to this workspace (kept in sync from the platform). */
  customRoles?: WorkspaceRole[];
  /* Reporting */
  portfolios: import("./report-types").Portfolio[];
  reportSettings: import("./report-types").ReportSettings;
  reportTemplates: import("./report-types").ReportTemplate[];
  sentReports: import("./report-types").SentReport[];
  reportSchedules: import("./report-types").Schedule[];
  reportSnapshots: import("./report-types").Snapshot[];
  reportPrefs: Record<string, import("./report-types").ReportPrefs>;
}
