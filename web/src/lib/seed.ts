import { withReporting } from "./report-seed";
import { DEFAULT_REPORT_SETTINGS } from "./report-catalog";
import type { AppState, BacklogItem, ItemPhase, ItemStatus, ItemType, Priority, ProjectRole, RaciRole } from "./types";

/**
 * Demo workspace. Everything on screen is computed from this.
 * Bump SEED_VERSION when you change it so browsers drop their saved copy.
 */
export const SEED_VERSION = 19;

const roles = (r: Partial<Record<RaciRole, string | null>>): Record<RaciRole, string | null> => ({
  "Product Manager": null,
  "Product Owner": null,
  "Tech Lead": null,
  "QA Lead": null,
  "DevOps Lead": null,
  ...r,
});

let n = 0;
const counters: Record<string, number> = {};
type Extra = Partial<BacklogItem>;
function item(projectId: string, prefix: string, type: ItemType, title: string, phase: ItemPhase, status: ItemStatus, priority: Priority, releaseId: string | null, extra: Extra = {}): BacklogItem {
  n += 1;
  counters[prefix] = (counters[prefix] ?? 0) + 1;
  return {
    id: `itm-${n}`,
    projectId,
    code: `${prefix}-${counters[prefix]}`,
    type,
    title,
    description: "",
    acceptance: [],
    phase,
    status,
    priority,
    releaseId,
    ownerId: "u-rana",
    epicId: null,
    personaId: null,
    kpiId: null,
    points: null,
    tags: [],
    dependsOn: [],
    source: "Internal",
    github: null,
    comments: [],
    createdAt: "2026-05-01",
    ...extra,
  };
}

export function createSeed(): AppState {
  return withReporting(withAccess(createBase()));
}

