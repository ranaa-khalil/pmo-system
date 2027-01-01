import type { AppState } from "./types";
import type { Audience, Portfolio, Recipient, ReportPrefs, ReportSettings, ReportTemplate, Schedule, ScopeRef, SentReport, Thresholds } from "./report-types";
import { addDays, buildData, commitmentsOf, draftNarrative, effectiveThresholds, freeze, liveCtx, nextRun, periodOf, rangeLabel, scopeProjects, snapshotAt, weekStart, hiddenFor } from "./reporting";
import { SYSTEM_TEMPLATES } from "./report-catalog";
import { todayISO } from "./dates";

type Mutate = (fn: (s: AppState) => AppState, log?: { text: string; projectId?: string | null; actorId?: string }) => void;
type ToastFn = (text: string, opts?: { tone?: "default" | "success" | "error"; undo?: () => void }) => void;

const prefsOf = (st: AppState, uid: string): ReportPrefs => st.reportPrefs[uid] ?? { favourites: [], recent: [], alerts: { projectRed: true, gateWaiting: true } };

export function templatesOf(st: AppState, system: ReportTemplate[] = SYSTEM_TEMPLATES): ReportTemplate[] {
  const replaced = new Set(st.reportTemplates.filter((t) => t.replaces && t.status === "published").map((t) => t.replaces));
  return [...system.filter((t) => !replaced.has(t.id)), ...st.reportTemplates];
}

export interface GenerateInput {
  templateId: string;
  scope: ScopeRef;
  periodKey: SentReport["period"]["key"];
  custom?: { from: string; to: string };
  audience: Audience;
  recipients: Recipient[];
  message: string;
  narrative?: string;
  sentBy: string;
  scheduleId?: string;
  correctionOf?: string | null;
}

/** Build a locked, sent report from live data. */
export function generate(st: AppState, input: GenerateInput, system: { templates?: ReportTemplate[]; thresholds: Thresholds }): SentReport {
  const all = templatesOf(st, system.templates);
  const t = all.find((x) => x.id === input.templateId) ?? all.find((x) => x.replaces === input.templateId);
  if (!t) throw new Error("Template no longer exists");
  const pf = input.scope.kind === "portfolio" ? st.portfolios.find((p) => p.id === input.scope.id) : null;
  const thr = effectiveThresholds(system.thresholds, st.reportSettings, pf);
  const ctx = liveCtx(st, st.reportSnapshots, st.sentReports, thr);
  const pids = scopeProjects(ctx, input.scope, st.portfolios);
  const period = periodOf(input.periodKey, thr, input.custom);
  const d = buildData(ctx, input.scope, period, pids);
  const hidden = hiddenFor(st.reportSettings, input.audience);
  const label = input.scope.kind === "portfolio" ? pf?.name ?? "All projects" : input.scope.kind === "project" ? st.projects.find((p) => p.id === input.scope.id)?.name ?? "" : (() => { const r = st.releases.find((x) => x.id === input.scope.id); return r ? `${st.projects.find((p) => p.id === r.projectId)?.name} v${r.version}` : ""; })();
  const orig = input.correctionOf ? st.sentReports.find((r) => r.id === input.correctionOf) : null;
  return {
    id: `sr-${Math.random().toString(36).slice(2, 9)}`,
    number: Math.max(0, ...st.sentReports.map((r) => r.number)) + 1,
    templateId: t.id,
    templateName: t.name,
    sections: t.sections,
    scope: input.scope,
    scopeLabel: label,
    period: { key: input.periodKey, from: period.from, to: period.to, label: period.label },
    audience: input.audience,
    recipients: input.recipients,
    message: input.message,
    narrative: input.narrative ?? draftNarrative(t, d, hidden),
    sentAt: new Date().toISOString(),
    sentBy: input.sentBy,
    scheduleId: input.scheduleId,
    version: orig ? orig.version + 1 : 1,
    correctionOf: orig?.id ?? null,
    correctedBy: null,
    commitments: commitmentsOf(ctx, pids),
    frozen: freeze(ctx, pids),
  };
}

