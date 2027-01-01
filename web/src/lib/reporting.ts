/** Reporting engine: pure functions over workspace data. Works on live data or a frozen copy of a sent report. */

import type { AppState, BacklogItem, Kpi, Project, Release, ReleasePhase } from "./types";
import { GATE_KEEPER, RELEASE_PHASES } from "./types";
import type { Audience, Commitment, DataCategory, ExceptionType, Frozen, PeriodKey, Portfolio, Rag, ReportAction, ReportSettings, ReportTemplate, Schedule, ScopeRef, SentReport, SnapException, Snapshot, Thresholds } from "./report-types";
import { toISO, todayISO } from "./dates";

/** The data a report reads. Live state and frozen sent reports share this shape. */
export type Ctx = Omit<Frozen, "thresholds"> & { thresholds: Thresholds };

export const SYSTEM_THRESHOLDS: Thresholds = {
  redLateDays: 5,
  blockedDays: 3,
  gateWaitDays: 5,
  kpiTolerance: 10,
  highRiskSeverities: ["High", "Critical"],
  highRiskScore: 12,
  periodStart: "Monday",
  sendDay: "Monday",
  sendTime: "09:00",
  timezone: "Asia/Riyadh",
};

/* ── Dates ───────────────────────────────────── */

const D = (s: string) => new Date(s.slice(0, 10) + "T00:00:00");
export const addDays = (s: string, n: number) => {
  const d = D(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const days = (from: string, to: string) => Math.round((D(to).getTime() - D(from).getTime()) / 86400000);
/** Working days (Mon–Fri) after `from` up to and including `to`. */
export function workingDays(from: string, to: string): number {
  if (to <= from) return 0;
  let n = 0;
  const d = D(from);
  const end = D(to);
  while (d < end) {
    d.setDate(d.getDate() + 1);
    const w = d.getDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmt = (s: string, year = true) => {
  const d = D(s);
  return `${d.getDate()} ${MON[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ""}`;
};
export function rangeLabel(from: string, to: string) {
  const a = D(from), b = D(to);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${MON[b.getMonth()]} ${b.getFullYear()}`;
  if (a.getFullYear() === b.getFullYear()) return `${fmt(from, false)} – ${fmt(to)}`;
  return `${fmt(from)} – ${fmt(to)}`;
}

/* ── Periods ─────────────────────────────────── */

export interface Period {
  key: PeriodKey;
  from: string;
  to: string;
  label: string;
  /** The date the numbers are taken at: the end of the period, or today. */
  asOf: string;
  prev: { from: string; to: string; label: string };
}
export const PERIOD_LABEL: Record<PeriodKey, string> = { thisWeek: "This week", lastWeek: "Last week", thisMonth: "This month", lastMonth: "Last month", thisQuarter: "This quarter", custom: "Custom range" };

export function weekStart(s: string, start: Thresholds["periodStart"] = "Monday") {
  const d = D(s);
  const w = d.getDay(); // 0 Sun
  const back = start === "Monday" ? (w + 6) % 7 : w;
  d.setDate(d.getDate() - back);
  return toISO(d);
}
export function periodOf(key: PeriodKey, thr: Thresholds, custom?: { from: string; to: string }, today = todayISO()): Period {
  let from: string, to: string;
  const ws = weekStart(today, thr.periodStart);
  const t = D(today);
  if (key === "thisWeek") [from, to] = [ws, addDays(ws, 6)];
  else if (key === "lastWeek") [from, to] = [addDays(ws, -7), addDays(ws, -1)];
  else if (key === "thisMonth") [from, to] = [toISO(new Date(t.getFullYear(), t.getMonth(), 1)), toISO(new Date(t.getFullYear(), t.getMonth() + 1, 0))];
  else if (key === "lastMonth") [from, to] = [toISO(new Date(t.getFullYear(), t.getMonth() - 1, 1)), toISO(new Date(t.getFullYear(), t.getMonth(), 0))];
  else if (key === "thisQuarter") {
    const q = Math.floor(t.getMonth() / 3) * 3;
    [from, to] = [toISO(new Date(t.getFullYear(), q, 1)), toISO(new Date(t.getFullYear(), q + 3, 0))];
  } else [from, to] = [custom?.from ?? addDays(today, -13), custom?.to ?? today];
  const len = days(from, to) + 1;
  let pFrom: string, pTo: string;
  if (key === "thisMonth" || key === "lastMonth") {
    const f = D(from);
    [pFrom, pTo] = [toISO(new Date(f.getFullYear(), f.getMonth() - 1, 1)), toISO(new Date(f.getFullYear(), f.getMonth(), 0))];
  } else if (key === "thisQuarter") {
    const f = D(from);
    [pFrom, pTo] = [toISO(new Date(f.getFullYear(), f.getMonth() - 3, 1)), toISO(new Date(f.getFullYear(), f.getMonth(), 0))];
  } else [pFrom, pTo] = [addDays(from, -len), addDays(from, -1)];
  const asOf = to < today ? to : today;
  return { key, from, to, asOf, label: `${PERIOD_LABEL[key]} · ${rangeLabel(from, to)}`, prev: { from: pFrom, to: pTo, label: rangeLabel(pFrom, pTo) } };
}

/* ── Context ─────────────────────────────────── */

export function liveCtx(s: AppState, snapshots: Snapshot[], sent: SentReport[], thr: Thresholds, asOf = todayISO()): Ctx {
  return { asOf, projects: s.projects, releases: s.releases, milestones: s.milestones, items: s.items, raid: s.raid, kpis: s.kpis, objectives: s.objectives, decisions: s.decisions, users: s.users, clients: s.clients, snapshots, sent, thresholds: thr };
}
/** Copy just what a report on these projects needs, so a sent report never changes. */
export function freeze(ctx: Ctx, projectIds: string[]): Frozen {
  const ps = new Set(projectIds);
  return {
    asOf: ctx.asOf,
    projects: ctx.projects.filter((p) => ps.has(p.id)),
    releases: ctx.releases.filter((r) => ps.has(r.projectId)),
    milestones: ctx.milestones.filter((m) => ps.has(m.projectId)),
    items: ctx.items.filter((i) => ps.has(i.projectId)).map((i) => ({ ...i, description: i.description.slice(0, 200), comments: i.comments.slice(-1) })),
    raid: ctx.raid.filter((r) => ps.has(r.projectId)),
    kpis: ctx.kpis.filter((k) => ps.has(k.projectId)),
    objectives: ctx.objectives,
    decisions: ctx.decisions.filter((d) => d.projectId && ps.has(d.projectId)),
    users: ctx.users.map((u) => ({ ...u, password: "" })),
    clients: ctx.clients,
    snapshots: ctx.snapshots.map((s) => ({ ...s, exceptions: s.exceptions.filter((e) => ps.has(e.projectId)) })),
    sent: ctx.sent.filter((r) => r.commitments.some((c) => ps.has(c.projectId))).map((r) => ({ ...r, frozen: undefined, body: undefined, narrative: "", commitments: r.commitments.filter((c) => ps.has(c.projectId)) })),
    thresholds: ctx.thresholds,
  };
}

/* ── Thresholds ──────────────────────────────── */

export function effectiveThresholds(system: Thresholds, settings: ReportSettings, portfolio?: Portfolio | null): Thresholds {
  return { ...system, ...settings.thresholds, ...(settings.allowPortfolioOverrides && portfolio ? portfolio.overrides : {}) };
}

/* ── Portfolios ──────────────────────────────── */

export function ruleValue(p: Project, field: Portfolio["conditions"][number]["field"]): string[] {
  switch (field) {
    case "client": return [p.clientId];
    case "department": return p.department ? [p.department] : [];
    case "programme": return p.programme ? [p.programme] : [];
    case "type": return p.type ? [p.type] : [];
    case "tag": return p.tags ?? [];
    case "status": return [p.status];
    case "lead": return [p.leadId];
  }
}
export function portfolioProjects(pf: Portfolio, projects: Project[]): Project[] {
  if (pf.kind === "all") return projects;
  if (pf.kind === "manual") return projects.filter((p) => pf.projectIds.includes(p.id));
  if (!pf.conditions.length) return [];
  return projects.filter((p) => {
    const res = pf.conditions.map((c) => {
      const has = ruleValue(p, c.field).includes(c.value);
      return c.op === "is" ? has : !has;
    });
    return pf.match === "all" ? res.every(Boolean) : res.some(Boolean);
  });
}
export function canSeePortfolio(pf: Portfolio, userId: string, role: string): boolean {
  if (pf.visibility === "everyone") return true;
  if (role === "Company Admin" || pf.ownerId === userId) return true;
  return pf.visibility === "people" && pf.viewerIds.includes(userId);
}

/* ── Exceptions ──────────────────────────────── */

export interface Exception extends SnapException {
  age: number; // days open
  detail: string;
  decisionNeeded: string;
  ownerId: string | null;
  ownerRole: string;
  href: string;
  category: DataCategory | null;
  severity: "high" | "medium";
}
export const CAT_OF: Record<ExceptionType, DataCategory | null> = { overdue: null, blocked: "blockers", gate: "gates", kpi: "kpis", risk: "risks", decision: "decisions" };
export const visibleEx = (hidden: Set<DataCategory>) => (e: { type: ExceptionType }) => { const c = CAT_OF[e.type]; return !c || !hidden.has(c); };
export const TYPE_LABEL: Record<ExceptionType, string> = {
  overdue: "Overdue milestones and work",
  blocked: "Blocked too long",
  gate: "Gates waiting for approval",
  kpi: "KPIs below target",
  risk: "High risks and issues",
  decision: "Decisions past due",
};
const SEV: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
const PROB: Record<string, number> = { Rare: 1, Unlikely: 2, Possible: 3, Likely: 4, "Almost certain": 5 };
const tier = (d: number) => (d <= 5 ? 1 : d <= 15 ? 2 : d <= 30 ? 3 : 4);
export const shipped = (r?: Release) => !!r && RELEASE_PHASES.indexOf(r.phase) >= RELEASE_PHASES.indexOf("Released");
const lead = (ctx: Ctx, pid: string) => ctx.projects.find((p) => p.id === pid)?.leadId ?? null;

export function kpiValueAt(k: Kpi, at: string): number {
  const h = (k.history ?? []).filter((x) => x.date <= at);
  return h.length ? h[h.length - 1]!.value : k.history?.length ? k.history[0]!.value : k.current;
}
/** How far a KPI is from target, as a % of target (positive = short of target). */
export function kpiGap(k: Kpi, value: number): number {
  if (!k.target) return 0;
  return k.direction === "higher" ? ((k.target - value) / k.target) * 100 : ((value - k.target) / k.target) * 100;
}

/** Every threshold breach, as of a date. */
export function exceptionsAt(ctx: Ctx, projectIds: string[], at: string, thr = ctx.thresholds): Exception[] {
  const ps = new Set(projectIds);
  const out: Exception[] = [];
  const projName = (id: string) => ctx.projects.find((p) => p.id === id)?.name ?? "";
  // Overdue milestones
  ctx.milestones.forEach((m) => {
    if (!ps.has(m.projectId) || m.date >= at) return;
    if (m.done && (!m.doneAt || m.doneAt <= at)) return;
    const late = days(m.date, at);
    out.push({ key: `m:${m.id}`, type: "overdue", projectId: m.projectId, title: `Milestone “${m.title}” is ${late} days late`, level: tier(late), age: late, detail: `Due ${fmt(m.date)}${m.baseline && m.baseline !== m.date ? ` (first agreed ${fmt(m.baseline)})` : ""}`, decisionNeeded: "Re-plan the milestone or escalate", ownerId: lead(ctx, m.projectId), ownerRole: "Project lead", href: `/projects/${m.projectId}?tab=plan&view=roadmap`, category: null, severity: workingDays(m.date, at) > thr.redLateDays ? "high" : "medium" });
  });
  // Overdue releases (work past its target)
  ctx.releases.forEach((r) => {
    if (!ps.has(r.projectId) || r.targetDate >= at) return;
    const enteredReleased = r.phaseHistory?.find((h) => h.phase === "Released")?.enteredAt;
    if (shipped(r) && (!enteredReleased || enteredReleased <= at)) return;
    const open = ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic" && i.phase !== "Ready for UAT").length;
    const late = days(r.targetDate, at);
    const p = ctx.projects.find((x) => x.id === r.projectId);
    out.push({ key: `r:${r.id}`, type: "overdue", projectId: r.projectId, title: `v${r.version} ${r.name} is ${late} days past target`, level: open, age: late, detail: `${open} item${open === 1 ? "" : "s"} still open · target ${fmt(r.targetDate)} · in ${r.phase}`, decisionNeeded: "Agree a new date or cut scope", ownerId: p?.roles["Product Manager"] ?? p?.leadId ?? null, ownerRole: "Product manager", href: `/projects/${r.projectId}?tab=releases&release=${r.id}`, category: null, severity: workingDays(r.targetDate, at) > thr.redLateDays ? "high" : "medium" });
  });
  // Blocked too long
  ctx.items.forEach((i) => {
    if (!ps.has(i.projectId) || i.status !== "Blocked" || !i.blockedSince || i.blockedSince > at) return;
    const wd = workingDays(i.blockedSince, at);
    if (wd <= thr.blockedDays) return;
    const d = days(i.blockedSince, at);
    const reason = i.comments[i.comments.length - 1]?.text ?? "No reason recorded";
    out.push({ key: `b:${i.id}`, type: "blocked", projectId: i.projectId, title: `${i.code} ${i.title} blocked ${d} days`, level: tier(d), age: d, detail: reason, decisionNeeded: "Unblock: remove or escalate the dependency", ownerId: i.ownerId ?? lead(ctx, i.projectId), ownerRole: "Item owner", href: `/projects/${i.projectId}?tab=work&item=${i.id}`, category: "blockers", severity: d > 14 ? "high" : "medium" });
  });
  // Gates waiting too long
  ctx.releases.forEach((r) => {
    if (!ps.has(r.projectId) || !r.gate || r.gate.requestedAt.slice(0, 10) > at) return;
    const wd = workingDays(r.gate.requestedAt.slice(0, 10), at);
    if (wd <= thr.gateWaitDays) return;
    const d = days(r.gate.requestedAt.slice(0, 10), at);
    const next = RELEASE_PHASES[RELEASE_PHASES.indexOf(r.phase) + 1];
    const role = GATE_KEEPER[r.phase];
    const p = ctx.projects.find((x) => x.id === r.projectId);
    out.push({ key: `g:${r.id}:${r.phase}`, type: "gate", projectId: r.projectId, title: `Gate ${r.phase} → ${next} for v${r.version} waiting ${d} days`, level: tier(d), age: d, detail: `Requested ${fmt(r.gate.requestedAt)} · ${projName(r.projectId)}`, decisionNeeded: "Approve the gate or send it back", ownerId: role ? p?.roles[role] ?? null : null, ownerRole: role ?? "Gate-keeper", href: `/projects/${r.projectId}?tab=releases&release=${r.id}`, category: "gates", severity: d > 14 ? "high" : "medium" });
  });
  // KPIs below target
  ctx.kpis.forEach((k) => {
    if (!ps.has(k.projectId)) return;
    const v = kpiValueAt(k, at);
    const gap = kpiGap(k, v);
    if (gap <= thr.kpiTolerance) return;
    const first = (k.history ?? []).find((h) => kpiGap(k, h.value) > thr.kpiTolerance)?.date ?? at;
    out.push({ key: `k:${k.id}`, type: "kpi", projectId: k.projectId, title: `${k.name}: ${v}${k.unit} against ${k.target}${k.unit}`, level: Math.round(gap), age: Math.max(0, days(first, at)), detail: `${Math.round(gap)}% short of target`, decisionNeeded: "Continue, or change course", ownerId: lead(ctx, k.projectId), ownerRole: "KPI owner", href: `/projects/${k.projectId}?tab=plan&view=strategy`, category: "kpis", severity: gap > 40 ? "high" : "medium" });
  });
  // High risks and issues; decisions past due
  ctx.raid.forEach((x) => {
    if (!ps.has(x.projectId) || x.status === "Closed") return;
    const raised = x.raisedAt ?? "2026-01-01";
    if (raised > at) return;
    const score = (SEV[x.severity] ?? 1) * (PROB[x.probability] ?? 1);
    if ((x.type === "Risk" || x.type === "Issue" || x.type === "Dependency") && (thr.highRiskSeverities.includes(x.severity) || score >= thr.highRiskScore)) {
      out.push({ key: `x:${x.id}`, type: "risk", projectId: x.projectId, title: `${x.severity} ${x.type.toLowerCase()}: ${x.title}`, level: score, age: Math.max(0, days(raised, at)), detail: x.mitigation ? `Mitigation: ${x.mitigation}` : "No mitigation recorded", decisionNeeded: "Accept, mitigate or escalate", ownerId: x.ownerId ?? lead(ctx, x.projectId), ownerRole: "Risk owner", href: `/projects/${x.projectId}?tab=governance&view=raid`, category: "risks", severity: score >= 15 || x.severity === "Critical" ? "high" : "medium" });
    }
    if (x.decision && x.decision.due < at) {
      const d = days(x.decision.due, at);
      out.push({ key: `d:${x.id}`, type: "decision", projectId: x.projectId, title: `Decision ${d} days overdue: ${x.decision.question}`, level: tier(d), age: d, detail: `Due ${fmt(x.decision.due)} · from ${x.type.toLowerCase()} “${x.title}”`, decisionNeeded: x.decision.question, ownerId: x.decision.ownerId ?? lead(ctx, x.projectId), ownerRole: x.decision.ownerId ? "Decision owner" : "Project lead", href: `/projects/${x.projectId}?tab=governance&view=raid`, category: "decisions", severity: d > 10 ? "high" : "medium" });
    }
  });
  return out;
}

/** Plain-language health labels shown to people (internally Green / Amber / Red). */
export const RAG_LABEL: Record<Rag, string> = { Green: "On track", Amber: "At risk", Red: "Breached" };

/** Green / Amber / Red for one project, from its exceptions and the tenant's rules. */
export function healthOf(ctx: Ctx, pid: string, ex: Exception[] | SnapException[], at: string, thr = ctx.thresholds): Rag {
  const mine = ex.filter((e) => e.projectId === pid);
  const full = mine as Exception[];
  const lateRed = full.some((e) => e.type === "overdue" && (e.severity ? e.severity === "high" : e.level >= 2));
  const highRisk = mine.some((e) => e.type === "risk");
  const weekAgo = addDays(at, -7);
  const rejected = ctx.releases.some((r) => r.projectId === pid && r.phaseHistory?.some((h) => h.sendBacks.some((d) => d > weekAgo && d <= at)));
  if (lateRed || highRisk || rejected) return "Red";
  if (mine.some((e) => e.type === "overdue" || e.type === "blocked")) return "Amber";
  return "Green";
}

export function snapshotAt(ctx: Ctx, at: string): Snapshot {
  const pids = ctx.projects.map((p) => p.id);
  const ex = exceptionsAt(ctx, pids, at);
  const health: Record<string, Rag> = {};
  pids.forEach((p) => (health[p] = healthOf(ctx, p, ex, at)));
  const releases: Snapshot["releases"] = {};
  ctx.releases.forEach((r) => {
    const its = ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
    releases[r.id] = { scope: its.length, done: its.filter((i) => i.phase === "Ready for UAT" || shipped(r)).length };
  });
  return { periodEnd: at, takenAt: new Date().toISOString(), health, exceptions: ex.map(({ key, type, projectId, title, level }) => ({ key, type, projectId, title, level })), releases };
}

/** The snapshot that closes a period, if we have one (or can rebuild it from data). */
export function snapshotFor(ctx: Ctx, end: string): Snapshot | null {
  const exact = ctx.snapshots.find((s) => s.periodEnd === end);
  if (exact) return exact;
  const near = [...ctx.snapshots].filter((s) => s.periodEnd <= end && days(s.periodEnd, end) <= 6).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  if (near) return near;
  const earliest = [...ctx.snapshots].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))[0];
  if (!earliest || end < earliest.periodEnd) return null;
  return snapshotAt(ctx, end);
}

export type Change = "New" | "Worse" | "Same" | "Better" | "First period";
export function changeOf(e: SnapException, prev: Snapshot | null): Change {
  if (!prev) return "First period";
  const p = prev.exceptions.find((x) => x.key === e.key);
  if (!p) return "New";
  return e.level > p.level ? "Worse" : e.level < p.level ? "Better" : "Same";
}

/* ── Report data, shared by widgets ──────────── */

export interface ReportData {
  ctx: Ctx;
  period: Period;
  projectIds: string[];
  scope: ScopeRef;
  release: Release | null;
  exceptions: (Exception & { change: Change })[];
  prev: Snapshot | null;
  resolved: SnapException[];
  health: Record<string, Rag>;
  prevHealth: Record<string, Rag> | null;
  trend: { end: string; label: string; Green: number; Amber: number; Red: number }[];
}
export function scopeProjects(ctx: Ctx, scope: ScopeRef, portfolios: Portfolio[]): string[] {
  if (scope.kind === "project") return ctx.projects.some((p) => p.id === scope.id) ? [scope.id] : [];
  if (scope.kind === "release") {
    const r = ctx.releases.find((x) => x.id === scope.id);
    return r ? [r.projectId] : [];
  }
  const pf = portfolios.find((p) => p.id === scope.id);
  return pf ? portfolioProjects(pf, ctx.projects).map((p) => p.id) : ctx.projects.map((p) => p.id);
}
export function buildData(ctx: Ctx, scope: ScopeRef, period: Period, projectIds: string[]): ReportData {
  const at = period.asOf;
  const ex = exceptionsAt(ctx, projectIds, at);
  const prev = snapshotFor(ctx, period.prev.to);
  const health: Record<string, Rag> = {};
  projectIds.forEach((p) => (health[p] = healthOf(ctx, p, ex, at)));
  const prevHealth = prev ? Object.fromEntries(projectIds.filter((p) => prev.health[p]).map((p) => [p, prev.health[p]!])) : null;
  const keys = new Set(ex.map((e) => e.key));
  const resolved = prev ? prev.exceptions.filter((e) => projectIds.includes(e.projectId) && !keys.has(e.key)) : [];
  const trend = Array.from({ length: 8 }, (_, i) => {
    const end = i === 7 ? at : addDays(weekStart(at, ctx.thresholds.periodStart), -1 - (6 - i) * 7);
    const snap = i === 7 ? { health } : snapshotFor(ctx, end);
    const h = snap ? projectIds.map((p) => snap.health[p]).filter(Boolean) : [];
    return { end, label: fmt(end, false), Green: h.filter((x) => x === "Green").length, Amber: h.filter((x) => x === "Amber").length, Red: h.filter((x) => x === "Red").length };
  });
  return {
    ctx,
    period,
    projectIds,
    scope,
    release: scope.kind === "release" ? ctx.releases.find((r) => r.id === scope.id) ?? null : null,
    exceptions: ex.map((e) => ({ ...e, change: changeOf(e, prev) })),
    prev,
    resolved,
    health,
    prevHealth,
    trend,
  };
}

/* ── Commitments (for Promise vs Outcome) ────── */

export function commitmentsOf(ctx: Ctx, projectIds: string[]): Commitment[] {
  const ps = new Set(projectIds);
  return [
    ...ctx.milestones.filter((m) => ps.has(m.projectId) && !m.done).map((m) => ({ kind: "milestone" as const, refId: m.id, projectId: m.projectId, label: m.title, date: m.date })),
    ...ctx.releases.filter((r) => ps.has(r.projectId) && !shipped(r)).map((r) => ({ kind: "release" as const, refId: r.id, projectId: r.projectId, label: `v${r.version} ${r.name}`, date: r.targetDate })),
  ];
}
/** When a commitment was actually met, or null while it's still open. */
export function outcomeOf(ctx: Ctx, c: Commitment): { met: string | null; current: string } {
  if (c.kind === "milestone") {
    const m = ctx.milestones.find((x) => x.id === c.refId);
    return { met: m?.done ? m.doneAt ?? m.date : null, current: m?.date ?? c.date };
  }
  const r = ctx.releases.find((x) => x.id === c.refId);
  const rel = r?.phaseHistory?.find((h) => h.phase === "Released")?.enteredAt ?? null;
  return { met: r && shipped(r) ? rel ?? r.targetDate : null, current: r?.targetDate ?? c.date };
}

/* ── Audiences ───────────────────────────────── */

export function hiddenFor(settings: ReportSettings, a: Audience): Set<DataCategory> {
  return new Set(settings.hidden[a] ?? []);
}

/* ── Permissions ─────────────────────────────── */

export const ALL_ROLES = ["Company Admin", "Project Manager", "Team Member", "Observer"];
const DEFAULT_ACCESS: Record<Audience, string[]> = {
  Executive: ["Company Admin", "Project Manager"],
  PMO: ["Company Admin", "Project Manager"],
  Team: ALL_ROLES,
  Client: ["Company Admin", "Project Manager"],
};
/** Roles that can get a report. The owner always can. */
export function rolesFor(settings: ReportSettings, t: ReportTemplate): string[] {
  const a = settings.access?.[t.id] ?? (t.replaces ? settings.access?.[t.replaces] : undefined) ?? DEFAULT_ACCESS[t.audiences[0] ?? "PMO"];
  return ["Company Admin", ...a.filter((r) => r !== "Company Admin")];
}
export const isOff = (settings: ReportSettings, t: ReportTemplate) => !!settings.off?.includes(t.id) || (!!t.replaces && !!settings.off?.includes(t.replaces));

export function canDo(settings: ReportSettings, role: string, action: ReportAction) {
  return settings.permissions[action]?.includes(role) ?? false;
}

/* ── Schedules ───────────────────────────────── */

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Next run after `from`, as an ISO time (the time zone is shown, the prototype runs in local time). */
export function nextRun(s: Pick<Schedule, "cadence" | "day" | "time">, from = new Date()): string {
  const [hh, mm] = s.time.split(":").map(Number);
  const d = new Date(from);
  d.setSeconds(0, 0);
  if (s.cadence === "monthly") {
    const dom = Math.min(28, Number(s.day) || 1);
    const c = new Date(d.getFullYear(), d.getMonth(), dom, hh, mm);
    if (c <= from) c.setMonth(c.getMonth() + 1);
    return c.toISOString();
  }
  const target = WD.indexOf(s.day);
  const c = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm);
  let add = (target - c.getDay() + 7) % 7;
  if (add === 0 && c <= from) add = 7;
  c.setDate(c.getDate() + add);
  return c.toISOString();
}
export function cadenceLabel(s: Pick<Schedule, "cadence" | "day" | "time" | "timezone">) {
  if (s.cadence === "monthly") return `Monthly on day ${s.day} at ${s.time} (${s.timezone})`;
  return `${s.cadence === "weekly" ? "Every" : "Every other"} ${s.day} at ${s.time} (${s.timezone})`;
}

/* ── Narrative (the AI draft is template-based in the prototype) ── */

export function draftNarrative(t: ReportTemplate, d: ReportData, hidden: Set<DataCategory>): string {
  const ctx = d.ctx;
  const name = (pid: string) => ctx.projects.find((p) => p.id === pid)?.name ?? "";
  const red = d.projectIds.filter((p) => d.health[p] === "Red");
  const prevRed = d.prevHealth ? Object.values(d.prevHealth).filter((h) => h === "Red").length : null;
  const visible = d.exceptions.filter(visibleEx(hidden));
  const worse = visible.filter((e) => e.change === "Worse" || e.change === "New");
  const kind = t.replaces ?? t.basedOn ?? t.id;
  const lastP = d.period.key.endsWith("Week") ? "last week" : d.period.key.endsWith("Month") ? "last month" : d.period.key === "thisQuarter" ? "last quarter" : "last period";
  if (kind === "sys-client") {
    const pending = ctx.releases.filter((r) => d.projectIds.includes(r.projectId) && r.phase === "UAT" && !r.evidence["uat-signoff"]);
    const late = ctx.milestones.filter((m) => d.projectIds.includes(m.projectId) && !m.done && m.date < d.period.asOf);
    return `${d.projectIds.length === 1 ? name(d.projectIds[0]!) : `${d.projectIds.length} projects`}: ${late.length ? `${late.length} milestone${late.length === 1 ? " is" : "s are"} behind the agreed date` : "milestones are on schedule"}. ${pending.length ? `We need your UAT sign-off on ${pending.map((r) => `v${r.version}`).join(", ")}.` : "Nothing is waiting on you this week."}`;
  }
  if (kind === "sys-gates") {
    const waiting = d.exceptions.filter((e) => e.type === "gate");
    return `${waiting.length ? `${waiting.length} gate${waiting.length === 1 ? " is" : "s are"} waiting longer than ${ctx.thresholds.gateWaitDays} working days; the longest has waited ${Math.max(...waiting.map((w) => w.age))} days.` : "No gate is waiting past the threshold."} Releases spend the most time in the phase shown first below.`;
  }
  if (kind === "sys-kpi") {
    const below = d.exceptions.filter((e) => e.type === "kpi");
    return below.length ? `${below.length} KPI${below.length === 1 ? " is" : "s are"} more than ${ctx.thresholds.kpiTolerance}% below target. The widest gap: ${below.sort((a, b) => b.level - a.level)[0]!.title}.` : "Every KPI is within tolerance of its target.";
  }
  if (kind === "sys-readiness" && d.release) return `v${d.release.version} ${d.release.name} is in ${d.release.phase}, targeting ${fmt(d.release.targetDate)}.`;
  if (kind === "sys-status" && d.projectIds.length === 1) {
    const pid = d.projectIds[0]!;
    const was = d.prevHealth?.[pid];
    const top = visible.find((e) => e.severity === "high") ?? visible[0];
    return `${name(pid)} is ${RAG_LABEL[d.health[pid]!].toLowerCase()}${was ? (was === d.health[pid] ? `, same as ${lastP}` : `, ${RAG_LABEL[was].toLowerCase()} ${lastP}`) : ""}. ${visible.length ? `${visible.length} exception${visible.length === 1 ? "" : "s"} need attention${top ? `; first: ${top.title.charAt(0).toLowerCase()}${top.title.slice(1)}` : ""}.` : "Nothing is past its thresholds."}`;
  }
  if (kind === "sys-promise") return "How the dates we reported compare with what happened. Bars to the right are slips.";
  return `${red.length} of ${d.projectIds.length} project${d.projectIds.length === 1 ? " has" : "s have"} breached${prevRed !== null ? ` (${red.length - prevRed >= 0 ? "+" : ""}${red.length - prevRed} since ${lastP})` : ""}. ${visible.length} exception${visible.length === 1 ? "" : "s"} need a decision${worse.length ? `; ${worse.length} new or worse` : ""}${d.resolved.length ? `, and ${d.resolved.length} resolved since ${lastP}` : ""}.${red.length ? ` Most urgent: ${name(red[0]!)}.` : ""}`;
}

/* ── Arabic labels for report content ───────── */

const AR: Record<string, string> = {
  "Portfolio Exceptions": "استثناءات المحفظة", "Gate Compliance": "الالتزام بالبوابات", "Client Update": "تحديث العميل", "Release Readiness": "جاهزية الإصدار", "KPI Performance": "أداء مؤشرات الأداء", "Promise vs Outcome": "الوعد مقابل النتيجة", "Project Status": "حالة المشروع",
  Summary: "الملخص", "Health over time": "الحالة عبر الزمن", "Where the problems are": "مواضع المشكلات", Exceptions: "الاستثناءات", "Resolved since last period": "ما تم حله منذ الفترة السابقة", Headline: "العنوان الرئيسي",
  Projects: "المشاريع", Breached: "متجاوز", "At risk": "معرّض للخطر", "On track": "على المسار", Project: "المشروع", "What's wrong": "المشكلة", Open: "مفتوح منذ", Change: "التغيّر", "Decision needed": "القرار المطلوب", Owner: "المسؤول",
  New: "جديد", Worse: "أسوأ", Same: "كما هو", Better: "أفضل", "First period": "الفترة الأولى", days: "يوم", "No exceptions": "لا توجد استثناءات", Period: "الفترة", "Compared with": "مقارنة مع", "Prepared": "أُعدّ في",
  "Overdue milestones and work": "معالم وأعمال متأخرة", "Blocked too long": "متوقف لفترة طويلة", "Gates waiting for approval": "بوابات بانتظار الموافقة", "KPIs below target": "مؤشرات دون المستهدف", "High risks and issues": "مخاطر وقضايا عالية", "Decisions past due": "قرارات متأخرة",
  "Summary tiles": "مؤشرات الملخص", "Projects at a glance": "المشاريع في لمحة", "Gate tiles": "مؤشرات البوابات", "Days in each phase": "الأيام في كل مرحلة", "First-pass gate rate": "نسبة اجتياز البوابات من أول مرة", "Gate funnel": "مسار البوابات", "Gates waiting": "بوابات بالانتظار", "KPIs: actual vs target": "المؤشرات: الفعلي مقابل المستهدف", "KPI trends": "اتجاهات المؤشرات", "KPI gap ranking": "ترتيب فجوات المؤشرات", "Readiness score": "درجة الجاهزية", "Gate checklist": "قائمة فحص البوابة", "Scope burn-up": "تقدم النطاق", "Release items": "عناصر الإصدار", "Milestone timeline": "الجدول الزمني للمعالم", "Deliverables progress": "تقدم المخرجات", "Promised vs actual dates": "التواريخ الموعودة مقابل الفعلية", "Forecast accuracy": "دقة التوقعات", "Project tiles": "مؤشرات المشروع", "Work by phase": "العمل حسب المرحلة", "Requirements readiness": "جاهزية المتطلبات", "Top risks": "أهم المخاطر", "Decisions this period": "قرارات هذه الفترة",
  Schedule: "الجدول", Blocked: "متوقف", Gates: "البوابات", KPIs: "المؤشرات", Risks: "المخاطر", Decisions: "القرارات", Milestones: "المعالم", Deliverables: "المخرجات", "What we need from you": "ما نحتاجه منكم",
};
export const tr = (lang: "en" | "ar", s: string) => (lang === "ar" ? AR[s] ?? s : s);

/* ── Misc ────────────────────────────────────── */

export const phaseIdx = (p: ReleasePhase) => RELEASE_PHASES.indexOf(p);
export const itemsOf = (ctx: Ctx, pids: string[]): BacklogItem[] => ctx.items.filter((i) => pids.includes(i.projectId) && i.type !== "Epic");

/** Rebuild the period of a sent report from what was stored with it. */
export function periodFromSent(stored: { key: PeriodKey; from: string; to: string; label: string }, thr: Thresholds, asOf: string): Period {
  const base = stored.key === "custom" ? periodOf("custom", thr, stored, asOf) : periodOf(stored.key, thr, undefined, stored.key.startsWith("last") ? addDays(stored.to, 1) : stored.from);
  const p = base.from === stored.from && base.to === stored.to ? base : periodOf("custom", thr, stored, asOf);
  return { ...p, key: stored.key, label: stored.label, asOf: stored.to < asOf ? stored.to : asOf };
}
/** Context for a sent report: its own frozen copy, never live data. */
export function frozenCtx(f: Frozen): Ctx {
  return { ...f };
}

/** Threshold alerts: projects that turned red since the last snapshot, and gates waiting too long. */
export interface ReportAlert {
  key: string;
  kind: "projectRed" | "gateWaiting";
  projectId: string;
  text: string;
  href: string;
  at: string;
}
export function alertsOf(ctx: Ctx, on: { projectRed: boolean; gateWaiting: boolean }): ReportAlert[] {
  const pids = ctx.projects.map((p) => p.id);
  const at = ctx.asOf;
  const ex = exceptionsAt(ctx, pids, at);
  const last = [...ctx.snapshots].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  const out: ReportAlert[] = [];
  if (on.projectRed)
    pids.forEach((p) => {
      if (healthOf(ctx, p, ex, at) === "Red" && last && last.health[p] && last.health[p] !== "Red")
        out.push({ key: `red:${p}`, kind: "projectRed", projectId: p, text: `${ctx.projects.find((x) => x.id === p)?.name} breached (was ${RAG_LABEL[last.health[p]!].toLowerCase()} on ${fmt(last.periodEnd, false)})`, href: `/projects/${p}`, at });
    });
  if (on.gateWaiting)
    ex.filter((e) => e.type === "gate").forEach((e) => out.push({ key: `gate:${e.key}`, kind: "gateWaiting", projectId: e.projectId, text: `${ctx.projects.find((x) => x.id === e.projectId)?.name}: ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)}`, href: e.href, at }));
  return out;
}
