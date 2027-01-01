import type { AppState, ReleasePhase } from "./types";
import type { Commitment, Portfolio, ReportTemplate, Schedule, SentReport, Snapshot } from "./report-types";
import { DEFAULT_REPORT_SETTINGS, SYSTEM_TEMPLATES } from "./report-catalog";
import { SYSTEM_THRESHOLDS, addDays, buildData, commitmentsOf, draftNarrative, fmt, freeze, liveCtx, nextRun, periodOf, scopeProjects, snapshotAt, weekStart, rangeLabel } from "./reporting";
import { todayISO } from "./dates";

/** Adds reporting data, and the fields reporting needs, to the demo workspace. */
export function withReporting(s: AppState): AppState {
  const today = todayISO();
  const P = (id: string, f: object) => Object.assign(s.projects.find((p) => p.id === id) ?? {}, f);
  P("p-pnu", { department: "Cloud", programme: "Digital transformation", type: "Platform", tags: ["government", "cloud"] });
  P("p-cloudgate", { department: "Cloud", programme: "Digital transformation", type: "Marketplace", tags: ["government", "commerce"] });
  P("p-go", { department: "Integration", programme: "Telecom partners", type: "Integration", tags: ["telecom"] });
  P("p-tasama", { department: "Data", programme: "Digital transformation", type: "Platform", tags: ["government", "data"] });
  P("p-mobile", { department: "Mobile", programme: "Student experience", type: "Mobile app", tags: ["education"] });
  P("p-beetline", { department: "Integration", programme: "Retail", type: "Web app", tags: ["retail"] });

  const M = (id: string, f: object) => Object.assign(s.milestones.find((m) => m.id === id) ?? {}, f);
  M("m1", { baseline: "2026-05-31", doneAt: "2026-06-04" });
  M("m2", { baseline: "2026-08-31" });
  M("m3", { baseline: "2027-02-15" });
  M("m4", { baseline: "2026-11-30" });
  M("m5", { baseline: "2027-01-31" });
  M("m6", { baseline: "2026-05-31" });
  M("m7", { baseline: "2027-01-31" });

  s.milestones.push(
    { id: "m8", projectId: "p-cloudgate", title: "Security review passed", date: "2026-09-15", baseline: "2026-09-15", done: true, doneAt: "2026-09-12" },
    { id: "m9", projectId: "p-tasama", title: "Data model sign-off", date: "2026-10-20", baseline: "2026-10-20", done: true, doneAt: "2026-10-20" },
    { id: "m10", projectId: "p-pnu", title: "UAT environment ready", date: "2026-11-15", baseline: "2026-11-15", done: true, doneAt: "2026-11-18" },
    { id: "m11", projectId: "p-mobile", title: "Design sign-off", date: "2026-11-30", baseline: "2026-11-30", done: true, doneAt: "2026-11-26" },
  );
  const R = (id: string, f: object) => Object.assign(s.raid.find((r) => r.id === id) ?? {}, f);
  R("rd1", { raisedAt: "2026-11-18", decision: { question: "Ship v1.0.0 read-only, or wait for NITC to approve write actions?", ownerId: "u-rana", due: "2026-12-05" } });
  R("rd2", { raisedAt: "2026-11-25" });
  R("rd3", { raisedAt: "2026-06-10" });
  R("rd4", { raisedAt: "2026-10-30", decision: { question: "Launch the marketplace with bank transfer only?", ownerId: "u-fatima", due: "2026-12-18" } });
  R("rd5", { raisedAt: "2026-07-02", decision: { question: "Escalate sandbox access to GO Telecom's CTO?", ownerId: null, due: "2026-12-10" } });

  const H = (id: string, h: [ReleasePhase, string, string[]?][]) => Object.assign(s.releases.find((r) => r.id === id) ?? {}, { phaseHistory: h.map(([phase, enteredAt, sendBacks]) => ({ phase, enteredAt, sendBacks: sendBacks ?? [] })) });
  H("r-pnu-090", [["Planning", "2026-01-15", ["2026-02-03"]], ["In Progress", "2026-02-10"], ["Testing", "2026-04-20"], ["UAT", "2026-05-10", ["2026-05-18"]], ["Pre-Release", "2026-05-25"], ["Released", "2026-06-02"], ["Post-Release", "2026-06-20"]]);
  H("r-pnu-100", [["Planning", "2026-06-01", ["2026-06-24"]], ["In Progress", "2026-07-01"]]);
  H("r-pnu-110", [["Planning", "2026-11-01"]]);
  H("r-cg-090", [["Planning", "2026-07-15"], ["In Progress", "2026-08-10"], ["Testing", "2026-10-20", ["2026-11-10"]], ["UAT", "2026-11-20"]]);
  H("r-cg-100", [["Planning", "2026-09-01"], ["In Progress", "2026-11-01"]]);
  H("r-go-100", [["Planning", "2026-03-01"], ["In Progress", "2026-04-01"]]);
  H("r-ts-100", [["Planning", "2026-04-01", ["2026-04-20"]], ["In Progress", "2026-05-01"], ["Testing", "2026-07-20", ["2026-08-20", "2026-10-15", addDays(today, -3)]]]);

  const portfolios: Portfolio[] = [
    { id: "pf-all", name: "All projects", description: "Every project in the workspace", kind: "all", match: "all", conditions: [], projectIds: [], ownerId: "u-rana", visibility: "everyone", viewerIds: [], allowOwnerEdit: false, overrides: {}, createdAt: "2026-09-16" },
    { id: "pf-nitc", name: "NITC / PNU", description: "Everything we deliver for NITC", kind: "rules", match: "all", conditions: [{ id: "c1", field: "client", op: "is", value: "c-nitc" }], projectIds: [], ownerId: "u-fatima", visibility: "everyone", viewerIds: [], allowOwnerEdit: true, overrides: {}, createdAt: "2026-10-02" },
    { id: "pf-dt", name: "Digital transformation", description: "The programme's active projects", kind: "rules", match: "all", conditions: [{ id: "c1", field: "programme", op: "is", value: "Digital transformation" }, { id: "c2", field: "status", op: "is not", value: "Completed" }], projectIds: [], ownerId: "u-rana", visibility: "everyone", viewerIds: [], allowOwnerEdit: false, overrides: {}, createdAt: "2026-10-02" },
    { id: "pf-exec", name: "Leadership watchlist", description: "Projects leadership asked to follow closely", kind: "manual", match: "all", conditions: [], projectIds: ["p-pnu", "p-go", "p-tasama"], ownerId: "u-rana", visibility: "people", viewerIds: ["u-ahmed"], allowOwnerEdit: true, overrides: { gateWaitDays: 3 }, createdAt: "2026-11-05" },
  ];

  const sys = (id: string) => SYSTEM_TEMPLATES.find((t) => t.id === id)!;
  const templates: ReportTemplate[] = [
    { ...sys("sys-exceptions"), id: "tt-exec-weekly", name: "Leadership weekly", description: "A shorter exceptions report for the leadership team: one line per project, then the exceptions.", audiences: ["Executive"], system: false, basedOn: "sys-exceptions", sections: [{ id: "s0", widget: "narrative", visible: true }, { id: "s1", widget: "tiles.summary", visible: true }, { id: "s2", widget: "table.projects", visible: true }, { id: "s3", widget: "table.exceptions", visible: true }, { id: "s4", widget: "chart.heatmap", visible: false }], status: "published", updatedAt: "2026-11-20" },
    { ...sys("sys-client"), id: "tt-client", system: false, basedOn: "sys-client", replaces: "sys-client", sections: [{ id: "s0", widget: "narrative", visible: true }, { id: "s1", widget: "chart.deliverables", visible: true }, { id: "s2", widget: "chart.milestones", visible: true }, { id: "s3", widget: "list.clientActions", visible: true }, { id: "s4", widget: "chart.kpiBullets", visible: true }], status: "published", updatedAt: "2026-11-28" },
    { id: "tt-delivery", name: "Delivery health", description: "Gates and work in one view for delivery leads.", question: "Where is delivery slowing down?", decision: "Rebalance or unblock", audiences: ["PMO", "Team"], scopes: ["portfolio", "project"], sections: [{ id: "s0", widget: "tiles.gates", visible: true }, { id: "s1", widget: "chart.workByPhase", visible: true }, { id: "s2", widget: "table.gatesWaiting", visible: true }], defaultPeriod: "thisMonth", system: false, status: "draft", updatedAt: "2026-12-10" },
  ];

  // Weekly snapshots for the last 8 weeks.
  const thr = SYSTEM_THRESHOLDS;
  const base = liveCtx(s, [], [], thr);
  const ws = weekStart(today, thr.periodStart);
  const snapshots: Snapshot[] = [];
  for (let i = 8; i >= 1; i--) {
    const end = addDays(ws, -1 - (i - 1) * 7);
    const snap = snapshotAt(base, end);
    // Work progressed over time: fewer items ready in earlier weeks.
    Object.keys(snap.releases).forEach((rid) => {
      const r = snap.releases[rid]!;
      r.done = Math.max(0, r.done - Math.round((i - 1) * (r.scope / 12)));
    });
    snapshots.push(snap);
  }
  // Last week also had problems that are now resolved.
  const last = snapshots[snapshots.length - 1]!;
  const mobItem = s.items.find((x) => x.projectId === "p-mobile");
  const cgItem = s.items.find((x) => x.projectId === "p-cloudgate" && x.type !== "Epic" && x.status !== "Blocked");
  last.exceptions.push(
    { key: "g:r-ts-100:Planning", type: "gate", projectId: "p-tasama", title: "Gate Testing → UAT for v1.0.0 waiting 12 days", level: 2 },
    ...(mobItem ? [{ key: `b:${mobItem.id}`, type: "blocked" as const, projectId: "p-mobile", title: `${mobItem.code} ${mobItem.title} blocked 9 days`, level: 2 }] : []),
    ...(cgItem ? [{ key: `b:${cgItem.id}`, type: "blocked" as const, projectId: "p-cloudgate", title: `${cgItem.code} ${cgItem.title} blocked 6 days`, level: 2 }] : []),
  );
  last.exceptions = last.exceptions.map((e) => (e.key === "r:r-pnu-100" ? { ...e, level: e.level + 2 } : e.type === "kpi" && e.projectId === "p-tasama" ? { ...e, level: e.level + 8 } : e));
  last.health["p-mobile"] = "Amber";
  last.health["p-tasama"] = "Amber";

  // Sent reports: weekly exceptions, client updates, monthly executive summaries, one legacy update.
  const ctx = liveCtx(s, snapshots, [], thr);
  const sent: SentReport[] = [];
  const mk = (templateId: string, scopeId: string, kind: "portfolio" | "project", at: string, audience: SentReport["audience"], recipients: SentReport["recipients"], sentBy: string, extra: Partial<SentReport> = {}) => {
    const t = templates.find((x) => x.id === templateId) ?? sys(templateId);
    const scope = { kind, id: scopeId };
    const c = { ...ctx, asOf: at };
    const pids = scopeProjects(c, scope, portfolios);
    const period = periodOf("lastWeek", thr, undefined, addDays(at, 1));
    const d = buildData(c, scope, period, pids);
    const hidden = new Set(DEFAULT_REPORT_SETTINGS.hidden[audience]);
    const r: SentReport = {
      id: `sr-${sent.length + 1}`,
      number: sent.length + 1,
      templateId: t.id,
      templateName: t.name,
      sections: t.sections,
      scope,
      scopeLabel: kind === "portfolio" ? portfolios.find((p) => p.id === scopeId)!.name : s.projects.find((p) => p.id === scopeId)!.name,
      period: { key: "lastWeek", from: period.from, to: period.to, label: `Week · ${rangeLabel(period.from, period.to)}` },
      audience,
      recipients,
      message: "",
      narrative: draftNarrative(t, d, hidden),
      sentAt: `${addDays(at, 1)}T09:00:00`,
      sentBy,
      version: 1,
      correctionOf: null,
      correctedBy: null,
      commitments: commitmentsOf(c, pids),
      frozen: freeze(c, pids),
      ...extra,
    };
    sent.push(r);
    return r;
  };
  // Monthly executive summaries with the dates that were promised at the time.
  const promised: [string, Record<string, string>][] = [
    ["2026-07-31", { m8: "2026-09-15", m9: "2026-10-20", m2: "2026-08-31", "r-pnu-100": "2026-08-31", m4: "2026-11-30", "r-cg-090": "2026-11-30", m6: "2026-06-30", "r-go-100": "2026-06-30", "r-ts-100": "2026-08-15" }],
    ["2026-08-31", { m8: "2026-09-15", m9: "2026-10-20", m10: "2026-11-15", m2: "2026-09-30", "r-pnu-100": "2026-09-30", m4: "2026-11-30", "r-cg-090": "2026-11-30", m6: "2026-09-30", "r-go-100": "2026-09-30", "r-ts-100": "2026-09-15" }],
    ["2026-09-30", { m9: "2026-10-20", m10: "2026-11-15", m11: "2026-11-30", m2: "2026-10-31", "r-pnu-100": "2026-10-31", m4: "2026-11-30", "r-cg-090": "2026-11-30", m7: "2027-01-31", "r-ts-100": "2026-10-15" }],
    ["2026-10-31", { m10: "2026-11-15", m11: "2026-11-30", m2: "2026-11-30", "r-pnu-100": "2026-11-30", m4: "2026-12-20", "r-cg-090": "2026-12-20", m7: "2027-01-31", "r-ts-100": "2026-11-30" }],
    ["2026-11-30", { m2: "2026-12-31", "r-pnu-100": "2026-12-31", m4: "2026-12-20", "r-cg-090": "2026-12-20", m7: "2027-02-15", "r-ts-100": "2026-12-31" }],
  ];
  const exec = [{ kind: "user" as const, id: "u-ahmed" }, { kind: "user" as const, id: "u-rana" }];
  promised.forEach(([at, dates]) => {
    const r = mk("tt-exec-weekly", "pf-all", "portfolio", at, "Executive", exec, "u-rana");
    r.period = { key: "lastMonth", from: `${at.slice(0, 8)}01`, to: at, label: `Month · ${rangeLabel(`${at.slice(0, 8)}01`, at)}` };
    const lookup = (id: string) => s.milestones.find((m) => m.id === id) ?? s.releases.find((x) => x.id === id);
    r.commitments = Object.entries(dates).map(([id, date]): Commitment => {
      const x = lookup(id)!;
      const isM = "title" in x;
      return { kind: isM ? "milestone" : "release", refId: id, projectId: x.projectId, label: isM ? (x as { title: string }).title : `v${(x as { version: string }).version} ${(x as { name: string }).name}`, date };
    });
  });
  // Last four weekly exception reports (sent by the schedule).
  const pmo = [{ kind: "user" as const, id: "u-rana" }, { kind: "user" as const, id: "u-ahmed" }, { kind: "user" as const, id: "u-fatima" }];
  for (let i = 4; i >= 1; i--) mk("sys-exceptions", "pf-all", "portfolio", addDays(ws, -1 - (i - 1) * 7), "PMO", pmo, "schedule", { scheduleId: "sch-exc" });
  // Client updates for NITC, with one correction.
  const nitc = [{ kind: "email" as const, id: "jane.smith@nitc.example" }, { kind: "user" as const, id: "u-fatima" }];
  const c1 = mk("tt-client", "pf-nitc", "portfolio", addDays(ws, -11), "Client", nitc, "u-fatima");
  const c2 = mk("tt-client", "pf-nitc", "portfolio", addDays(ws, -11), "Client", nitc, "u-fatima", { version: 2, correctionOf: c1.id, message: "Correction: the Marketplace Beta date in the first version was wrong.", sentAt: `${addDays(ws, -9)}T15:30:00` });
  c1.correctedBy = c2.id;
  mk("tt-client", "pf-nitc", "portfolio", addDays(ws, -4), "Client", nitc, "schedule", { scheduleId: "sch-client" });
  // The old free-text update stays in the archive.
  const legacy = s.reports.find((r) => r.status === "Sent");
  if (legacy) {
    sent.push({ id: "sr-legacy-1", number: 0, templateId: "legacy", templateName: "Status update (text)", sections: [], scope: { kind: "project", id: legacy.projectId }, scopeLabel: s.projects.find((p) => p.id === legacy.projectId)?.name ?? "", period: { key: "custom", from: legacy.sentAt!, to: legacy.sentAt!, label: fmt(legacy.sentAt!) }, audience: "Client", recipients: [{ kind: "email", id: "jane.smith@nitc.example" }], message: "", narrative: legacy.title, sentAt: `${legacy.sentAt}T08:00:00`, sentBy: legacy.authorId, version: 1, correctionOf: null, correctedBy: null, commitments: [], body: legacy.body });
  }
  sent.sort((a, b) => a.sentAt.localeCompare(b.sentAt)).forEach((r, i) => (r.number = i + 1));

  const now = new Date();
  const sch = (x: Omit<Schedule, "nextRunAt" | "createdAt" | "lastStatus">): Schedule => ({ ...x, nextRunAt: nextRun(x, now), createdAt: "2026-10-05", lastStatus: x.lastRunAt ? "sent" : null });
  const schedules: Schedule[] = [
    sch({ id: "sch-exc", templateId: "sys-exceptions", scope: { kind: "portfolio", id: "pf-all" }, audience: "PMO", cadence: "weekly", day: "Monday", time: "09:00", timezone: "Asia/Riyadh", recipients: pmo, message: "", ownerId: "u-rana", personal: false, paused: false, lastRunAt: `${addDays(ws, 0)}T09:00:00` }),
    sch({ id: "sch-client", templateId: "tt-client", scope: { kind: "portfolio", id: "pf-nitc" }, audience: "Client", cadence: "weekly", day: "Thursday", time: "10:00", timezone: "Asia/Riyadh", recipients: nitc, message: "Your weekly update from Opex.", ownerId: "u-fatima", personal: false, paused: false, lastRunAt: `${addDays(ws, -4)}T10:00:00` }),
    sch({ id: "sch-exec", templateId: "tt-exec-weekly", scope: { kind: "portfolio", id: "pf-exec" }, audience: "Executive", cadence: "monthly", day: "1", time: "08:00", timezone: "Asia/Riyadh", recipients: exec, message: "", ownerId: "u-rana", personal: false, paused: true, lastRunAt: "2026-11-01T08:00:00" }),
    sch({ id: "sub-gates", templateId: "sys-gates", scope: { kind: "portfolio", id: "pf-dt" }, audience: "PMO", cadence: "monthly", day: "1", time: "09:00", timezone: "Asia/Riyadh", recipients: [{ kind: "user", id: "u-rana" }], message: "", ownerId: "u-rana", personal: true, paused: false, lastRunAt: "2026-12-01T09:00:00" }),
    sch({ id: "sub-kpi", templateId: "sys-kpi", scope: { kind: "project", id: "p-mobile" }, audience: "Team", cadence: "weekly", day: "Sunday", time: "08:30", timezone: "Asia/Riyadh", recipients: [{ kind: "user", id: "u-kareem" }], message: "", ownerId: "u-kareem", personal: true, paused: false, lastRunAt: null }),
  ];

  return {
    ...s,
    portfolios,
    reportSettings: DEFAULT_REPORT_SETTINGS,
    reportTemplates: templates,
    sentReports: sent,
    reportSchedules: schedules,
    reportSnapshots: snapshots,
    reportPrefs: { "u-rana": { favourites: ["sys-exceptions", "tt-exec-weekly"], recent: [{ templateId: "sys-exceptions", scope: { kind: "portfolio", id: "pf-all" }, at: `${today}T08:10:00` }, { templateId: "sys-status", scope: { kind: "project", id: "p-pnu" }, at: `${addDays(today, -1)}T16:00:00` }, { templateId: "sys-readiness", scope: { kind: "release", id: "r-cg-090" }, at: `${addDays(today, -2)}T11:20:00` }], alerts: { projectRed: true, gateWaiting: true } } },
  };
}