export function reportActions(get: () => AppState, mutate: Mutate, toast: ToastFn, uid: (p: string) => string) {
  const me = () => get().currentUserId;
  return {
    /* Portfolios */
    savePortfolio(p: Omit<Portfolio, "id" | "createdAt"> & { id?: string }): string {
      const id = p.id ?? uid("pf");
      const exists = get().portfolios.some((x) => x.id === id);
      mutate((st) => ({ ...st, portfolios: exists ? st.portfolios.map((x) => (x.id === id ? { ...x, ...p, id } : x)) : [...st.portfolios, { ...p, id, createdAt: todayISO() }] }), { text: `${exists ? "updated" : "created"} portfolio “${p.name}”` });
      toast(exists ? "Portfolio saved" : "Portfolio created", { tone: "success" });
      return id;
    },
    deletePortfolio(id: string) {
      const prev = get();
      const p = prev.portfolios.find((x) => x.id === id);
      mutate((st) => ({ ...st, portfolios: st.portfolios.filter((x) => x.id !== id), reportSchedules: st.reportSchedules.filter((s) => !(s.scope.kind === "portfolio" && s.scope.id === id)) }), { text: `deleted portfolio “${p?.name}”` });
      toast("Portfolio deleted");
    },

    /* Settings */
    updateReportSettings(p: Partial<ReportSettings>, label = "Saved") {
      mutate((st) => ({ ...st, reportSettings: { ...st.reportSettings, ...p } }), { text: `changed report settings: ${label.toLowerCase()}` });
      toast(`${label} · applies to the next reports, not to sent ones`, { tone: "success" });
    },

    /* Templates */
    saveTemplate(t: ReportTemplate): string {
      const exists = get().reportTemplates.some((x) => x.id === t.id);
      mutate((st) => ({ ...st, reportTemplates: exists ? st.reportTemplates.map((x) => (x.id === t.id ? { ...t, updatedAt: todayISO() } : x)) : [...st.reportTemplates, { ...t, updatedAt: todayISO() }] }), { text: `${t.status === "published" ? "published" : "saved draft of"} template “${t.name}”` });
      toast(t.status === "published" ? "Template published" : "Draft saved", { tone: "success" });
      return t.id;
    },
    deleteTemplate(id: string) {
      const t = get().reportTemplates.find((x) => x.id === id);
      mutate((st) => ({ ...st, reportTemplates: st.reportTemplates.filter((x) => x.id !== id) }), { text: `deleted template “${t?.name}”` });
      toast(t?.replaces ? "Adjustments removed · the system template is back" : "Template deleted");
    },

    /* Sending */
    sendNow(input: Omit<GenerateInput, "sentBy">, system: { templates?: ReportTemplate[]; thresholds: Thresholds }): string {
      const r = generate(get(), { ...input, sentBy: me() }, system);
      mutate(
        (st) => ({ ...st, sentReports: [...st.sentReports.map((x) => (x.id === r.correctionOf ? { ...x, correctedBy: r.id } : x)), r] }),
        { text: r.correctionOf ? `sent a correction of report #${st0Num(get(), r.correctionOf)}` : `sent “${r.templateName}” for ${r.scopeLabel} to ${r.recipients.length} recipient${r.recipients.length === 1 ? "" : "s"}` },
      );
      toast(r.correctionOf ? "Correction sent · linked to the original" : "Sent · this copy is now locked", { tone: "success" });
      return r.id;
    },

    /* Schedules */
    saveSchedule(x: Omit<Schedule, "id" | "nextRunAt" | "createdAt" | "lastRunAt" | "lastStatus"> & { id?: string }): string {
      const id = x.id ?? uid("sch");
      const exists = get().reportSchedules.some((s) => s.id === id);
      const full = (old?: Schedule): Schedule => ({ lastRunAt: null, lastStatus: null, createdAt: todayISO(), ...old, ...x, id, nextRunAt: nextRun(x) });
      mutate((st) => ({ ...st, reportSchedules: exists ? st.reportSchedules.map((s) => (s.id === id ? full(s) : s)) : [...st.reportSchedules, full()] }), { text: x.personal ? "subscribed to a report" : `${exists ? "updated" : "scheduled"} a report` });
      toast(x.personal ? "Subscribed · you'll get it by email" : exists ? "Schedule saved" : "Scheduled", { tone: "success" });
      return id;
    },
    pauseSchedule(id: string, paused: boolean) {
      mutate((st) => ({ ...st, reportSchedules: st.reportSchedules.map((s) => (s.id === id ? { ...s, paused, nextRunAt: paused ? s.nextRunAt : nextRun(s) } : s)) }));
      toast(paused ? "Paused" : "Resumed");
    },
    deleteSchedule(id: string) {
      const s = get().reportSchedules.find((x) => x.id === id);
      mutate((st) => ({ ...st, reportSchedules: st.reportSchedules.filter((x) => x.id !== id) }));
      toast(s?.personal ? "Unsubscribed" : "Schedule deleted");
    },
    /** Run due schedules (and one on demand). A failed run notifies the owner and retries once. */
    runSchedules(system: { templates?: ReportTemplate[]; thresholds: Thresholds }, onlyId?: string): number {
      const st0 = get();
      const now = new Date();
      const due = st0.reportSchedules.filter((s) => (onlyId ? s.id === onlyId : !s.paused && new Date(s.nextRunAt) <= now));
      if (!due.length) return 0;
      const made: SentReport[] = [];
      const results: Record<string, "sent" | "failed"> = {};
      for (const s of due) {
        let r: SentReport | null = null;
        for (let attempt = 0; attempt < 2 && !r; attempt++) {
          try {
            const scopeOk = s.scope.kind !== "portfolio" || st0.portfolios.some((p) => p.id === s.scope.id);
            if (!scopeOk) throw new Error("Portfolio no longer exists");
            r = generate({ ...st0, sentReports: [...st0.sentReports, ...made] }, { templateId: s.templateId, scope: s.scope, periodKey: s.cadence === "monthly" ? "lastMonth" : "lastWeek", audience: s.audience, recipients: s.recipients, message: s.message, sentBy: "schedule", scheduleId: s.id }, system);
          } catch {
            r = null;
          }
        }
        if (r) made.push(r);
        results[s.id] = r ? "sent" : "failed";
      }
      mutate((st) => ({
        ...st,
        sentReports: [...st.sentReports, ...made],
        reportSchedules: st.reportSchedules.map((s) => (results[s.id] ? { ...s, lastRunAt: now.toISOString(), lastStatus: results[s.id]!, nextRunAt: nextRun(s, now) } : s)),
        activity: [
          ...due.map((s) => ({ id: uid("a"), at: now.toISOString(), actorId: s.ownerId, projectId: null, text: results[s.id] === "sent" ? `scheduled report sent: “${made.find((m) => m.scheduleId === s.id)?.templateName}”` : "scheduled report failed after a retry · check the schedule" })),
          ...st.activity,
        ].slice(0, 300),
      }));
      return made.length;
    },
    /** Keep a weekly snapshot for every finished week, so next period can show movement. */
    captureSnapshots(thresholds: Thresholds) {
      const st0 = get();
      const thr = effectiveThresholds(thresholds, st0.reportSettings, null);
      const lastEnd = addDays(weekStart(todayISO(), thr.periodStart), -1);
      if (st0.reportSnapshots.some((s) => s.periodEnd === lastEnd)) return;
      const snap = snapshotAt(liveCtx(st0, st0.reportSnapshots, [], thr), lastEnd);
      mutate((st) => ({ ...st, reportSnapshots: [...st.reportSnapshots, snap].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).slice(-26) }));
    },

    /* Personal */
    toggleFavourite(templateId: string) {
      mutate((st) => {
        const p = prefsOf(st, st.currentUserId);
        const favourites = p.favourites.includes(templateId) ? p.favourites.filter((x) => x !== templateId) : [...p.favourites, templateId];
        return { ...st, reportPrefs: { ...st.reportPrefs, [st.currentUserId]: { ...p, favourites } } };
      });
    },
    markOpened(templateId: string, scope: ScopeRef) {
      mutate((st) => {
        const p = prefsOf(st, st.currentUserId);
        const recent = [{ templateId, scope, at: new Date().toISOString() }, ...p.recent.filter((r) => !(r.templateId === templateId && r.scope.id === scope.id))].slice(0, 8);
        return { ...st, reportPrefs: { ...st.reportPrefs, [st.currentUserId]: { ...p, recent } } };
      });
    },
    setAlertPrefs(a: ReportPrefs["alerts"]) {
      mutate((st) => ({ ...st, reportPrefs: { ...st.reportPrefs, [st.currentUserId]: { ...prefsOf(st, st.currentUserId), alerts: a } } }));
      toast("Alert settings saved", { tone: "success" });
    },
  };
}
const st0Num = (st: AppState, id: string) => st.sentReports.find((r) => r.id === id)?.number ?? "";
export { prefsOf, rangeLabel };
