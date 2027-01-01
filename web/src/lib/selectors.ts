import { daysBetween, todayISO } from "./dates";
import {
  GATE_KEEPER,
  ITEM_PHASES,
  RACI_ROLES,
  RELEASE_PHASES,
  SEVERITIES,
  PROBABILITIES,
  type AppState,
  type ProjectRole,
  type BacklogItem,
  type Kpi,
  type Milestone,
  type Project,
  type RaciRole,
  type Release,
  type ReleasePhase,
  type Task,
  BUILTIN_PERMS,
  type PermArea,
  type PermLevel,
  type User,
  type WorkspaceRole,
} from "./types";

/**
 * Every number and status the UI shows is computed here from one copy of
 * the data, so screens can't disagree.
 */

export const byId = <T extends { id: string }>(list: T[], id: string | null | undefined) => (id ? list.find((x) => x.id === id) : undefined);

/* ── Releases ─────────────────────────────────── */

export const releaseIdx = (p: ReleasePhase) => RELEASE_PHASES.indexOf(p);
export const isShipped = (r: Release | undefined) => !!r && releaseIdx(r.phase) >= releaseIdx("Released");

export function nextReleasePhase(p: ReleasePhase): ReleasePhase | null {
  const i = releaseIdx(p);
  return i < RELEASE_PHASES.length - 1 ? RELEASE_PHASES[i + 1]! : null;
}

export function releaseDaysLate(r: Release, today = todayISO()): number {
  if (isShipped(r)) return 0;
  return Math.max(0, daysBetween(r.targetDate, today));
}

export function nextRelease(s: AppState, projectId: string): Release | undefined {
  return s.releases.filter((r) => r.projectId === projectId && !isShipped(r)).sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
}

export const releaseItems = (s: AppState, r: Release) => s.items.filter((i) => i.releaseId === r.id);

/** Next SemVer for a project: minor bump of the highest version. */
export function nextVersion(s: AppState, projectId: string, kind: "minor" | "patch" | "major" = "minor"): string {
  const p = byId(s.projects, projectId);
  const versions = s.releases.filter((r) => r.projectId === projectId).map((r) => r.version.split(".").map(Number));
  if (!versions.length) return p?.startVersion ?? "1.0.0";
  versions.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);
  const [ma, mi, pa] = versions[versions.length - 1]!;
  if (kind === "major") return `${ma! + 1}.0.0`;
  if (kind === "patch") return `${ma}.${mi}.${pa! + 1}`;
  return `${ma}.${mi! + 1}.0`;
}

/* ── Gate readiness: checked from data, or from attached evidence ── */

export interface GateCheck {
  id: string;
  label: string;
  kind: "auto" | "evidence";
  passed: boolean;
  detail: string;
}

/* ── Requirement indicators ── */

/** Ready when it has a description, at least one acceptance criterion and an owner, unless overridden. */
export function readinessAuto(i: BacklogItem): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!i.description.trim()) missing.push("description");
  if (i.acceptance.length === 0) missing.push("acceptance criteria");
  if (!i.ownerId) missing.push("owner");
  return { ready: missing.length === 0, missing };
}
export function isReady(i: BacklogItem): boolean {
  return i.readyOverride ?? readinessAuto(i).ready;
}
/** Validated means both the Product Owner and the client have signed it off. */
export function isValidated(v?: { po?: unknown; client?: unknown }): boolean {
  return !!v?.po && !!v?.client;
}
export function validationLabel(v?: { po?: unknown; client?: unknown }): string {
  if (isValidated(v)) return "Validated";
  if (v?.po) return "PO ✓ · client pending";
  if (v?.client) return "Client ✓ · PO pending";
  return "Not validated";
}
export function requirementGaps(items: BacklogItem[]) {
  return {
    notReady: items.filter((i) => !isReady(i)),
    reqNot: items.filter((i) => !isValidated(i.reqValidation)),
    acNot: items.filter((i) => !isValidated(i.acValidation)),
  };
}