/** Project assignments (user × role × scope) and what each client can see. */
function withAccess(s: AppState): AppState {
  const M: Record<string, Record<string, ProjectRole>> = {
    "p-pnu": { "u-kareem": "Team Member", "u-lina": "Observer", "u-michael": "Observer", "u-nora": "Observer", "u-jane": "Client" },
    "p-cloudgate": { "u-fatima": "Project Manager", "u-kareem": "Team Member", "u-lina": "Team Member", "u-michael": "Observer", "u-nora": "Observer", "u-jane": "Client" },
    "p-go": { "u-fatima": "Project Manager", "u-kareem": "Team Member", "u-lina": "Team Member", "u-carlos": "Client" },
    "p-tasama": { "u-lina": "Project Manager", "u-kareem": "Team Member" },
    "p-mobile": { "u-kareem": "Project Manager", "u-lina": "Team Member" },
    "p-beetline": { "u-kareem": "Project Manager" },
  };
  const projects = s.projects.map((p) => ({ ...p, members: M[p.id] ?? {} }));
  // Clients see only what was published to them. Drafts and internal releases stay hidden.
  const releases = s.releases.map((r) => ({ ...r, published: r.phase !== "Planning" }));
  const milestones = s.milestones.map((m) => ({ ...m, published: true }));
  // Demo requests from clients, at different stages.
  const day = (n: number, hh: string) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.toISOString().slice(0, 10)}T${hh}`; };
  const cgItems = s.items.filter((i) => i.releaseId === "r-cg-090").map((i) => i.id);
  const demos: AppState["demos"] = [
    { id: "dm1", projectId: "p-cloudgate", requestedBy: "u-jane", createdAt: day(-1, "09:30"), scope: "Walk us through the marketplace catalogue and vendor onboarding before we start UAT, so our procurement team knows what to test.", releaseId: "r-cg-090", itemIds: cgItems, slots: [day(2, "10:00"), day(3, "13:00")], durationMin: 60, format: "Online", status: "Requested", scheduledAt: null, proposedAt: null, link: "", history: [{ at: day(-1, "09:30"), by: "u-jane", text: "Requested a demo" }] },
    { id: "dm2", projectId: "p-pnu", requestedBy: "u-jane", createdAt: day(-6, "11:00"), scope: "Show the self-service request flow and the spend dashboard to the faculty deans.", releaseId: "r-pnu-100", itemIds: [], slots: [day(1, "11:00")], durationMin: 90, format: "On site", status: "Scheduled", scheduledAt: day(1, "11:00"), proposedAt: null, link: "", history: [{ at: day(-6, "11:00"), by: "u-jane", text: "Requested a demo" }, { at: day(-5, "15:20"), by: "u-rana", text: "Confirmed for the requested time" }] },
    { id: "dm3", projectId: "p-go", requestedBy: "u-carlos", createdAt: day(-2, "08:15"), scope: "Provisioning connector end to end with a test subscriber.", releaseId: "r-go-100", itemIds: [], slots: [day(1, "09:00"), day(1, "15:00")], durationMin: 30, format: "Online", status: "New time proposed", scheduledAt: null, proposedAt: day(4, "10:30"), link: "", history: [{ at: day(-2, "08:15"), by: "u-carlos", text: "Requested a demo" }, { at: day(-1, "12:00"), by: "u-fatima", text: "Proposed a new time: the sandbox is down until Thursday" }] },
  ];
  return { ...s, projects, releases, milestones, demos };
}

function createBase(): AppState {
  n = 0;
  for (const k of Object.keys(counters)) delete counters[k];

  const pnu = "p-pnu", cg = "p-cloudgate", go = "p-go", ts = "p-tasama", mob = "p-mobile", bt = "p-beetline";
  const ac = (...a: string[]) => ({ acceptance: a });

  const items: BacklogItem[] = [
    // ── PNU Cloud ─────────────────────────────
    item(pnu, "PNU", "Epic", "Self-service provisioning", "Development", "In progress", "Critical", null, { id: "e-pnu-1", description: "Faculties request and manage their own cloud resources without raising a ticket.", kpiId: "k-selfservice" }),
    item(pnu, "PNU", "Epic", "Governance and compliance", "Development", "In progress", "High", null, { id: "e-pnu-2", description: "Everything an NCA ECC auditor needs, recorded as it happens." }),
    item(pnu, "PNU", "Epic", "Observability", "Development", "In progress", "High", null, { id: "e-pnu-3", kpiId: "k-uptime" }),
    // v0.9.0 — released
    item(pnu, "PNU", "Feature", "Multi-cloud usage dashboard", "Ready for UAT", "Done", "High", "r-pnu-090", { epicId: "e-pnu-1", kpiId: "k-selfservice", personaId: "ps-1", github: { number: 12, state: "closed" }, ...ac("Shows spend per faculty for the last 90 days", "Loads in under 2 seconds for 50 faculties") }),
    item(pnu, "PNU", "Feature", "Bilingual Arabic and English interface", "Ready for UAT", "Done", "High", "r-pnu-090", { epicId: "e-pnu-1", github: { number: 14, state: "closed" }, ...ac("Every screen switches language without reload", "Right-to-left layout in Arabic") }),
    item(pnu, "PNU", "Story", "Single sign-on with university directory", "Ready for UAT", "Done", "Critical", "r-pnu-090", { epicId: "e-pnu-2", github: { number: 15, state: "closed" }, ...ac("Staff sign in with their university account", "Leavers lose access within 1 hour") }),
    // v1.0.0 — in progress
    item(pnu, "PNU", "Feature", "Immutable audit trail", "Testing", "In progress", "Critical", "r-pnu-100", { epicId: "e-pnu-2", ownerId: "u-kareem", github: { number: 21, state: "open" }, ...ac("Every admin action is recorded with who, what and when", "Records cannot be edited or deleted from the interface") }),
    item(pnu, "PNU", "Feature", "Cost alerts by department", "Ready for UAT", "Done", "High", "r-pnu-100", { epicId: "e-pnu-1", kpiId: "k-selfservice", personaId: "ps-1", github: { number: 22, state: "closed" }, ...ac("Department head gets an email at 80% of budget") }),
    item(pnu, "PNU", "Feature", "Self-service VM requests", "Ready for UAT", "Done", "High", "r-pnu-100", { epicId: "e-pnu-1", kpiId: "k-selfservice", personaId: "ps-2", source: "Client request", github: { number: 23, state: "closed" }, ...ac("A researcher can request a VM in under 3 minutes", "Requests above 16 vCPU need approval") }),
    item(pnu, "PNU", "Feature", "Incident paging integration", "Testing", "In progress", "High", "r-pnu-100", { epicId: "e-pnu-3", kpiId: "k-incident", ownerId: "u-lina", github: { number: 24, state: "open" }, ...ac("On-call engineer is paged within 1 minute of a P1") }),
    item(pnu, "PNU", "Feature", "Enable write actions", "Development", "Blocked", "Critical", "r-pnu-100", { epicId: "e-pnu-1", blockedSince: "2026-11-18", github: { number: 25, state: "open" }, description: "Let faculty admins start, stop and resize their own VMs.", ...ac("Admins can start, stop and resize VMs they own"), comments: [{ id: "c1", userId: "u-rana", at: "2026-11-18T09:12:00Z", text: "Blocked until NITC security approves the permission model. Raised in RAID." }] }),
    item(pnu, "PNU", "Feature", "Uptime status page", "Development", "In progress", "Medium", "r-pnu-100", { epicId: "e-pnu-3", kpiId: "k-uptime", ownerId: "u-kareem", github: { number: 26, state: "open" } }),
    item(pnu, "PNU", "Bug", "Sign-in loops on Safari", "Testing", "In progress", "High", "r-pnu-100", { epicId: "e-pnu-2", ownerId: "u-lina", github: { number: 31, state: "open" }, ...ac("Sign-in completes on Safari 17 and 18") }),
    item(pnu, "PNU", "Feature", "Quota management per faculty", "Development", "Todo", "Medium", "r-pnu-100", { epicId: "e-pnu-1", source: "Client request", createdAt: "2026-09-01", dependsOn: ["itm-11"] }),
    // later
    ...["Backup policy templates", "Chargeback reports", "Tag governance rules", "Approval workflow for large VMs", "NCA ECC control mapping", "Data residency report"].map((t, i) =>
      item(pnu, "PNU", i === 4 ? "Story" : "Feature", t, i < 2 ? "Design" : "Requirements", "Todo", i < 3 ? "High" : "Medium", i < 4 ? "r-pnu-110" : null, { epicId: i === 4 || i === 5 ? "e-pnu-2" : "e-pnu-1" }),
    ),

    // ── CloudGate Platform ───────────────────
    item(cg, "CG", "Epic", "Marketplace", "Testing", "In progress", "High", null, { id: "e-cg-1", ownerId: "u-fatima" }),
    item(cg, "CG", "Feature", "Marketplace catalogue", "Ready for UAT", "Done", "High", "r-cg-090", { epicId: "e-cg-1", ownerId: "u-fatima", github: { number: 40, state: "closed" }, ...ac("Buyers can filter vendors by category and price") }),
    item(cg, "CG", "Feature", "Vendor onboarding", "Ready for UAT", "Done", "Medium", "r-cg-090", { epicId: "e-cg-1", ownerId: "u-fatima", github: { number: 41, state: "closed" }, ...ac("A vendor completes onboarding in one session") }),
    item(cg, "CG", "Feature", "Billing & Payments", "Development", "In progress", "Critical", "r-cg-100", { ownerId: "u-kareem", github: { number: 52, state: "open" }, ...ac("Supports mada and card payments") }),
    item(cg, "CG", "Feature", "Invoice PDF generation", "Development", "Todo", "High", "r-cg-100", { ownerId: "u-kareem" }),
    item(cg, "CG", "Feature", "Usage metering", "Testing", "In progress", "High", "r-cg-100", { ownerId: "u-kareem", github: { number: 54, state: "open" } }),
    item(cg, "CG", "Story", "Partner API keys", "Requirements", "Todo", "Medium", null, { ownerId: "u-fatima" }),

    // ── GO Telecom ───────────────────────────
    item(go, "GO", "Feature", "GO API Connector", "Development", "In progress", "Critical", "r-go-100", { ownerId: "u-kareem" }),
    item(go, "GO", "Feature", "SIM provisioning sync", "Development", "Todo", "High", "r-go-100", { ownerId: "u-kareem" }),
    item(go, "GO", "Story", "Number porting status feed", "Requirements", "Todo", "Medium", null),

    // ── TASAMA ───────────────────────────────
    item(ts, "TS", "Feature", "AWS Aggregation", "Testing", "In progress", "High", "r-ts-100", { ownerId: "u-lina" }),
    item(ts, "TS", "Feature", "Azure Aggregation", "Development", "In progress", "High", "r-ts-100", { ownerId: "u-lina" }),
    item(ts, "TS", "Feature", "Unified cost explorer", "Design", "Todo", "Medium", null, { ownerId: "u-lina" }),

    // ── Mobile / Beetline ────────────────────
    item(mob, "MOB", "Feature", "Student login", "Design", "In progress", "High", null, { ownerId: "u-kareem" }),
    item(mob, "MOB", "Feature", "Course timetable", "Requirements", "Todo", "Medium", null, { ownerId: "u-kareem" }),
    item(bt, "BT", "Feature", "Order intake form", "Requirements", "Todo", "Medium", null, { ownerId: "u-lina" }),
  ];

  // Requirement indicators: delivered work is validated by the PO and the client; new requirements are at mixed stages.
  const contact: Record<string, string> = { [pnu]: "Jane Smith", [cg]: "Jane Smith", [go]: "GO Telecom", [ts]: "Procurement office", [mob]: "Jane Smith", [bt]: "Operations" };
  const later: ItemPhase[] = ["Development", "Testing", "Ready for UAT"];
  for (const it of items) {
    if (it.type === "Epic") continue;
    const stamp = (by: string, at: string) => ({ by, at });
    if (later.includes(it.phase)) {
      if (!it.description) it.description = `${it.title} for ${it.projectId === pnu ? "university faculties" : "the client's users"}.`;
      it.reqValidation = { po: stamp("u-rana", "2026-09-10"), client: stamp(contact[it.projectId]!, "2026-09-12") };
      if (it.acceptance.length) it.acValidation = { po: stamp("u-rana", "2026-09-10"), client: stamp(contact[it.projectId]!, "2026-09-12") };
    }
  }
  const byTitle = (t: string) => items.find((i) => i.title === t)!;
  Object.assign(byTitle("Backup policy templates"), { description: "Ready-made backup schedules faculties can apply in one click.", acceptance: ["Three templates: daily, weekly, monthly", "Applying a template takes one click"], reqValidation: { po: { by: "u-rana", at: "2026-11-20" }, client: { by: "Jane Smith", at: "2026-11-24" } }, acValidation: { po: { by: "u-rana", at: "2026-11-20" }, client: { by: "Jane Smith", at: "2026-11-24" } } });
  Object.assign(byTitle("Chargeback reports"), { description: "Monthly cost per faculty, ready for finance.", acceptance: ["Export to Excel", "Totals match the billing system"], reqValidation: { po: { by: "u-rana", at: "2026-11-21" }, client: { by: "Jane Smith", at: "2026-11-25" } }, acValidation: { po: { by: "u-rana", at: "2026-11-21" } } });
  Object.assign(byTitle("Tag governance rules"), { description: "Every resource carries owner, faculty and cost-centre tags.", acceptance: ["Untagged resources are flagged within 1 hour"], reqValidation: { po: { by: "u-rana", at: "2026-11-28" } } });
  Object.assign(byTitle("Approval workflow for large VMs"), { description: "Requests above 16 vCPU go to the faculty IT head." });
  Object.assign(byTitle("Partner API keys"), { description: "Partners create and rotate their own API keys.", acceptance: ["Keys can be revoked instantly"], source: "Client request", reqValidation: { client: { by: "Jane Smith", at: "2026-12-02" } } });

  Object.assign(byTitle("Quota management per faculty"), {
    description: "Each faculty gets a vCPU and storage quota, and requests above it need the faculty IT head's approval.",
    comments: [
      { id: "c-q1", userId: "u-jane", at: "2026-09-01T10:12:00Z", text: "Faculties keep running out of storage mid-semester. Can quotas reset each term?", toClient: true },
      { id: "c-q2", userId: "u-fatima", at: "2026-09-02T08:40:00Z", text: "Thanks Jane. Yes, we'll add a per-term reset. It's planned for v1.0 and in development now.", toClient: true },
      { id: "c-q3", userId: "u-kareem", at: "2026-09-02T09:05:00Z", text: "Needs a scheduler job; 2 days." },
    ],
  });
  const scope100 = items.filter((i) => i.releaseId === "r-pnu-100" && i.title !== "Quota management per faculty").map((i) => i.id);
  const scopeCg = items.filter((i) => i.releaseId === "r-cg-090").map((i) => i.id);

  const gh = (repo: string, prefix: string, connected: boolean) => ({
    connected,
    repo,
    board: connected ? `${prefix} Delivery` : "",
    prefix,
    exportPhase: connected ? ("Development" as ItemPhase) : null,
    labels: connected ? `${prefix.toLowerCase()},pmo` : "",
    includeAcceptance: true,
    lastSync: connected ? "2026-12-08T22:00:00Z" : null,
  });

  return {
    version: SEED_VERSION,
    workspace: { name: "Opex PMO" },
    currentUserId: "u-rana",
    portfolios: [],
    reportSettings: DEFAULT_REPORT_SETTINGS,
    reportTemplates: [],
    sentReports: [],
    reportSchedules: [],
    reportSnapshots: [],
    reportPrefs: {},
    readNotificationsAt: null,
    demos: [],
    users: [
      { id: "u-rana", name: "John Doe", email: "john@opex.com.sa", password: "demo1234", tone: "purple", role: "Company Admin", title: "Head of PMO", department: "PMO", active: true, createdAt: "2026-01-05" },
      { id: "u-ahmed", name: "Sara Adams", email: "sara.adams@opex.com.sa", password: "demo1234", tone: "orange", role: "Company Admin", title: "Delivery director", department: "Engineering", active: true, createdAt: "2026-01-05" },
      { id: "u-fatima", name: "Layla Ahmed", email: "layla@opex.com.sa", password: "demo1234", tone: "pink", role: "Project Manager", title: "Client delivery lead", department: "Delivery", active: true, portfolioClientIds: ["c-nitc", "c-go"], createdAt: "2026-01-12" },
      { id: "u-kareem", name: "Raj Kumar", email: "raj@opex.com.sa", password: "demo1234", tone: "blue", role: "Project Manager", title: "Engineering manager", department: "Engineering", active: true, createdAt: "2026-01-20" },
      { id: "u-lina", name: "Emily Clark", email: "emily@opex.com.sa", password: "demo1234", tone: "green", role: "Team Member", title: "QA lead", department: "Quality", active: true, createdAt: "2026-02-02" },
      { id: "u-michael", name: "Michael Brown", email: "michael@opex.com.sa", password: "demo1234", tone: "gray", role: "Observer", title: "Finance partner", department: "Finance", active: true, createdAt: "2026-06-15" },
      { id: "u-nora", name: "Nora Patel", email: "nora@opex.com.sa", password: "demo1234", tone: "blue", role: "Observer", customRoleId: "wr-analyst", title: "PMO analyst", department: "PMO", active: true, createdAt: "2026-11-21" },
      { id: "u-jane", name: "Jane Smith", email: "jane.smith@nitc.example", password: "demo1234", tone: "yellow", role: "Client", title: "Programme director, NITC", department: "NITC", active: true, clientId: "c-nitc", createdAt: "2026-06-01" },
      { id: "u-carlos", name: "Carlos Diaz", email: "carlos@gotelecom.example", password: "demo1234", tone: "red", role: "Client", title: "Integration manager, GO Telecom", department: "GO Telecom", active: true, clientId: "c-go", createdAt: "2026-09-10" },
    ],
    clients: [
      { id: "c-nitc", name: "NITC / PNU", contactName: "Jane Smith", contactEmail: "jane.smith@nitc.example", industry: "Government", accountManagerId: "u-fatima", portal: { enabled: true, issuedAt: "2026-06-01", lastSeen: "2026-12-08T10:20:00Z", share: { progress: true, uat: true, requirements: true, reports: true, decisions: true, requests: true } } },
      { id: "c-go", name: "GO Telecom", contactName: "Carlos Diaz", contactEmail: "carlos@gotelecom.example", industry: "Telecom", accountManagerId: "u-fatima", portal: { enabled: true, issuedAt: "2026-09-10", share: { progress: true, uat: true, requirements: true, reports: true, decisions: false, requests: true } } },
      { id: "c-tasama", name: "TASAMA", contactName: "Procurement office", contactEmail: "pmo@tasama.example", industry: "Technology", accountManagerId: "u-rana", portal: { enabled: false, issuedAt: null } },
      { id: "c-yotta", name: "Yotta", contactName: "Delivery team", contactEmail: "delivery@yotta.example", industry: "Education", accountManagerId: null, portal: { enabled: false, issuedAt: null } },
      { id: "c-beetline", name: "Beetline", contactName: "Operations", contactEmail: "ops@beetline.example", industry: "Logistics", accountManagerId: null, portal: { enabled: false, issuedAt: null } },
      { id: "c-donatella", name: "Donatella", contactName: "", contactEmail: "", industry: "Retail", accountManagerId: null, portal: { enabled: false, issuedAt: null } },
    ],
    projects: [
      {
        id: pnu, name: "PNU Cloud", letter: "P", tone: "purple", clientId: "c-nitc", leadId: "u-rana", status: "Active", createdAt: "2026-01-10", startVersion: "0.9.0",
        description: "Self-service private cloud for Princess Nourah University faculties and research groups.",
        vision: "Every faculty and research group at PNU gets the computing it needs in minutes, not weeks, with spend and compliance visible to the university at all times.",
        members: {},
        roles: roles({ "Product Manager": "u-rana", "Product Owner": "u-rana", "Tech Lead": "u-rana", "QA Lead": "u-rana", "DevOps Lead": "u-rana" }),
        github: gh("opex/pnu-cloud", "PNU", true),
        resources: [
          { id: "rs1", kind: "Brief", label: "Project brief and scope", url: "https://docs.example.com/pnu-cloud/brief" },
          { id: "rs2", kind: "Docs", label: "Business requirements (BRD v2)", url: "https://docs.example.com/pnu-cloud/brd" },
          { id: "rs3", kind: "Figma", label: "Self-service portal designs", url: "https://figma.com/file/pnu-cloud" },
        ],
        environments: [
          { id: "e1", name: "Staging", url: "https://staging.pnu-cloud.example", status: "Healthy" },
          { id: "e2", name: "Production", url: "https://pnu-cloud.example", status: "Degraded" },
          { id: "e4", name: "UAT", url: "https://uat.pnu-cloud.example", status: "Healthy" },
        ],
        uatEnvId: "e4",
      },
      {
        id: cg, name: "CloudGate Platform", letter: "C", tone: "blue", clientId: "c-nitc", leadId: "u-fatima", status: "Active", createdAt: "2026-03-02", startVersion: "0.9.0",
        description: "Cloud marketplace and billing gateway for government entities.",
        vision: "Government entities buy approved cloud services in one place, with billing they can audit.",
        members: {},
        roles: roles({ "Product Manager": "u-rana", "Product Owner": "u-fatima", "Tech Lead": "u-kareem", "QA Lead": "u-lina", "DevOps Lead": "u-ahmed" }),
        github: gh("opex/cloudgate", "CG", true),
        resources: [{ id: "rs4", kind: "Brief", label: "CloudGate overview", url: "https://docs.example.com/cloudgate" }],
        environments: [{ id: "e3", name: "Staging", url: "https://staging.cloudgate.example", status: "Healthy" }],
        uatEnvId: "e3",
      },
      {
        id: go, name: "GO Telecom Integration", letter: "G", tone: "orange", clientId: "c-go", leadId: "u-rana", status: "Active", createdAt: "2026-02-14", startVersion: "1.0.0",
        description: "Connects GO Telecom provisioning systems to the customer portal.", vision: "",
        members: {},
        roles: roles({ "Product Manager": "u-rana", "Product Owner": "u-fatima", "Tech Lead": "u-kareem", "QA Lead": "u-lina" }),
        github: gh("", "GO", false), resources: [], environments: [],
      },
      {
        id: ts, name: "TASAMA Multi-Cloud", letter: "T", tone: "green", clientId: "c-tasama", leadId: "u-lina", status: "Active", createdAt: "2026-04-01", startVersion: "1.0.0",
        description: "One view of spend and usage across AWS, Azure and local providers.", vision: "",
        members: {},
        roles: roles({ "Product Manager": "u-lina", "Product Owner": "u-lina", "Tech Lead": "u-kareem", "QA Lead": "u-rana", "DevOps Lead": "u-ahmed" }),
        github: gh("", "TS", false), resources: [], environments: [],
      },
      {
        id: mob, name: "PNU Mobile App", letter: "M", tone: "yellow", clientId: "c-yotta", leadId: "u-kareem", status: "Active", createdAt: "2026-08-20", startVersion: "0.1.0",
        description: "Student companion app.", vision: "",
        members: {},
        roles: roles({ "Product Manager": "u-kareem", "Tech Lead": "u-kareem" }),
        github: gh("", "MOB", false), resources: [], environments: [],
      },
      {
        id: bt, name: "Beetline System", letter: "B", tone: "gray", clientId: "c-beetline", leadId: "u-lina", status: "On hold", createdAt: "2026-07-01", startVersion: "1.0.0",
        description: "Order and dispatch system.", vision: "",
        members: {},
        roles: roles({}), github: gh("", "BT", false), resources: [], environments: [],
      },
    ],
    releases: [
      {
        id: "r-pnu-090", projectId: pnu, version: "0.9.0", name: "Pilot", phase: "Post-Release", targetDate: "2026-05-31", milestoneId: "m1", gate: null, evidence: {},
        signoffs: [
          { id: "s1", from: "UAT", to: "Pre-Release", role: "Product Manager", userId: "u-rana", at: "2026-05-20T10:00:00Z", outcome: "Approved", note: "Client signed UAT on 19 May." },
          { id: "s2", from: "Released", to: "Post-Release", role: "DevOps Lead", userId: "u-rana", at: "2026-05-31T16:00:00Z", outcome: "Approved", note: "" },
        ],
        notes: "Pilot for three faculties: usage dashboard, bilingual interface and university sign-on.",
        scope: { frozenAt: "2026-04-10", by: "u-rana", itemIds: ["itm-4", "itm-5", "itm-6"] },
        measurement: { metric: "Faculties onboarded", value: "3 of 3", source: "Usage dashboard", lesson: "Arabic-first onboarding halved support tickets." },
      },
      {
        id: "r-pnu-100", projectId: pnu, version: "1.0.0", name: "Core Platform", phase: "In Progress", targetDate: "2026-09-30", milestoneId: "m2",
        gate: { requestedAt: "2026-09-17", requestedBy: "u-kareem" }, evidence: {},
        signoffs: [{ id: "s3", from: "Planning", to: "In Progress", role: "Product Owner", userId: "u-fatima", at: "2026-06-10T09:00:00Z", outcome: "Approved", note: "Scope agreed with NITC." }],
        notes: "", scope: { frozenAt: "2026-08-20", by: "u-rana", itemIds: scope100 }, measurement: null,
      },
      { id: "r-pnu-110", projectId: pnu, version: "1.1.0", name: "Governance", phase: "Planning", targetDate: "2027-03-31", milestoneId: null, gate: null, evidence: {}, signoffs: [], notes: "", scope: null, measurement: null },
      {
        id: "r-cg-090", projectId: cg, version: "0.9.0", name: "Marketplace Beta", phase: "UAT", targetDate: "2026-12-20", milestoneId: "m4",
        gate: { requestedAt: "2026-12-04", requestedBy: "u-lina" },
        evidence: { "test-report": { url: "https://docs.example.com/cloudgate/sit-report-0.9", note: "System test: 142 cases run, 142 passed, 0 open defects", by: "u-lina", at: "2026-11-28T11:40:00Z" } },
        signoffs: [{ id: "s4", from: "Testing", to: "UAT", role: "QA Lead", userId: "u-lina", at: "2026-11-28T12:00:00Z", outcome: "Approved", note: "SIT passed, 0 open defects." }],
        notes: "First public version of the marketplace. Government entities can browse the approved service catalogue, compare offers and onboard new vendors.", scope: { frozenAt: "2026-10-15", by: "u-fatima", itemIds: scopeCg }, measurement: null,
      },
      { id: "r-cg-100", projectId: cg, version: "1.0.0", name: "Billing", phase: "In Progress", targetDate: "2027-01-31", milestoneId: "m5", gate: null, evidence: {}, signoffs: [], notes: "", scope: null, measurement: null },
      { id: "r-go-100", projectId: go, version: "1.0.0", name: "Connector", phase: "In Progress", targetDate: "2026-06-30", milestoneId: "m6", gate: null, evidence: {}, signoffs: [], notes: "", scope: null, measurement: null },
      { id: "r-ts-100", projectId: ts, version: "1.0.0", name: "Aggregation", phase: "Testing", targetDate: "2026-08-15", milestoneId: "m7", gate: null, evidence: {}, signoffs: [], notes: "", scope: null, measurement: null },
    ],
    items,
    objectives: [
      { id: "o1", projectId: pnu, title: "Faculties provision their own resources" },
      { id: "o2", projectId: pnu, title: "Run a dependable service" },
      { id: "o3", projectId: pnu, title: "Resolve incidents fast" },
      { id: "o4", projectId: pnu, title: "Pass the NCA ECC audit" },
      { id: "o5", projectId: pnu, title: "Reach 10,000 active users" },
      { id: "o6", projectId: cg, title: "Onboard approved vendors" },
    ],
    kpis: [
      { id: "k-selfservice", projectId: pnu, name: "Self-service adoption", unit: "%", current: 20, target: 80, direction: "higher", objectiveId: "o1", history: [{ date: "2026-07-01", value: 5 }, { date: "2026-08-01", value: 8 }, { date: "2026-09-01", value: 12 }, { date: "2026-10-01", value: 15 }, { date: "2026-11-01", value: 18 }, { date: "2026-12-01", value: 20 }] },
      { id: "k-uptime", projectId: pnu, name: "Service uptime", unit: "%", current: 99.5, target: 99.9, direction: "higher", objectiveId: "o2", history: [{ date: "2026-07-01", value: 99.1 }, { date: "2026-08-01", value: 99.2 }, { date: "2026-09-01", value: 99.4 }, { date: "2026-10-01", value: 99.3 }, { date: "2026-11-01", value: 99.5 }, { date: "2026-12-01", value: 99.5 }] },
      { id: "k-incident", projectId: pnu, name: "Incident response time", unit: "min", current: 45, target: 15, direction: "lower", objectiveId: "o3", history: [{ date: "2026-07-01", value: 70 }, { date: "2026-08-01", value: 62 }, { date: "2026-09-01", value: 58 }, { date: "2026-10-01", value: 50 }, { date: "2026-11-01", value: 48 }, { date: "2026-12-01", value: 45 }] },
      { id: "k-cg-vendors", projectId: cg, name: "Vendors live", unit: "", current: 6, target: 20, direction: "higher", objectiveId: "o6", history: [{ date: "2026-07-01", value: 2 }, { date: "2026-08-01", value: 3 }, { date: "2026-09-01", value: 3 }, { date: "2026-10-01", value: 4 }, { date: "2026-11-01", value: 5 }, { date: "2026-12-01", value: 6 }] },
    ],
    milestones: [
      { id: "m1", projectId: pnu, title: "Pilot live", date: "2026-05-31", done: true },
      { id: "m2", projectId: pnu, title: "Core Platform live", date: "2026-09-30", done: false },
      { id: "m3", projectId: pnu, title: "NCA ECC audit", date: "2027-02-15", done: false },
      { id: "m4", projectId: cg, title: "Marketplace beta", date: "2026-12-20", done: false },
      { id: "m5", projectId: cg, title: "Billing go-live", date: "2027-01-31", done: false },
      { id: "m6", projectId: go, title: "Connector live", date: "2026-06-30", done: false },
      { id: "m7", projectId: ts, title: "Aggregation GA", date: "2027-02-15", done: false },
    ],
    personas: [
      { id: "ps-1", projectId: pnu, name: "Faculty IT admin", role: "Runs IT for one faculty", goals: "Give researchers what they need fast; stay within budget.", pains: "Every request is a ticket to central IT that takes weeks." },
      { id: "ps-2", projectId: pnu, name: "Researcher", role: "Principal investigator", goals: "Get GPUs for a study this week.", pains: "Doesn't know who to ask or what it costs." },
      { id: "ps-3", projectId: cg, name: "Government buyer", role: "Procurement officer", goals: "Buy approved services with an audit trail.", pains: "Vendor quotes arrive in five formats." },
    ],
    stakeholders: [
      { id: "sh1", projectId: pnu, name: "Jane Smith", company: "NITC", role: "Client sponsor", raci: "Consulted", email: "jane.smith@nitc.example" },
      { id: "sh2", projectId: pnu, name: "PNU Security Office", company: "PNU", role: "Security approver", raci: "Consulted", email: "security@pnu.example" },
      { id: "sh3", projectId: cg, name: "Finance steering group", company: "NITC", role: "Budget owner", raci: "Informed", email: "finance@nitc.example" },
    ],
    decisions: [
      { id: "d1", number: 1, projectId: pnu, title: "Use university single sign-on instead of local accounts", rationale: "Leavers must lose access the same day; local accounts can't guarantee it.", alternatives: ["Local accounts with MFA", "Azure AD B2C"], decidedBy: "u-rana", date: "2026-03-02", source: "Manual", supersedes: null, supersededBy: null, releaseId: "r-pnu-090", itemIds: ["itm-6"], notified: ["u-ahmed", "u-kareem", "u-fatima"] },
      { id: "d2", number: 2, projectId: pnu, title: "Release v1.0.0 approved to leave Planning", rationale: "Scope agreed with NITC; every item has acceptance criteria.", alternatives: [], decidedBy: "u-fatima", date: "2026-06-10", source: "Gate", supersedes: null, supersededBy: null, releaseId: "r-pnu-100", phase: { from: "Planning", to: "In Progress" } },
      { id: "d3", number: 3, projectId: pnu, title: "Defer quota management to v1.1.0", rationale: "Protect the September date.", alternatives: ["Ship a read-only quota view in 1.0.0"], decidedBy: "u-rana", date: "2026-08-18", source: "Manual", supersedes: null, supersededBy: "d4", releaseId: "r-pnu-100", notified: ["u-fatima", "u-kareem"] },
      { id: "d4", number: 4, projectId: pnu, title: "Bring quota management back into v1.0.0", rationale: "NITC made it a condition of UAT sign-off in the 1 September steering meeting.", alternatives: ["Hold the line and ship in 1.1.0", "Manual quota spreadsheet for 3 months"], decidedBy: "u-fatima", date: "2026-09-01", source: "Manual", supersedes: "d3", supersededBy: null, releaseId: "r-pnu-100" },
      { id: "d5", number: 5, projectId: cg, title: "Launch with mada before card payments", rationale: "90% of government buyers pay with mada; card certification takes 8 more weeks.", alternatives: ["Wait for both", "Cards only"], decidedBy: "u-fatima", date: "2026-10-02", source: "Manual", supersedes: null, supersededBy: null, releaseId: "r-cg-100" },
    ],
    tasks: [
      { id: "t1", title: "Re-plan Immutable audit trail", projectId: pnu, assigneeId: "u-rana", status: "Pending", priority: "High", due: "2026-11-24" },
      { id: "t2", title: "Chase GO API Connector dates", projectId: go, assigneeId: "u-rana", status: "Pending", priority: "High", due: "2026-11-30" },
      { id: "t3", title: "Close Core Platform milestone", projectId: pnu, assigneeId: "u-rana", status: "Pending", priority: "Medium", due: "2026-12-01" },
      { id: "t4", title: "Review v1.0.0 Testing gate", projectId: pnu, assigneeId: "u-rana", status: "In progress", priority: "Critical", due: "2026-12-02" },
      { id: "t5", title: "Get NITC security sign-off for write actions", projectId: pnu, assigneeId: "u-rana", status: "Pending", priority: "Critical", due: "2026-12-03" },
      { id: "t6", title: "Assign QA and DevOps Leads on PNU Cloud", projectId: pnu, assigneeId: "u-rana", status: "Pending", priority: "High", due: "2026-12-07" },
      { id: "t7", title: "Send weekly update to NITC", projectId: pnu, assigneeId: "u-rana", status: "Pending", priority: "Medium", due: "2026-12-14" },
      { id: "t8", title: "Collect CloudGate UAT sign-off from NITC", projectId: cg, assigneeId: "u-fatima", status: "In progress", priority: "High", due: "2026-12-12" },
      { id: "t9", title: "Load-test usage metering", projectId: cg, assigneeId: "u-kareem", status: "Pending", priority: "Medium", due: "2026-12-15" },
      { id: "t10", title: "Regression pass on Safari", projectId: pnu, assigneeId: "u-lina", status: "In progress", priority: "High", due: "2026-12-10" },
    ],
    raid: [
      { id: "rd1", projectId: pnu, type: "Risk", title: "NITC security hasn't approved the write-action permission model", severity: "High", probability: "Likely", status: "Open", ownerId: "u-rana", mitigation: "Security review booked; fallback is read-only launch." },
      { id: "rd2", projectId: pnu, type: "Issue", title: "Production uptime below 99.5% this month", severity: "Medium", probability: "Possible", status: "Mitigating", ownerId: "u-kareem", mitigation: "Status page and paging in v1.0.0." },
      { id: "rd3", projectId: pnu, type: "Assumption", title: "Faculties keep their current budget codes", severity: "Low", probability: "Unlikely", status: "Open", ownerId: "u-fatima", mitigation: "" },
      { id: "rd4", projectId: cg, type: "Risk", title: "Card payment certification may slip", severity: "High", probability: "Possible", status: "Open", ownerId: "u-fatima", mitigation: "Launch on mada first (decision #5)." },
      { id: "rd5", projectId: go, type: "Dependency", title: "GO Telecom sandbox access", severity: "Critical", probability: "Likely", status: "Open", ownerId: "u-rana", mitigation: "Escalated to GO account director." },
    ],
    reports: [
      {
        id: "rep1", projectId: pnu, audience: "Client", title: "PNU Cloud — weekly update, 30 Nov 2026", status: "Sent", createdAt: "2026-11-30", sentAt: "2026-11-30", authorId: "u-rana",
        body: "v1.0.0 Core Platform is 61 days past its 30 Sep target. 2 of 8 release items are ready for UAT. The main blocker is write actions, waiting on NITC security approval.\n\nAsk: a security review slot this week.",
      },
    ],
    rules: [
      { id: "ru1", trigger: "Approval waits more than 2 days", action: "Notify a role", target: "Gate owner", enabled: true },
      { id: "ru2", trigger: "Item enters Blocked", action: "Flag in the daily briefing", target: "Project Manager", enabled: false },
      { id: "ru3", trigger: "Task goes overdue", action: "Notify a role", target: "Item owner", enabled: false },
    ],
    integrations: {
      github: { connected: true, account: "opex" },
      slack: { connected: false, channel: "" },
      figma: { connected: false, team: "" },
      ai: { connected: true, model: "Obelion AI", used: 1240, limit: 5000 },
    },
    activity: [
      { id: "a1", at: "2026-12-08T22:00:00Z", actorId: "u-ahmed", projectId: pnu, text: "synced 9 items with GitHub opex/pnu-cloud" },
      { id: "a2", at: "2026-12-04T10:12:00Z", actorId: "u-lina", projectId: cg, text: "requested approval to leave UAT for CloudGate v0.9.0" },
      { id: "a3", at: "2026-11-18T08:40:00Z", actorId: "u-rana", projectId: pnu, text: "marked “Enable write actions” as blocked" },
      { id: "a4", at: "2026-09-17T13:05:00Z", actorId: "u-kareem", projectId: pnu, text: "requested approval to leave In Progress for PNU Cloud v1.0.0" },
      { id: "a5", at: "2026-09-01T11:00:00Z", actorId: "u-fatima", projectId: pnu, text: "recorded decision #4, superseding #3" },
    ],
  };
}
