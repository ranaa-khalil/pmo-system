/** Platform admin (super-admin console) data. Separate from a tenant's workspace data. */

export const LIMIT_KEYS = ["users", "projects", "clients", "releases", "backlogItems", "aiCalls", "storageGb", "portals"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
/** null = unlimited. Never store 999999. */
export type Limits = Record<LimitKey, number | null>;

export const LIMIT_LABEL: Record<LimitKey, string> = {
  users: "Members",
  projects: "Projects",
  clients: "Clients",
  releases: "Releases",
  backlogItems: "Backlog items",
  aiCalls: "AI calls / month",
  storageGb: "Storage (GB)",
  portals: "Client portals",
};

export const FEATURE_KEYS = ["clientPortal", "copilot", "github", "automations", "api", "whiteLabel"] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export const FEATURE_LABEL: Record<FeatureKey, { label: string; hint: string }> = {
  clientPortal: { label: "Client portal", hint: "Clients sign in to follow progress, sign off UAT and validate requirements" },
  copilot: { label: "Copilot", hint: "AI briefing, answers and proposals" },
  github: { label: "GitHub sync", hint: "Two-way sync of items with GitHub issues" },
  automations: { label: "Automations", hint: "Rules, digests and scheduled scans" },
  api: { label: "API access", hint: "API keys for integrations" },
  whiteLabel: { label: "White label", hint: "Hide “Powered by Obelion”, custom app name and logo" },
};

export type PlanVisibility = "Public" | "Hidden" | "Legacy";
export interface Plan {
  id: string;
  name: string;
  description: string;
  monthly: number; // 0 = free
  yearly: number;
  limits: Limits;
  features: Record<FeatureKey, boolean>;
  visibility: PlanVisibility;
  archived: boolean;
}

export type TenantStatus = "Active" | "Trial" | "Suspended" | "Cancelled";
export type BillingCycle = "Monthly" | "Yearly";

export interface Tenant {
  id: string;
  name: string;
  slug: string; // subdomain
  status: TenantStatus;
  statusReason?: string;
  planId: string;
  cycle: BillingCycle;
  renewalDate: string | null;
  trialEndsAt: string | null;
  /** Billing happens outside the system; these are references only. */
  billingRef: string;
  billingNotes: string;
  createdAt: string;
  lastActiveAt: string;
  usage: Record<LimitKey, number>;
  limitOverrides: Partial<Limits>;
  featureOverrides: Partial<Record<FeatureKey, boolean>>;
  branding: { appName: string; color: string; hidePoweredBy: boolean; logo: string | null };
  integrations: { githubOrg: string | null; aiProvider: string; aiModel: string; emailFrom: string };
  /** The demo workspace whose real data is in the main store. */
  demo?: boolean;
}

export type MemberRole = "Company Admin" | "Project Manager" | "Team Member" | "Observer" | "Client";
export const MEMBER_ROLES: MemberRole[] = ["Company Admin", "Project Manager", "Team Member", "Observer", "Client"];
export type MemberStatus = "Active" | "Invited" | "Locked" | "Deactivated";
export interface TenantUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  lastActiveAt: string | null;
}

export type ApiScope = "read" | "write" | "admin";
export interface ApiKey {
  id: string;
  tenantId: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type BuiltinAdminRole = "Super admin" | "Support" | "Billing";
/** A built-in role name, or the id of a custom admin role. */
export type AdminRole = BuiltinAdminRole | (string & {});
export interface CustomAdminRole {
  id: string;
  name: string;
  description: string;
  perms: ("tenants" | "billing" | "plans" | "support" | "users" | "admins" | "settings")[];
  createdAt: string;
}
export interface PlatformAdmin {
  id: string;
  name: string;
  email: string;
  password: string; // demo only
  role: AdminRole;
  status: "Active" | "Invited" | "Deactivated";
  lastActiveAt: string | null;
}

export interface AuditEntry {
  id: string;
  at: string; // ISO datetime
  actorId: string; // admin id or "system"
  tenantId: string | null;
  action: string; // short verb phrase, e.g. "Suspended tenant"
  detail: string;
  before?: string;
  after?: string;
  reason?: string;
}

export interface SupportSession {
  adminId: string;
  tenantId: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
}

export interface PlatformSettings {
  defaultPlanId: string;
  trialDays: number;
  currency: string;
  emailFromName: string;
  emailFrom: string;
  aiEnabled: boolean;
  aiProvider: string;
  aiModel: string;
  announcement: { on: boolean; text: string; tone: "blue" | "orange" | "red" };
  supportMinutes: number;
}

export interface ReportingPlatform {
  widgets: Record<string, { version: string; released: boolean; updatedAt: string }>;
  systemTemplates: import("./report-types").ReportTemplate[];
  defaults: { thresholds: import("./report-types").Thresholds; pdf: { pageSize: "A4" | "Letter"; orientation: "landscape" | "portrait"; cover: boolean } };
  /** Report types (system template ids) each plan includes. */
  packaging: Record<string, string[]>;
}

export interface AdminState {
  version: number;
  plans: Plan[];
  tenants: Tenant[];
  users: TenantUser[];
  apiKeys: ApiKey[];
  admins: PlatformAdmin[];
  /** Workspace roles a Super admin added on top of the built-in ones. */
  workspaceRoles: import("./types").WorkspaceRole[];
  adminRoles: CustomAdminRole[];
  audit: AuditEntry[];
  settings: PlatformSettings;
  support: SupportSession | null;
  reporting: ReportingPlatform;
}