export function gateChecks(s: AppState, r: Release): GateCheck[] {
  const items = releaseItems(s, r).filter((i) => i.type !== "Epic");
  const ev = (id: string, label: string): GateCheck => {
    const e = r.evidence[id];
    return { id, label, kind: "evidence", passed: !!e, detail: e ? `${e.note || "Evidence attached"}` : "Attach a link to the evidence" };
  };
  const notIn = (phases: string[]) => items.filter((i) => !phases.includes(i.phase));
  switch (r.phase) {
    case "Planning": {
      const noAc = items.filter((i) => i.acceptance.length === 0);
      return [
        { id: "items", label: "The release has items in it", kind: "auto", passed: items.length > 0, detail: `${items.length} items` },
        { id: "ac", label: "Every item has acceptance criteria", kind: "auto", passed: items.length > 0 && noAc.length === 0, detail: noAc.length ? `${noAc.length} without criteria` : "All items have criteria" },
        (() => {
          const g = requirementGaps(items);
          const bad = new Set([...g.notReady, ...g.reqNot, ...g.acNot].map((i) => i.id)).size;
          return { id: "req", label: "All requirements ready and validated", kind: "auto" as const, passed: items.length > 0 && bad === 0, detail: bad ? `${g.notReady.length} not ready · ${g.reqNot.length} requirement${g.reqNot.length === 1 ? "" : "s"} and ${g.acNot.length} criteria set${g.acNot.length === 1 ? "" : "s"} not validated` : "Ready, and validated by the PO and the client" };
        })(),
        { id: "milestone", label: "Linked to a milestone", kind: "auto", passed: !!r.milestoneId, detail: r.milestoneId ? byId(s.milestones, r.milestoneId)?.title ?? "" : "No milestone linked" },
        { id: "scope", label: "Scope frozen and agreed with the client", kind: "auto", passed: !!r.scope, detail: r.scope ? `Frozen ${r.scope.frozenAt}` : "Freeze the scope first" },
      ];
    }
    case "In Progress": {
      const behind = notIn(["Testing", "Ready for UAT"]);
      const blocked = items.filter((i) => i.status === "Blocked");
      return [
        { id: "phase", label: "Every item has reached Testing", kind: "auto", passed: behind.length === 0, detail: behind.length ? `${behind.length} still before Testing` : "All items in Testing or later" },
        { id: "blocked", label: "No blocked items", kind: "auto", passed: blocked.length === 0, detail: blocked.length ? blocked.map((b) => b.title).join(", ") : "Nothing blocked" },
      ];
    }
    case "Testing": {
      const notReady = notIn(["Ready for UAT"]);
      const bugs = items.filter((i) => i.type === "Bug" && i.phase !== "Ready for UAT");
      return [
        { id: "ready", label: "Every item is Ready for UAT", kind: "auto", passed: notReady.length === 0, detail: notReady.length ? `${notReady.length} not ready` : "All ready" },
        { id: "bugs", label: "No open bugs in the release", kind: "auto", passed: bugs.length === 0, detail: bugs.length ? `${bugs.length} open` : "None open" },
        ev("test-report", "System test report attached"),
      ];
    }
    case "UAT": {
      const d = scopeDiff(s, r);
      return [
        { id: "scope", label: "Delivered scope matches what was agreed", kind: "auto", passed: !!r.scope && d.added.length === 0 && d.removed.length === 0, detail: !r.scope ? "Scope never frozen" : d.added.length || d.removed.length ? `${d.added.length} added, ${d.removed.length} dropped since ${r.scope.frozenAt}` : "No changes since freeze" },
        clientApprovers(s, r.projectId).length
          ? { id: "uat-signoff", label: "Client approved the release in the client portal", kind: "auto", passed: !!r.evidence["uat-signoff"], detail: r.evidence["uat-signoff"]?.note ?? `Waiting for ${clientApprovers(s, r.projectId).map((u) => u.name).join(" or ")}` }
          : ev("uat-signoff", "Client UAT sign-off attached (no client user on this project)"),
      ];
    }
    case "Pre-Release":
      return [
        { id: "notes", label: "Release notes written", kind: "auto", passed: r.notes.trim().length >= 20, detail: r.notes.trim() ? "Written" : "No notes yet" },
        ev("deploy-plan", "Deployment and rollback plan attached"),
      ];
    case "Released":
      return [{ id: "measure", label: "Post-release measurement recorded", kind: "auto", passed: !!r.measurement, detail: r.measurement ? `${r.measurement.metric}: ${r.measurement.value}` : "Record one number and its source" }];
    default:
      return [];
  }
}

