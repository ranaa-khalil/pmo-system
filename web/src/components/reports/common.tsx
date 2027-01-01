"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button, Field, Input, Modal, Select, Textarea, cx } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { AppState } from "@/lib/types";
import type { Audience, PeriodKey, Recipient, ReportTemplate, Schedule, ScopeKind, ScopeRef } from "@/lib/report-types";
import { AUDIENCES } from "@/lib/report-types";
import { buildData, cadenceLabel, canSeePortfolio, hiddenFor, periodOf, scopeProjects, PERIOD_LABEL } from "@/lib/reporting";

export const encScope = (s: ScopeRef) => `${s.kind}:${s.id}`;
export const decScope = (v: string | null | undefined): ScopeRef | null => {
  if (!v) return null;
  const [kind, ...rest] = v.split(":");
  return kind && rest.length ? { kind: kind as ScopeKind, id: rest.join(":") } : null;
};
export const viewHref = (templateId: string, scope: ScopeRef, extra: Record<string, string> = {}) => `/reports/view?${new URLSearchParams({ t: templateId, scope: encScope(scope), ...extra }).toString()}`;

export function scopeLabel(st: AppState, s: ScopeRef): string {
  if (s.kind === "portfolio") return st.portfolios.find((p) => p.id === s.id)?.name ?? "Portfolio";
  if (s.kind === "project") return st.projects.find((p) => p.id === s.id)?.name ?? "Project";
  const r = st.releases.find((x) => x.id === s.id);
  return r ? `${st.projects.find((p) => p.id === r.projectId)?.name} v${r.version} ${r.name}` : "Release";
}

/** Scopes this person can run a template for. */
export function scopeOptions(st: AppState, t: ReportTemplate, role: string) {
  const out: { group: string; value: string; label: string }[] = [];
  if (t.scopes.includes("portfolio")) st.portfolios.filter((p) => canSeePortfolio(p, st.currentUserId, role)).forEach((p) => out.push({ group: "Portfolios", value: encScope({ kind: "portfolio", id: p.id }), label: p.name }));
  if (t.scopes.includes("project")) st.projects.forEach((p) => out.push({ group: "Projects", value: encScope({ kind: "project", id: p.id }), label: p.name }));
  if (t.scopes.includes("release"))
    st.releases.forEach((r) => out.push({ group: "Releases", value: encScope({ kind: "release", id: r.id }), label: `${st.projects.find((p) => p.id === r.projectId)?.name} · v${r.version} ${r.name} (${r.phase})` }));
  return out;
}
export function defaultScope(st: AppState, t: ReportTemplate, role: string): ScopeRef {
  const o = scopeOptions(st, t, role);
  if (t.scopes.includes("release")) {
    const r = st.releases.find((x) => x.gate) ?? st.releases.find((x) => x.phase === "UAT") ?? st.releases[0];
    if (r) return { kind: "release", id: r.id };
  }
  return decScope(o[0]?.value) ?? { kind: "portfolio", id: "pf-all" };
}

export function ScopeSelect({ t, value, onChange, className }: { t: ReportTemplate; value: ScopeRef; onChange: (s: ScopeRef) => void; className?: string }) {
  const { state } = useStore();
  const { role } = useReporting();
  const opts = scopeOptions(state, t, role);
  const groups = [...new Set(opts.map((o) => o.group))];
  return (
    <Select aria-label="Scope" value={encScope(value)} onChange={(e) => onChange(decScope(e.target.value)!)} className={className}>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {opts.filter((o) => o.group === g).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

export const PERIOD_KEYS: PeriodKey[] = ["thisWeek", "lastWeek", "thisMonth", "lastMonth", "thisQuarter", "custom"];

/** Live data for a template, scope, period and audience. */
export function useLiveReport(t: ReportTemplate | undefined, scope: ScopeRef, periodKey: PeriodKey, custom: { from: string; to: string } | undefined, audience: Audience) {
  const { state } = useStore();
  const rep = useReporting();
  return useMemo(() => {
    if (!t) return null;
    const ctx = rep.ctx(scope);
    const pids = scopeProjects(ctx, scope, state.portfolios);
    const period = periodOf(periodKey, ctx.thresholds, custom);
    const d = buildData(ctx, scope, period, pids);
    return { d, hidden: hiddenFor(state.reportSettings, audience), ctx };
  }, [t, scope, periodKey, custom, audience, state, rep]);
}

/* ── Recipients ─────────────────────────────── */

export function RecipientPicker({ value, onChange, audience }: { value: Recipient[]; onChange: (v: Recipient[]) => void; audience: Audience }) {
  const { state } = useStore();
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const add = () => {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return setErr("Enter a valid email address.");
    if (value.some((r) => r.id === e)) return setErr("Already added.");
    onChange([...value, { kind: "email", id: e }]);
    setEmail("");
    setErr("");
  };
  const users = state.users.filter((u) => u.active && !value.some((r) => r.id === u.id));
  const clientEmails = state.clients.map((c) => (c as { contactEmail?: string }).contactEmail).filter(Boolean) as string[];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {value.map((r) => (
          <span key={r.id} className="inline-flex h-7 items-center gap-1 rounded-full bg-hover pl-2.5 pr-1 text-[13px]">
            {r.kind === "user" ? state.users.find((u) => u.id === r.id)?.name ?? r.id : r.id}
            <button type="button" aria-label={`Remove ${r.id}`} onClick={() => onChange(value.filter((x) => x.id !== r.id))} className="flex size-5 items-center justify-center rounded-full hover:bg-active">
              <X size={12} />
            </button>
          </span>
        ))}
        {!value.length && <span className="text-[13px] text-muted">No recipients yet.</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Add a team member" value="" onChange={(e) => e.target.value && onChange([...value, { kind: "user", id: e.target.value }])} className="w-48">
          <option value="">Add a team member…</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} · {u.role}
            </option>
          ))}
        </Select>
        <Input aria-label="Add by email" placeholder={audience === "Client" ? "client@company.com" : "name@company.com"} value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} className="w-56" list="rcpt-emails" />
        <datalist id="rcpt-emails">{clientEmails.map((e) => <option key={e} value={e} />)}</datalist>
        <Button size="sm" variant="secondary" onClick={add}>
          Add
        </Button>
      </div>
      {err && <p className="text-xs text-tone-red">{err}</p>}
    </div>
  );
}

