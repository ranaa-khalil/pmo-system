import type { AdminState, ApiKey, AuditEntry, Limits, Plan, Tenant, TenantUser } from "./admin-types";
import { toISO, todayISO } from "./dates";
import { SYSTEM_TEMPLATES, WIDGETS } from "./report-catalog";
import { SYSTEM_THRESHOLDS } from "./reporting";

export const ADMIN_SEED_VERSION = 8;

/** Dates relative to today so trials, renewals and "last active" stay meaningful. */
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return toISO(d);
};
const at = (n: number, h = 10, m = 0) => `${day(n)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;

const L = (users: number | null, projects: number | null, clients: number | null, releases: number | null, backlogItems: number | null, aiCalls: number | null, storageGb: number | null, portals: number | null): Limits => ({ users, projects, clients, releases, backlogItems, aiCalls, storageGb, portals });
const F = (clientPortal: boolean, copilot: boolean, github: boolean, automations: boolean, api: boolean, whiteLabel: boolean) => ({ clientPortal, copilot, github, automations, api, whiteLabel });

const plans: Plan[] = [
  { id: "pl-free", name: "Free", description: "Core PMO features for small teams", monthly: 0, yearly: 0, limits: L(7, 5, 2, 20, 500, 100, 1, 0), features: F(false, true, false, false, false, false), visibility: "Public", archived: false },
  { id: "pl-team", name: "Team", description: "Advanced planning for growing teams", monthly: 12, yearly: 120, limits: L(25, 10, 15, 100, 5000, 2000, 20, 5), features: F(true, true, true, false, false, false), visibility: "Public", archived: false },
  { id: "pl-business", name: "Business", description: "Portfolio management for established organisations", monthly: 25, yearly: 250, limits: L(100, null, null, null, null, 20000, 200, 50), features: F(true, true, true, true, true, false), visibility: "Public", archived: false },
  { id: "pl-enterprise", name: "Enterprise", description: "Unlimited, with white label and priority support", monthly: 99, yearly: 990, limits: L(null, null, null, null, null, 100000, null, null), features: F(true, true, true, true, true, true), visibility: "Public", archived: false },
  { id: "pl-starter", name: "Starter 2025", description: "Retired plan kept for existing customers", monthly: 8, yearly: 80, limits: L(10, 5, 5, 50, 2000, 500, 5, 1), features: F(true, true, false, false, false, false), visibility: "Legacy", archived: false },
];

const brand = (appName: string, color: string) => ({ appName, color, hidePoweredBy: false, logo: null });
const integ = (githubOrg: string | null) => ({ githubOrg, aiProvider: "Platform default", aiModel: "Platform default", emailFrom: "Platform default" });
const U = (users: number, projects: number, clients: number, releases: number, backlogItems: number, aiCalls: number, storageGb: number, portals: number) => ({ users, projects, clients, releases, backlogItems, aiCalls, storageGb, portals });

const tenants: Tenant[] = [
  { id: "t-opex", name: "Opex PMO", slug: "opex", status: "Active", planId: "pl-enterprise", cycle: "Yearly", renewalDate: day(276), trialEndsAt: null, billingRef: "Contract OPX-2026-014", billingNotes: "Invoiced yearly by finance. PO 45021 covers Sep 2026 – Sep 2027.", createdAt: "2026-09-16", lastActiveAt: day(0), usage: U(5, 3, 2, 7, 32, 1241, 3.2, 2), limitOverrides: {}, featureOverrides: {}, branding: { appName: "Opex PMO", color: "#00463c", hidePoweredBy: true, logo: null }, integrations: integ("opex-sa"), demo: true },
  { id: "t-ghn", name: "Gulf Health Network", slug: "ghn", status: "Active", planId: "pl-business", cycle: "Yearly", renewalDate: day(48), trialEndsAt: null, billingRef: "PO 7781-GHN", billingNotes: "Renewal quote sent to procurement.", createdAt: "2026-03-02", lastActiveAt: day(0), usage: U(92, 14, 6, 41, 1380, 17400, 61, 6), limitOverrides: {}, featureOverrides: {}, branding: brand("GHN Delivery", "#0b6fd0"), integrations: integ("ghn-digital") },
  { id: "t-riyadh", name: "Riyadh Municipality PMO", slug: "rmpmo", status: "Active", planId: "pl-enterprise", cycle: "Yearly", renewalDate: day(190), trialEndsAt: null, billingRef: "Contract RM-PMO-2026", billingNotes: "", createdAt: "2026-01-20", lastActiveAt: day(-1), usage: U(214, 38, 12, 96, 4210, 52100, 140, 12), limitOverrides: {}, featureOverrides: {}, branding: { appName: "RM PMO", color: "#1f6f43", hidePoweredBy: true, logo: null }, integrations: { githubOrg: null, aiProvider: "Azure OpenAI", aiModel: "gpt-4.1", emailFrom: "pmo@rm.gov.sa" } },
  { id: "t-nahdi", name: "Nahdi Logistics", slug: "nahdi", status: "Active", planId: "pl-business", cycle: "Monthly", renewalDate: day(12), trialEndsAt: null, billingRef: "Bank transfer, monthly", billingNotes: "Pays on the 26th.", createdAt: "2026-05-11", lastActiveAt: day(-2), usage: U(41, 9, 4, 18, 620, 6100, 22, 3), limitOverrides: {}, featureOverrides: {}, branding: brand("Nahdi PMO", "#b4532a"), integrations: integ("nahdi-log") },
  { id: "t-noor", name: "Al Noor Schools", slug: "alnoor", status: "Active", planId: "pl-team", cycle: "Yearly", renewalDate: day(95), trialEndsAt: null, billingRef: "Invoice AN-2026-03", billingNotes: "", createdAt: "2026-04-03", lastActiveAt: day(-1), usage: U(19, 9, 3, 22, 410, 1520, 6, 2), limitOverrides: {}, featureOverrides: {}, branding: brand("Al Noor Projects", "#6b3fa0"), integrations: integ(null) },
  { id: "t-northwind", name: "Northwind Ventures", slug: "northwind", status: "Trial", planId: "pl-team", cycle: "Monthly", renewalDate: null, trialEndsAt: day(5), billingRef: "", billingNotes: "Trial from the Riyadh Tech Week demo.", createdAt: day(-9), lastActiveAt: day(0), usage: U(6, 2, 1, 2, 38, 210, 0.4, 0), limitOverrides: {}, featureOverrides: {}, branding: brand("Northwind Ventures", "#0790a8"), integrations: integ(null) },
  { id: "t-sahab", name: "Sahab Digital", slug: "sahab", status: "Active", planId: "pl-free", cycle: "Monthly", renewalDate: null, trialEndsAt: null, billingRef: "", billingNotes: "", createdAt: "2026-06-21", lastActiveAt: day(-41), usage: U(3, 2, 1, 3, 54, 12, 0.2, 0), limitOverrides: {}, featureOverrides: {}, branding: brand("Sahab Digital", "#10201c"), integrations: integ(null) },
  { id: "t-masar", name: "Masar Consulting", slug: "masar", status: "Suspended", statusReason: "Contract paused by the customer until budget approval.", planId: "pl-team", cycle: "Yearly", renewalDate: day(30), trialEndsAt: null, billingRef: "Contract MSR-01", billingNotes: "Paused, not cancelled. Expect a decision in January.", createdAt: "2026-02-14", lastActiveAt: day(-22), usage: U(14, 6, 5, 11, 290, 0, 4, 1), limitOverrides: { aiCalls: 4000 }, featureOverrides: {}, branding: brand("Masar", "#3d4b47"), integrations: integ(null) },
  { id: "t-qimma", name: "Qimma Retail", slug: "qimma", status: "Cancelled", statusReason: "Moved to an in-house tool.", planId: "pl-starter", cycle: "Monthly", renewalDate: null, trialEndsAt: null, billingRef: "", billingNotes: "Data export sent 2 Nov.", createdAt: "2025-11-08", lastActiveAt: day(-63), usage: U(8, 4, 2, 9, 180, 0, 2, 0), limitOverrides: {}, featureOverrides: {}, branding: brand("Qimma PMO", "#ff6f59"), integrations: integ(null) },
];

const names: Record<string, [string, string, TenantUser["role"]][]> = {
  "t-opex": [["John Doe", "john@opex.com.sa", "Company Admin"], ["Sara Adams", "sara.adams@opex.com.sa", "Company Admin"], ["Layla Ahmed", "layla@opex.com.sa", "Team Member"], ["Raj Kumar", "raj@opex.com.sa", "Team Member"], ["Emily Clark", "emily@opex.com.sa", "Team Member"]],
  "t-ghn": [["Dr. Helen Ross", "helen.ross@ghn.sa", "Company Admin"], ["Leo Martin", "l.martin@ghn.sa", "Company Admin"], ["Zoe Turner", "z.turner@ghn.sa", "Team Member"], ["Ryan Cooper", "r.cooper@ghn.sa", "Team Member"]],
  "t-riyadh": [["Eng. Paul Walker", "p.walker@rm.gov.sa", "Company Admin"], ["Nina Patel", "n.patel@rm.gov.sa", "Company Admin"], ["Ben Carter", "b.carter@rm.gov.sa", "Team Member"]],
  "t-nahdi": [["Daniel Scott", "daniel@nahdi-log.com", "Company Admin"], ["Kate Miller", "kate@nahdi-log.com", "Company Admin"], ["Tom Harris", "tom@nahdi-log.com", "Team Member"]],
  "t-noor": [["Mike Johnson", "mike@alnoor.edu.sa", "Company Admin"], ["Chris Lee", "chris@alnoor.edu.sa", "Team Member"]],
  "t-northwind": [["Sam Wilson", "sam@northwind.vc", "Company Admin"], ["Anna White", "anna@northwind.vc", "Team Member"]],
  "t-sahab": [["Ethan Hall", "ethan@sahab.io", "Company Admin"]],
  "t-masar": [["Lucy Green", "lucy@masar.sa", "Company Admin"], ["Grace Kim", "grace@masar.sa", "Company Admin"]],
  "t-qimma": [["Mark Taylor", "mark@qimma.sa", "Company Admin"]],
};
const users: TenantUser[] = [];
Object.entries(names).forEach(([tid, list]) => {
  const t = tenants.find((x) => x.id === tid)!;
  list.forEach(([name, email, role], i) =>
    users.push({
      id: `tu-${tid.slice(2)}-${i}`,
      tenantId: tid,
      name,
      email,
      role,
      status: t.status === "Cancelled" ? "Deactivated" : tid === "t-nahdi" && i === 2 ? "Locked" : "Active",
      lastActiveAt: t.status === "Cancelled" ? t.lastActiveAt : i === 0 ? t.lastActiveAt : day(-1 - i * 3),
    }),
  );
});

const apiKeys: ApiKey[] = [
  { id: "k1", tenantId: "t-riyadh", name: "Power BI export", prefix: "obk_live_7Qf2", scopes: ["read"], createdBy: "a-sami", createdAt: "2026-02-03", expiresAt: day(80), lastUsedAt: at(0, 6, 15), revokedAt: null },
  { id: "k2", tenantId: "t-riyadh", name: "ServiceNow sync", prefix: "obk_live_c81K", scopes: ["read", "write"], createdBy: "a-sami", createdAt: "2026-04-18", expiresAt: null, lastUsedAt: at(-1, 23, 40), revokedAt: null },
  { id: "k3", tenantId: "t-ghn", name: "Data warehouse", prefix: "obk_live_Zp90", scopes: ["read"], createdBy: "a-sami", createdAt: "2026-06-30", expiresAt: day(200), lastUsedAt: at(-3, 2, 0), revokedAt: null },
  { id: "k4", tenantId: "t-opex", name: "Jira migration (old)", prefix: "obk_live_m3Lr", scopes: ["read", "write"], createdBy: "a-sami", createdAt: "2026-09-20", expiresAt: null, lastUsedAt: "2026-10-02T10:00:00", revokedAt: "2026-10-05T09:00:00" },
];

const audit: AuditEntry[] = [
  { id: "au1", at: at(0, 9, 12), actorId: "a-noura", tenantId: "t-ghn", action: "Support access", detail: "Opened Gulf Health Network for 1 hour", reason: "Ticket #4412: report export shows blank chart" },
  { id: "au2", at: at(-1, 16, 40), actorId: "a-omar", tenantId: "t-nahdi", action: "Changed billing cycle", detail: "Billing cycle", before: "Yearly", after: "Monthly", reason: "Customer request, email 11 Dec" },
  { id: "au3", at: at(-2, 11, 5), actorId: "a-sami", tenantId: "t-masar", action: "Suspended tenant", detail: "Masar Consulting", before: "Active", after: "Suspended", reason: "Contract paused by the customer until budget approval." },
  { id: "au4", at: at(-2, 10, 0), actorId: "a-sami", tenantId: "t-masar", action: "Changed limit", detail: "AI calls / month", before: "2,000", after: "4,000", reason: "Goodwill during onboarding" },
  { id: "au5", at: at(-9, 14, 20), actorId: "a-sami", tenantId: "t-northwind", action: "Created tenant", detail: "Northwind Ventures on Team (trial, 14 days)" },
  { id: "au6", at: at(-12, 12, 0), actorId: "a-omar", tenantId: null, action: "Edited plan", detail: "Business", before: "22 SAR / month", after: "25 SAR / month", reason: "2027 price list" },
  { id: "au7", at: at(-20, 15, 30), actorId: "a-sami", tenantId: "t-riyadh", action: "Created API key", detail: "ServiceNow sync (read, write)" },
  { id: "au8", at: at(-40, 9, 0), actorId: "a-sami", tenantId: "t-qimma", action: "Cancelled tenant", detail: "Qimma Retail", before: "Active", after: "Cancelled", reason: "Moved to an in-house tool." },
];

export function createAdminSeed(): AdminState {
  return {
    version: ADMIN_SEED_VERSION,
    plans,
    tenants,
    users,
    apiKeys,
    admins: [
      { id: "a-sami", name: "Alex Morgan", email: "admin@obelion.ai", password: "demo1234", role: "Super admin", status: "Active", lastActiveAt: todayISO() },
      { id: "a-noura", name: "Priya Shah", email: "priya@obelion.ai", password: "demo1234", role: "Support", status: "Active", lastActiveAt: todayISO() },
      { id: "a-omar", name: "David Chen", email: "david@obelion.ai", password: "demo1234", role: "Billing", status: "Active", lastActiveAt: day(-1) },
      { id: "a-yara", name: "Olivia Brown", email: "olivia@obelion.ai", password: "demo1234", role: "Support", status: "Deactivated", lastActiveAt: "2026-10-02T09:00:00Z" },
    ],
    workspaceRoles: [
      {
        id: "wr-analyst", name: "PMO Analyst", base: "Observer", active: true, createdAt: "2026-11-20",
        description: "Watches delivery across projects, keeps the risk and decision logs, and runs reports.",
        perms: { work: "view", plan: "view", releases: "view", risks: "edit", decisions: "edit", reports: "edit", clients: "view", users: "view", settings: "none" },
        planIds: ["pl-business", "pl-enterprise"],
      },
      {
        id: "wr-csm", name: "Client Success Manager", base: "Team Member", active: true, createdAt: "2026-12-02",
        description: "Looks after client accounts and their portal, follows releases and demos.",
        perms: { work: "view", plan: "view", releases: "edit", risks: "view", decisions: "view", reports: "view", clients: "edit", users: "view", settings: "none" },
        planIds: [],
      },
    ],
    adminRoles: [
      { id: "ar-cs", name: "Customer success", description: "Helps tenants day to day: opens workspaces for support and manages their users.", perms: ["support", "users"], createdAt: "2026-11-15" },
    ],
    audit,
    settings: {
      defaultPlanId: "pl-team",
      trialDays: 14,
      currency: "SAR",
      emailFromName: "Obelion PMO",
      emailFrom: "no-reply@obelion.ai",
      aiEnabled: true,
      aiProvider: "Anthropic",
      aiModel: "Claude Sonnet",
      announcement: { on: false, text: "Scheduled maintenance on Friday 19 Dec, 23:00–23:30 (Riyadh time). Obelion will be read-only during this window.", tone: "blue" },
      supportMinutes: 60,
    },
    support: null,
    reporting: {
      widgets: Object.fromEntries(WIDGETS.map((w) => [w.id, { version: ["table.exceptions", "chart.heatmap"].includes(w.id) ? "1.2" : w.id === "table.decisions" ? "0.9" : "1.0", released: w.id !== "table.decisions", updatedAt: w.id === "table.exceptions" ? "2026-12-02" : "2026-11-10" }])),
      systemTemplates: SYSTEM_TEMPLATES,
      defaults: { thresholds: SYSTEM_THRESHOLDS, pdf: { pageSize: "A4", orientation: "landscape", cover: true } },
      packaging: {
        "pl-free": ["sys-status", "sys-kpi"],
        "pl-starter": ["sys-status", "sys-kpi", "sys-client"],
        "pl-team": ["sys-status", "sys-kpi", "sys-client", "sys-exceptions", "sys-readiness"],
        "pl-business": ["sys-status", "sys-kpi", "sys-client", "sys-exceptions", "sys-readiness", "sys-gates"],
        "pl-enterprise": SYSTEM_TEMPLATES.map((t) => t.id),
      },
    },
  };
}