export function gateKeeper(s: AppState, r: Release): { role: RaciRole; userId: string | null } | null {
  const role = GATE_KEEPER[r.phase];
  if (!role) return null;
  return { role, userId: byId(s.projects, r.projectId)?.roles[role] ?? null };
}

/* ── Scope snapshot: what was agreed vs what's in the release now ── */

export function scopeDiff(s: AppState, r: Release) {
  const now = releaseItems(s, r).filter((i) => i.type !== "Epic").map((i) => i.id);
  const agreed = r.scope?.itemIds ?? [];
  return {
    agreed,
    added: now.filter((id) => !agreed.includes(id)),
    removed: agreed.filter((id) => !now.includes(id)),
  };
}

/* ── Items ────────────────────────────────────── */

export const itemPhaseIdx = (i: BacklogItem) => ITEM_PHASES.indexOf(i.phase);

/** Done = its release has shipped. */
export const isItemDone = (s: AppState, i: BacklogItem) => isShipped(byId(s.releases, i.releaseId));

export function itemTarget(s: AppState, i: BacklogItem): string | null {
  return byId(s.releases, i.releaseId)?.targetDate ?? null;
}

export function isItemOverdue(s: AppState, i: BacklogItem, today = todayISO()): boolean {
  if (i.type === "Epic" || i.phase === "Ready for UAT" || isItemDone(s, i)) return false;
  const t = itemTarget(s, i);
  return !!t && t < today;
}

/** Item status shown to people: the release phase once the release has taken over. */
export function itemStage(s: AppState, i: BacklogItem): string {
  const r = byId(s.releases, i.releaseId);
  if (r && i.phase === "Ready for UAT" && isShipped(r)) return `Shipped in v${r.version}`;
  if (r && i.phase === "Ready for UAT" && releaseIdx(r.phase) >= releaseIdx("UAT")) return `In UAT · v${r.version}`;
  return i.phase;
}

/* ── KPIs ─────────────────────────────────────── */

export const kpiOnTarget = (k: Kpi) => (k.direction === "higher" ? k.current >= k.target : k.current <= k.target);

export function kpiProgress(k: Kpi): number {
  if (k.direction === "higher") return k.target === 0 ? 1 : Math.min(1, Math.max(0, k.current / k.target));
  return k.current === 0 ? 1 : Math.min(1, Math.max(0, k.target / k.current));
}

export function kpiGapLabel(k: Kpi): string {
  if (kpiOnTarget(k)) return "On target";
  if (k.direction === "lower") {
    const x = k.current / k.target;
    return x >= 1.95 ? `${Math.round(x * 10) / 10}× over target` : `${fmtNum(k.current - k.target)} ${k.unit} over`;
  }
  if (k.unit === "%" && k.target > 90) return `${fmtNum(k.target - k.current)} pts below`;
  return `${Math.round(kpiProgress(k) * 100)}% of target`;
}

export const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));
export const fmtKpi = (v: number, unit: string) => (unit === "%" ? `${fmtNum(v)}%` : unit ? `${fmtNum(v)} ${unit}` : fmtNum(v));

/* ── Milestones ───────────────────────────────── */

export type MilestoneState = "Done" | "Missed" | "Due soon" | "On track";
export function milestoneState(m: Milestone, today = todayISO()): MilestoneState {
  if (m.done) return "Done";
  if (m.date < today) return "Missed";
  if (daysBetween(today, m.date) <= 14) return "Due soon";
  return "On track";
}

/* ── Separation of duties ─────────────────────── */

/** The Tech Lead builds the work; if they also hold QA or DevOps they sign off their own build. */
export function selfApprovalRoles(p: Project): RaciRole[] {
  const tech = p.roles["Tech Lead"];
  if (!tech) return [];
  return (["QA Lead", "DevOps Lead"] as RaciRole[]).filter((r) => p.roles[r] === tech);
}
export const rolesHeldBy = (p: Project, userId: string) => RACI_ROLES.filter((r) => p.roles[r] === userId);

/* ── Traceability ─────────────────────────────── */