/* ── Schedule dialog (also used to subscribe yourself) ── */

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export function ScheduleDialog({ open, onClose, t, scope, audience, personal, existing }: { open: boolean; onClose: () => void; t: ReportTemplate; scope: ScopeRef; audience: Audience; personal?: boolean; existing?: Schedule }) {
  const { state, actions } = useStore();
  const thr = useReporting().thresholdsFor(scope);
  const me = state.currentUserId;
  const [cadence, setCadence] = useState<Schedule["cadence"]>(existing?.cadence ?? (t.defaultPeriod.includes("Month") || t.defaultPeriod === "thisQuarter" ? "monthly" : "weekly"));
  const [day, setDay] = useState(existing?.day ?? thr.sendDay);
  const [time, setTime] = useState(existing?.time ?? thr.sendTime);
  const aud: Audience = existing?.audience ?? audience;
  const [rcpt, setRcpt] = useState<Recipient[]>(existing?.recipients ?? [{ kind: "user", id: me }]);
  const [msg, setMsg] = useState(existing?.message ?? "");
  const [err, setErr] = useState("");
  const isPersonal = personal ?? existing?.personal ?? false;
  const save = () => {
    if (!isPersonal && !rcpt.length) return setErr("Add at least one recipient.");
    actions.saveSchedule({ id: existing?.id, templateId: t.id, scope, audience: isPersonal ? audience : aud, cadence, day: cadence === "monthly" ? (WEEKDAYS.includes(day) ? "1" : day) : WEEKDAYS.includes(day) ? day : "Monday", time, timezone: thr.timezone, recipients: isPersonal ? [{ kind: "user", id: me }] : rcpt, message: msg, ownerId: existing?.ownerId ?? me, personal: isPersonal, paused: existing?.paused ?? false });
    onClose();
  };
  const preview = cadenceLabel({ cadence, day: cadence === "monthly" ? (WEEKDAYS.includes(day) ? "1" : day) : WEEKDAYS.includes(day) ? day : "Monday", time, timezone: thr.timezone });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isPersonal ? `Subscribe to ${t.name}` : existing ? "Edit schedule" : `Schedule ${t.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            {isPersonal ? "Subscribe" : "Save schedule"}
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">
        {scopeLabel(state, scope)} · {preview}. {cadence === "monthly" ? "Covers the previous month." : "Covers the previous week."} Every copy is kept in the report's History.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="How often">
          {(id) => (
            <Select id={id} value={cadence} onChange={(e) => setCadence(e.target.value as Schedule["cadence"])}>
              <option value="weekly">Weekly</option>
              <option value="fortnightly">Every two weeks</option>
              <option value="monthly">Monthly</option>
            </Select>
          )}
        </Field>
        <Field label={cadence === "monthly" ? "Day of month" : "Day"}>
          {(id) =>
            cadence === "monthly" ? (
              <Select id={id} value={WEEKDAYS.includes(day) ? "1" : day} onChange={(e) => setDay(e.target.value)}>
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i} value={String(i + 1)}>
                    {i + 1}
                  </option>
                ))}
              </Select>
            ) : (
              <Select id={id} value={WEEKDAYS.includes(day) ? day : "Monday"} onChange={(e) => setDay(e.target.value)}>
                {WEEKDAYS.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </Select>
            )
          }
        </Field>
        <Field label={`Time (${thr.timezone})`}>{(id) => <Input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
      </div>
      {!isPersonal && (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Send to</span>
            <RecipientPicker value={rcpt} onChange={(v) => (setRcpt(v), setErr(""))} audience={aud} />
            {err && <p className="text-xs text-tone-red">{err}</p>}
          </div>
          <Field label="Message" optional>
            {(id) => <Textarea id={id} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Added above the report in the email" />}
          </Field>
        </>
      )}
      {isPersonal && <p className="text-[13px]">You&apos;ll get it by email. Unsubscribe any time from My schedules.</p>}
    </Modal>
  );
}

export function PeriodSelect({ value, onChange }: { value: PeriodKey; onChange: (v: PeriodKey) => void }) {
  return (
    <Select aria-label="Period" value={value} onChange={(e) => onChange(e.target.value as PeriodKey)} className="w-40">
      {PERIOD_KEYS.map((k) => (
        <option key={k} value={k}>
          {PERIOD_LABEL[k]}
        </option>
      ))}
    </Select>
  );
}

export function AudienceTag({ a, className }: { a: Audience; className?: string }) {
  const tone: Record<Audience, string> = { Executive: "bg-tone-purple-bg text-tone-purple", PMO: "bg-tone-blue-bg text-tone-blue", Team: "bg-tone-green-bg text-tone-green", Client: "bg-tone-orange-bg text-tone-orange" };
  return <span className={cx("inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium", tone[a], className)}>{a}</span>;
}

export const AUD_LABEL: Record<Audience, string> = { Executive: "For leadership", PMO: "For the PMO", Team: "For delivery teams", Client: "For clients" };