export function traceability(s: AppState, projectId: string) {
  const objectives = s.objectives.filter((o) => o.projectId === projectId);
  const kpis = s.kpis.filter((k) => k.projectId === projectId);
  const items = s.items.filter((i) => i.projectId === projectId && i.type !== "Epic");
  const releases = s.releases.filter((r) => r.projectId === projectId);
  const milestones = s.milestones.filter((m) => m.projectId === projectId);
  return {
    objectives,
    kpis,
    items,
    releases,
    milestones,
    objectivesNoKpi: objectives.filter((o) => !kpis.some((k) => k.objectiveId === o.id)),
    kpisNoItems: kpis.filter((k) => !s.items.some((i) => i.kpiId === k.id || (i.epicId && byId(s.items, i.epicId)?.kpiId === k.id))),
    itemsNoKpi: items.filter((i) => !i.kpiId && !(i.epicId && byId(s.items, i.epicId)?.kpiId)),
    itemsNoRelease: items.filter((i) => !i.releaseId),
    releasesNoMilestone: releases.filter((r) => !r.milestoneId),
    itemsNoCriteria: items.filter((i) => i.acceptance.length === 0),
  };
}

/* ── Project summary ──────────────────────────── */

export function projectStats(s: AppState, projectId: string, today = todayISO()) {
  const items = s.items.filter((i) => i.projectId === projectId && i.type !== "Epic");
  const done = items.filter((i) => isItemDone(s, i)).length;
  const overdue = items.filter((i) => isItemOverdue(s, i, today));
  const blocked = items.filter((i) => i.status === "Blocked");
  const kpis = s.kpis.filter((k) => k.projectId === projectId);
  const gates = s.releases.filter((r) => r.projectId === projectId && r.gate);
  const oldestGate = [...gates].sort((a, b) => a.gate!.requestedAt.localeCompare(b.gate!.requestedAt))[0];
  const openRaid = s.raid.filter((r) => r.projectId === projectId && r.status !== "Closed");
  const project = byId(s.projects, projectId);
  const assigned = project ? RACI_ROLES.filter((r) => project.roles[r]).length : 0;
  const t = traceability(s, projectId);
  const parts = [
    items.length ? 1 - overdue.length / items.length : 1,
    items.length ? 1 - blocked.length / items.length : 1,
    kpis.length ? kpis.filter(kpiOnTarget).length / kpis.length : 1,
    assigned / RACI_ROLES.length,
  ];
  return {
    total: items.length,
    done,
    donePct: items.length ? Math.round((done / items.length) * 100) : 0,
    overdue,
    blocked,
    kpis,
    kpisOnTarget: kpis.filter(kpiOnTarget).length,
    objectives: t.objectives,
    objectivesNoKpi: t.objectivesNoKpi.length,
    oldestGate,
    openRaid,
    assigned,
    health: Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100),
  };
}

export function healthTone(h: number) {
  return h >= 75 ? "green" : h >= 50 ? "yellow" : "red";
}

/* ── Needs you ────────────────────────────────── */

export type NeedKind = "Approval" | "Demo" | "Blocked" | "Overdue";
export interface Need {
  key: string;
  kind: NeedKind;
  title: string;
  subtitle: string;
  projectId: string;
  since: string;
  sortDays: number;
  href: string;
  releaseId?: string;
  itemId?: string;
  ready?: boolean;
}

export function needsYou(s: AppState, userId: string, today = todayISO()): Need[] {
  const out: Need[] = [];
  // Demo requests waiting for the project's manager.
  for (const d of s.demos ?? []) {
    if (d.status !== "Requested") continue;
    const p = s.projects.find((x) => x.id === d.projectId);
    if (!p || !canManage(projectAccess(s, userId, p))) continue;
    if (projectAccess(s, userId, p) === "Company Admin" && p.leadId !== userId && Object.values(p.members ?? {}).includes("Project Manager")) continue;
    const who = s.users.find((u) => u.id === d.requestedBy)?.name ?? "The client";
    const days = daysBetween(d.createdAt.slice(0, 10), today);
    out.push({ key: `demo-${d.id}`, kind: "Demo", title: `Demo requested by ${who}`, subtitle: `${d.durationMin} min · ${d.format} · ${d.slots.length} preferred time${d.slots.length === 1 ? "" : "s"}`, projectId: d.projectId, since: days ? `Waiting ${days} day${days === 1 ? "" : "s"}` : "Today", sortDays: days + 5_000, href: `/projects/${d.projectId}?tab=releases&view=demos&demo=${d.id}` });
  }
  for (const r of s.releases) {
    if (!r.gate) continue;
    const k = gateKeeper(s, r);
    if (!k || k.userId !== userId) continue;
    const d = daysBetween(r.gate.requestedAt, today);
    const checks = gateChecks(s, r);
    const failing = checks.filter((c) => !c.passed).length;
    const to = nextReleasePhase(r.phase);
    const blocked = approvalBlock(s, r, userId);
    out.push({
      key: `gate-${r.id}`,
      kind: "Approval",
      title: `v${r.version} ${r.name}: ${r.phase} → ${to}`,
      subtitle: blocked ? `You hold the ${k.role} role but can't approve: ${blocked.charAt(0).toLowerCase()}${blocked.slice(1)}` : failing ? `You approve as ${k.role} · ${failing} of ${checks.length} checks not met` : `You approve as ${k.role} · all checks met`,
      projectId: r.projectId,
      since: `Waiting ${d} days`,
      sortDays: d + 10_000,
      href: `/projects/${r.projectId}?tab=releases&release=${r.id}`,
      releaseId: r.id,
      ready: failing === 0 && !blocked,
    });
  }
  const mine = (i: BacklogItem) => i.ownerId === userId || byId(s.projects, i.projectId)?.leadId === userId;
  for (const i of s.items) {
    if (!mine(i) || i.type === "Epic") continue;
    if (i.status === "Blocked") {
      const d = i.blockedSince ? daysBetween(i.blockedSince, today) : 0;
      out.push({ key: `blk-${i.id}`, kind: "Blocked", title: i.title, subtitle: `${i.code} · ${i.phase}`, projectId: i.projectId, since: i.blockedSince ? `Blocked ${d} days` : "Blocked", sortDays: d + 5_000, href: `/projects/${i.projectId}?tab=backlog&item=${i.id}`, itemId: i.id });
    } else if (isItemOverdue(s, i, today)) {
      const t = itemTarget(s, i)!;
      const d = daysBetween(t, today);
      out.push({ key: `od-${i.id}`, kind: "Overdue", title: i.title, subtitle: `${i.code} · ${i.phase} · in v${byId(s.releases, i.releaseId)?.version}`, projectId: i.projectId, since: `${d} days past target`, sortDays: d, href: `/projects/${i.projectId}?tab=backlog&item=${i.id}`, itemId: i.id });
    }
  }
  return out.sort((a, b) => b.sortDays - a.sortDays);
}

/* ── Drift radar: late releases and the cause ── */

export function driftRadar(s: AppState, today = todayISO()) {
  return s.releases
    .filter((r) => releaseDaysLate(r, today) > 0)
    .map((r) => {
      const items = releaseItems(s, r);
      const blocked = items.filter((i) => i.status === "Blocked");
      const behind = items.filter((i) => i.type !== "Epic" && i.phase !== "Ready for UAT");
      const k = gateKeeper(s, r);
      const cause = blocked.length
        ? `Blocked: ${blocked.map((b) => b.title).join(", ")}`
        : r.gate
          ? `Gate waiting ${daysBetween(r.gate.requestedAt, today)} days on ${k?.role}`
          : behind.length
            ? `${behind.length} items not ready`
            : "Waiting to request the next gate";
      return { release: r, days: releaseDaysLate(r, today), cause };
    })
    .sort((a, b) => b.days - a.days);
}

/* ── RAID heatmap ─────────────────────────────── */

export function raidScore(sev: string, prob: string) {
  return (SEVERITIES.indexOf(sev as never) + 1) * (PROBABILITIES.indexOf(prob as never) + 1);
}

/* ── Workload ─────────────────────────────────── */

export function workload(s: AppState, userId: string, today = todayISO()) {
  const items = s.items.filter((i) => i.ownerId === userId && i.type !== "Epic" && !isItemDone(s, i) && i.status !== "Done");
  const tasks = s.tasks.filter((t) => t.assigneeId === userId && t.status !== "Done");
  const roles = s.projects.flatMap((p) => rolesHeldBy(p, userId).map((r) => ({ project: p, role: r })));
  return { items, tasks, overdue: tasks.filter((t) => t.due < today).length + items.filter((i) => isItemOverdue(s, i, today)).length, roles, load: items.length + tasks.length };
}

/* ── Tasks ────────────────────────────────────── */

export const isTaskOverdue = (t: Task, today = todayISO()) => t.status !== "Done" && t.due < today;

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

/** Who hears about a new decision: project lead, gate role holders and anyone owning work on the project, minus the person recording it. */
export function decisionAudience(s: AppState, projectId: string | null): string[] {
  const proj = byId(s.projects, projectId);
  if (!proj) return [];
  const owners = s.items.filter((i) => i.projectId === proj.id && i.ownerId).map((i) => i.ownerId!);
  return [...new Set([proj.leadId, ...Object.values(proj.roles), ...owners].filter((x): x is string => !!x && x !== s.currentUserId && !!byId(s.users, x)))];
}

/* ── Access control (v3.2): user × role × scope ── */

/** Company Admins manage the workspace: users, settings, clients, report access. */
export const isWorkspaceAdmin = (role: string | undefined) => role === "Company Admin";

export type Access = "Company Admin" | ProjectRole;

/** Someone's effective role on one project, or null when they have no access. Company membership alone grants nothing. */
export function projectAccess(s: Pick<AppState, "users"> & Partial<Pick<AppState, "customRoles">>, userId: string, p: Project): Access | null {
  const u = s.users.find((x) => x.id === userId);
  if (!u || !u.active) return null;
  if (u.role === "Company Admin") return "Company Admin";
  const m = p.members?.[userId];
  if (u.role === "Client") return m === "Client" && p.clientId === u.clientId ? "Client" : null;
  if (m) return m;
  if (u.role === "Project Manager" && u.portfolioClientIds?.includes(p.clientId)) return "Project Manager";
  return null;
}
/** Can run the project: plan, gates, membership, publication. */
export const canManage = (a: Access | null) => a === "Company Admin" || a === "Project Manager";
/** Can change project work (items, tasks, risks). Observers and clients can't. */
export const canContribute = (a: Access | null) => canManage(a) || a === "Team Member";
export const accessLabel = (a: Access | null) => (a === null ? "No access" : a);

/* ── Custom roles: area permissions on top of the built-in roles ── */

const RANK: Record<PermLevel, number> = { none: 0, view: 1, edit: 2 };
export const atLeast = (l: PermLevel, need: PermLevel) => RANK[l] >= RANK[need];
/** The active custom role a user holds, if their workspace's plan includes it. */
export function customRoleOf(s: Pick<AppState, "customRoles">, u: Pick<User, "customRoleId"> | undefined): WorkspaceRole | undefined {
  if (!u?.customRoleId) return undefined;
  return s.customRoles?.find((r) => r.id === u.customRoleId && r.active);
}
/** The role name to show for someone: their custom role, or their built-in one. */
export function roleLabel(s: Pick<AppState, "customRoles">, u: Pick<User, "role" | "customRoleId"> | undefined): string {
  return customRoleOf(s, u)?.name ?? u?.role ?? "";
}
/** Workspace-wide access to an area (navigation, users, clients, settings, reports). */
export function areaLevel(s: Pick<AppState, "users" | "customRoles">, userId: string, area: PermArea): PermLevel {
  const u = s.users.find((x) => x.id === userId);
  if (!u || !u.active || u.role === "Client") return "none";
  const cr = customRoleOf(s, u);
  if (cr) return cr.perms[area];
  return BUILTIN_PERMS[u.role][area];
}
export const can = (s: Pick<AppState, "users" | "customRoles">, userId: string, area: PermArea, need: PermLevel = "edit") => atLeast(areaLevel(s, userId, area), need);
/**
 * Access to an area on one project. Built-in roles keep their rules (contributors edit, Observers read).
 * A custom role applies where the person holds their default role on the project; a different
 * role set for that project uses that role's rules instead.
 */
export function projectAreaLevel(s: Pick<AppState, "users" | "customRoles">, userId: string, p: Project, area: PermArea): PermLevel {
  const a = projectAccess(s, userId, p);
  if (!a || a === "Client") return "none";
  if (a === "Company Admin") return "edit";
  const u = s.users.find((x) => x.id === userId);
  const cr = customRoleOf(s, u);
  if (cr && a === cr.base && (p.members?.[userId] ?? cr.base) === cr.base) return cr.perms[area];
  return canContribute(a) ? "edit" : "view";
}

/** Projects someone can open inside the app (not the client portal). */
export function staffProjectIds(s: Pick<AppState, "users" | "projects">, userId: string): Set<string> {
  return new Set(s.projects.filter((p) => { const a = projectAccess(s, userId, p); return a !== null && a !== "Client"; }).map((p) => p.id));
}
/** Projects a client user can see in the portal. */
export function clientProjectIds(s: Pick<AppState, "users" | "projects">, userId: string): Set<string> {
  return new Set(s.projects.filter((p) => projectAccess(s, userId, p) === "Client").map((p) => p.id));
}

/**
 * The slice of the workspace one person may see. Everything tied to a project they
 * can't open is removed, so every page, search, export and report gets the same boundary.
 */
export function scopeState(s: AppState, userId: string): AppState {
  const u = s.users.find((x) => x.id === userId);
  if (!u || u.role === "Company Admin") return s;
  const ids = staffProjectIds(s, userId);
  const inScope = <T extends { projectId: string | null }>(x: T) => x.projectId === null || ids.has(x.projectId);
  const clientIds = new Set(s.projects.filter((p) => ids.has(p.id)).map((p) => p.clientId));
  (u.portfolioClientIds ?? []).forEach((c) => clientIds.add(c));
  return {
    ...s,
    projects: s.projects.filter((p) => ids.has(p.id)),
    clients: s.clients.filter((c) => clientIds.has(c.id)),
    items: s.items.filter((x) => ids.has(x.projectId)),
    releases: s.releases.filter((x) => ids.has(x.projectId)),
    milestones: s.milestones.filter((x) => ids.has(x.projectId)),
    kpis: s.kpis.filter((x) => ids.has(x.projectId)),
    objectives: s.objectives.filter((x) => ids.has(x.projectId)),
    personas: s.personas.filter((x) => ids.has(x.projectId)),
    stakeholders: s.stakeholders.filter((x) => ids.has(x.projectId)),
    raid: s.raid.filter((x) => ids.has(x.projectId)),
    reports: s.reports.filter((x) => ids.has(x.projectId)),
    decisions: s.decisions.filter(inScope),
    tasks: s.tasks.filter((t) => !t.projectId || ids.has(t.projectId)),
    activity: s.activity.filter(inScope),
    demos: s.demos.filter((d) => ids.has(d.projectId)),
    sentReports: s.sentReports.filter((r) => (r.frozen ? r.frozen.projects.every((p) => ids.has(p.id)) : r.scope.kind !== "project" || ids.has(r.scope.id))),
  };
}

/** Client users assigned to a project: they approve the release gate in the portal. */
export function clientApprovers(s: Pick<AppState, "users" | "projects">, projectId: string) {
  const p = s.projects.find((x) => x.id === projectId);
  if (!p) return [];
  return s.users.filter((u) => u.role === "Client" && u.active && projectAccess(s, u.id, p) === "Client");
}

/**
 * Why someone can't approve a gate, or null when they can (readiness checks aside).
 * Separation of duties: the person who asked for approval, or the Tech Lead who built
 * the release, can't sign it off, whatever their role.
 */
export function approvalBlock(s: AppState, r: Release, userId: string): string | null {
  const k = gateKeeper(s, r);
  if (!k) return "This phase has no gate";
  if (k.userId !== userId) return `Only the ${k.role} can approve this gate`;
  const p = s.projects.find((x) => x.id === r.projectId);
  if (!p || !canContribute(projectAccess(s, userId, p))) return "The approver must be a member of this project";
  if (r.gate?.requestedBy === userId) return "You asked for this approval, so someone else has to give it (no self-approval)";
  if (["Testing", "Pre-Release", "Released"].includes(r.phase) && p.roles["Tech Lead"] === userId) return `You're the Tech Lead who built this release, so you can't also approve it as ${k.role}`;
  return null;
}
