"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, CircleAlert, Minus, X } from "lucide-react";
import { cx, Tag } from "@/components/ui";
import type { AppState } from "@/lib/types";
import { GATE_KEEPER, ITEM_PHASES, RELEASE_PHASES } from "@/lib/types";
import type { DataCategory, Rag, ExceptionType } from "@/lib/report-types";
import { EXCEPTION_TYPES } from "@/lib/report-types";
import { CAT_OF, RAG_LABEL, TYPE_LABEL, addDays, days, fmt, kpiGap, kpiValueAt, outcomeOf, phaseIdx, shipped, tr, visibleEx, type Change, type ReportData } from "@/lib/reporting";
import { gateChecks } from "@/lib/selectors";

export interface WProps {
  d: ReportData;
  hidden: Set<DataCategory>;
  lang: "en" | "ar";
  /** Internal links work; off for client audiences, print and locked previews to clients. */
  drill: boolean;
}

/* ── Small building blocks ─────────────────────── */

export const RAG_TONE: Record<Rag, "red" | "orange" | "green"> = { Red: "red", Amber: "orange", Green: "green" };
const RAG_FILL: Record<Rag, string> = { Red: "var(--fill-red)", Amber: "var(--fill-orange)", Green: "var(--fill-green)" };
const CHANGE_TONE: Record<Change, "red" | "orange" | "gray" | "green" | "blue"> = { New: "red", Worse: "orange", Same: "gray", Better: "green", "First period": "blue" };

export function RagTag({ rag, lang }: { rag: Rag; lang: "en" | "ar" }) {
  return (
    <Tag tone={RAG_TONE[rag]}>
      <span className="size-1.5 rounded-full" style={{ background: RAG_FILL[rag] }} aria-hidden />
      {tr(lang, RAG_LABEL[rag])}
    </Tag>
  );
}
export function ChangeTag({ c, lang }: { c: Change; lang: "en" | "ar" }) {
  const icon = c === "Worse" ? <ArrowDown size={11} /> : c === "Better" ? <ArrowUp size={11} /> : c === "Same" ? <Minus size={11} /> : null;
  return (
    <Tag tone={CHANGE_TONE[c]}>
      {icon}
      {tr(lang, c)}
    </Tag>
  );
}
function Drill({ href, drill, children, className }: { href: string; drill: boolean; children: ReactNode; className?: string }) {
  if (!drill) return <span className={className}>{children}</span>;
  return (
    <Link href={href} className={cx("hover:underline", className)}>
      {children}
    </Link>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">{children}</p>;
}
function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "red" | "orange" | "green" }) {
  return (
    <div className="rounded-lg border border-line px-4 py-3">
      <div className="flex items-center gap-1.5 text-xs text-muted">
        {tone && <span className="size-2 rounded-full" style={{ background: `var(--fill-${tone})` }} aria-hidden />}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}
/** "last week", "last month"… for the comparison period. */
const prevWord = (d: ReportData) => (d.period.key.endsWith("Week") ? "last week" : d.period.key.endsWith("Month") ? "last month" : d.period.key === "thisQuarter" ? "last quarter" : "last period");
const delta = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const pname = (d: ReportData, pid: string) => d.ctx.projects.find((p) => p.id === pid)?.name ?? "";
const uname = (d: ReportData, id: string | null | undefined) => d.ctx.users.find((u) => u.id === id)?.name ?? "Unassigned";
const asState = (d: ReportData) => d.ctx as unknown as AppState;

/** Horizontal bars, labels left, values right. Text stays in text inks; the bar carries the colour. */
function HBars({ rows, max, unit = "", fill = "var(--fill-blue)" }: { rows: { label: ReactNode; value: number; note?: string; fill?: string }[]; max?: number; unit?: string; fill?: string }) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(90px,160px)_1fr_auto] items-center gap-3 text-[13px]" title={`${typeof r.label === "string" ? r.label : ""}: ${r.value}${unit}${r.note ? ` · ${r.note}` : ""}`}>
          <div className="truncate text-muted">{r.label}</div>
          <div className="h-3 rounded-r bg-transparent">
            <div className="h-3 rounded-r-[4px]" style={{ width: `${Math.max(r.value ? 2 : 0, (r.value / m) * 100)}%`, background: r.fill ?? fill }} />
          </div>
          <div dir="ltr" className="w-14 text-right tabular-nums">
            {r.value}
            {unit}
          </div>
        </div>
      ))}
    </div>
  );
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => n <= x + 1e-9) ?? 10) * p;
}

/** Line chart for 1–3 series on one axis, with point tooltips. */
function Lines({ labels, series, max = 100, unit = "%", height = 190, width = 900 }: { labels: string[]; series: { name: string; values: (number | null)[]; color: string; dashed?: boolean }[]; max?: number; unit?: string; height?: number; width?: number }) {
  const W = width,
    H = height,
    L = 34,
    B = 22,
    T = 10;
  max = niceMax(max);
  const x = (i: number) => L + (i * (W - L - 12)) / Math.max(1, labels.length - 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={series.map((s) => s.name).join(", ")}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - 8} y1={y(max * f)} y2={y(max * f)} stroke="var(--line)" />
            <text x={L - 6} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill="var(--faint)">
              {Math.round(max * f)}
              {unit}
            </text>
          </g>
        ))}
        {labels.map((l, i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--faint)">
            {l}
          </text>
        ))}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)] as const)).filter(Boolean) as (readonly [number, number])[];
          return (
            <g key={s.name}>
              <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" />
              {s.values.map((v, i) =>
                v === null ? null : (
                  <circle key={i} cx={x(i)} cy={y(v)} r="4" fill={s.color} stroke="var(--bg)" strokeWidth="2">
                    <title>{`${s.name} · ${labels[i]}: ${Math.round(v * 10) / 10}${unit}`}</title>
                  </circle>
                ),
              )}
            </g>
          );
        })}
      </svg>
      {series.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Widgets ───────────────────────────────────── */

function Summary({ d, hidden, lang }: WProps) {
  const counts = (h: Record<string, Rag> | null, k: Rag) => (h ? d.projectIds.filter((p) => h[p] === k).length : null);
  const ex = d.exceptions.filter(visibleEx(hidden));
  const fresh = ex.filter((e) => e.change === "New" || e.change === "Worse").length;
  const res = d.resolved.filter(visibleEx(hidden)).length;
  const t = (k: Rag) => {
    const now = counts(d.health, k)!;
    const was = counts(d.prevHealth, k);
    return { now, sub: was === null ? tr(lang, "First period") : `${delta(now - was)} vs ${prevWord(d)}` };
  };
  const r = t("Red"),
    a = t("Amber"),
    g = t("Green");
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      <Tile label={tr(lang, "Projects")} value={d.projectIds.length} sub={d.prevHealth ? "in scope" : undefined} />
      <Tile label={tr(lang, "Breached")} tone="red" value={r.now} sub={r.sub} />
      <Tile label={tr(lang, "At risk")} tone="orange" value={a.now} sub={a.sub} />
      <Tile label={tr(lang, "On track")} tone="green" value={g.now} sub={g.sub} />
      <Tile label={tr(lang, "Exceptions")} value={ex.length} sub={`${fresh} new or worse · ${res} resolved`} />
    </div>
  );
}

function HealthTrend({ d, lang }: WProps) {
  const max = Math.max(1, ...d.trend.map((t) => t.Green + t.Amber + t.Red));
  const H = 120;
  return (
    <div>
      <div className="flex items-end gap-2" style={{ height: H + 20 }}>
        {d.trend.map((t, i) => {
          const tot = t.Green + t.Amber + t.Red;
          return (
            <div key={i} className="flex flex-1 flex-col items-center gap-1" title={tot ? `${t.label}: ${t.Red} breached, ${t.Amber} at risk, ${t.Green} on track` : `${t.label}: no data`}>
              <div className="flex w-full max-w-[42px] flex-col-reverse gap-[2px]" style={{ height: H }}>
                {(["Green", "Amber", "Red"] as Rag[]).map((k) =>
                  t[k] ? <div key={k} className="w-full first:rounded-b-none last:rounded-t-[4px]" style={{ height: (t[k] / max) * (H - 6), background: RAG_FILL[k] }} /> : null,
                )}
                {!tot && <div className="h-full w-full rounded border border-dashed border-line" />}
              </div>
              <div className={cx("text-[10px] tabular-nums", i === d.trend.length - 1 ? "font-medium" : "text-faint")}>{i === d.trend.length - 1 ? "Now" : t.label}</div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-3 text-xs text-muted">
        {(["Red", "Amber", "Green"] as Rag[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: RAG_FILL[k] }} />
            {tr(lang, RAG_LABEL[k])}
          </span>
        ))}
      </div>
    </div>
  );
}

function Heatmap({ d, hidden, lang, drill }: WProps) {
  const types = EXCEPTION_TYPES.filter((t) => !CAT_OF[t] || !hidden.has(CAT_OF[t]!));
  const rows = [...d.projectIds].sort((a, b) => ["Red", "Amber", "Green"].indexOf(d.health[a]!) - ["Red", "Amber", "Green"].indexOf(d.health[b]!));
  const short: Record<ExceptionType, string> = { overdue: "Schedule", blocked: "Blocked", gate: "Gates", kpi: "KPIs", risk: "Risks", decision: "Decisions" };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] border-separate border-spacing-[2px] text-[13px]">
        <thead>
          <tr>
            <th className="text-left text-xs font-normal text-muted">{tr(lang, "Project")}</th>
            {types.map((t) => (
              <th key={t} className="w-[13%] text-center text-xs font-normal text-muted">
                {tr(lang, short[t])}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((pid) => (
            <tr key={pid}>
              <td className="py-1 pr-2">
                <span className="mr-2 inline-block size-2 rounded-full" style={{ background: RAG_FILL[d.health[pid]!] }} aria-label={RAG_LABEL[d.health[pid]!]} />
                <Drill href={`/projects/${pid}`} drill={drill}>
                  {pname(d, pid)}
                </Drill>
              </td>
              {types.map((t) => {
                const n = d.exceptions.filter((e) => e.projectId === pid && e.type === t);
                const hi = n.some((e) => e.severity === "high");
                return (
                  <td key={t} title={n.map((e) => e.title).join("\n") || "None"} className={cx("h-8 rounded text-center tabular-nums", n.length ? (hi ? "bg-tone-red-bg font-medium text-tone-red" : "bg-tone-orange-bg text-tone-orange") : "bg-tone-gray-bg text-faint")}>
                    {n.length || "·"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Exceptions({ d, hidden, lang, drill }: WProps) {
  const ex = d.exceptions.filter(visibleEx(hidden));
  const showOwner = !hidden.has("people");
  if (!ex.length) return <Empty>{tr(lang, "No exceptions")} · every project in scope is inside the thresholds.</Empty>;
  return (
    <div className="space-y-5">
      {EXCEPTION_TYPES.map((t) => {
        const rows = ex.filter((e) => e.type === t).sort((a, b) => (b.severity === "high" ? 1 : 0) - (a.severity === "high" ? 1 : 0) || b.age - a.age);
        if (!rows.length) return null;
        return (
          <div key={t} className="break-inside-avoid">
            <h4 className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">
              {tr(lang, TYPE_LABEL[t])} <span className="font-normal text-muted">{rows.length}</span>
            </h4>
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead className="bg-faint/5 text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-3 py-2 font-normal">{tr(lang, "Project")}</th>
                    <th className="px-3 py-2 font-normal">{tr(lang, "What's wrong")}</th>
                    <th className="px-3 py-2 font-normal">{tr(lang, "Open")}</th>
                    <th className="px-3 py-2 font-normal">{tr(lang, "Change")}</th>
                    <th className="px-3 py-2 font-normal">{tr(lang, "Decision needed")}</th>
                    {showOwner && <th className="px-3 py-2 font-normal">{tr(lang, "Owner")}</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.key} className="border-b border-line align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2">{pname(d, e.projectId)}</td>
                      <td className="px-3 py-2">
                        <Drill href={e.href} drill={drill} className="font-medium">
                          {e.title}
                        </Drill>
                        {e.severity === "high" && <CircleAlert size={13} className="ml-1 inline text-tone-red" aria-label="High" />}
                        <div className="text-xs text-muted">{t === "blocked" && hidden.has("teamDetail") ? "" : e.detail}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {e.age} {tr(lang, "days")}
                      </td>
                      <td className="px-3 py-2">
                        <ChangeTag c={e.change} lang={lang} />
                      </td>
                      <td className="px-3 py-2">{e.decisionNeeded}</td>
                      {showOwner && (
                        <td className="whitespace-nowrap px-3 py-2">
                          {uname(d, e.ownerId)}
                          <div className="text-xs text-muted">{e.ownerRole}</div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Resolved({ d, hidden, lang }: WProps) {
  const rows = d.resolved.filter(visibleEx(hidden));
  if (!d.prev) return <Empty>First period · there's nothing to compare with yet.</Empty>;
  if (!rows.length) return <Empty>Nothing came off the report since {d.period.prev.label}.</Empty>;
  return (
    <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
      {rows.map((e) => (
        <li key={e.key} className="flex items-start gap-2 px-3 py-2">
          <Check size={14} className="mt-0.5 shrink-0 text-tone-green" />
          <span className="min-w-0 flex-1">
            <span className="text-muted">{pname(d, e.projectId)} · </span>
            {e.title}
          </span>
          <Tag>{tr(lang, TYPE_LABEL[e.type])}</Tag>
        </li>
      ))}
    </ul>
  );
}

function Projects({ d, hidden, lang, drill }: WProps) {
  const ex = d.exceptions.filter(visibleEx(hidden));
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[640px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">{tr(lang, "Project")}</th>
            <th className="px-3 py-2 font-normal">Health</th>
            <th className="px-3 py-2 font-normal">Next release</th>
            <th className="px-3 py-2 text-right font-normal">Overdue</th>
            {!hidden.has("blockers") && <th className="px-3 py-2 text-right font-normal">{tr(lang, "Blocked")}</th>}
            {!hidden.has("people") && <th className="px-3 py-2 font-normal">Lead</th>}
          </tr>
        </thead>
        <tbody>
          {d.projectIds.map((pid) => {
            const p = d.ctx.projects.find((x) => x.id === pid)!;
            const next = d.ctx.releases.filter((r) => r.projectId === pid && !shipped(r)).sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
            const was = d.prevHealth?.[pid];
            return (
              <tr key={pid} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-medium">
                  <Drill href={`/projects/${pid}`} drill={drill}>
                    {p.name}
                  </Drill>
                </td>
                <td className="px-3 py-2">
                  <RagTag rag={d.health[pid]!} lang={lang} />
                  {was && was !== d.health[pid] && <span className="ml-1.5 text-xs text-muted">{["Green", "Amber", "Red"].indexOf(d.health[pid]!) > ["Green", "Amber", "Red"].indexOf(was) ? "↓ worse" : "↑ better"} than {prevWord(d)} ({tr(lang, RAG_LABEL[was]).toLowerCase()})</span>}
                </td>
                <td className="px-3 py-2">{next ? <>v{next.version} · {next.phase} · {fmt(next.targetDate)}</> : <span className="text-muted">None planned</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{ex.filter((e) => e.projectId === pid && e.type === "overdue").length}</td>
                {!hidden.has("blockers") && <td className="px-3 py-2 text-right tabular-nums">{d.ctx.items.filter((i) => i.projectId === pid && i.status === "Blocked" && (!i.blockedSince || i.blockedSince <= d.period.asOf)).length}</td>}
                {!hidden.has("people") && <td className="px-3 py-2">{uname(d, p.leadId)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* Gates */

function gateStats(d: ReportData) {
  const rels = d.ctx.releases.filter((r) => d.projectIds.includes(r.projectId));
  const transitions: { month: string; first: boolean }[] = [];
  rels.forEach((r) =>
    (r.phaseHistory ?? []).forEach((h, i, a) => {
      if (i === 0) return;
      const prev = a[i - 1]!;
      if (h.enteredAt > d.period.asOf) return;
      transitions.push({ month: h.enteredAt.slice(0, 7), first: prev.sendBacks.filter((s) => s <= h.enteredAt).length === 0 });
    }),
  );
  const waiting = rels.filter((r) => r.gate);
  const wait = waiting.map((r) => days(r.gate!.requestedAt.slice(0, 10), d.period.asOf));
  return { rels, transitions, waiting, wait };
}
function GateTiles(p: WProps) {
  const s = gateStats(p.d);
  const rate = s.transitions.length ? Math.round((s.transitions.filter((t) => t.first).length / s.transitions.length) * 100) : null;
  const sendBacks = s.rels.reduce((n, r) => n + (r.phaseHistory ?? []).reduce((m, h) => m + h.sendBacks.filter((x) => x >= p.d.period.from && x <= p.d.period.to).length, 0), 0);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Tile label="First-pass rate" value={rate === null ? "—" : `${rate}%`} sub={`${s.transitions.length} gates passed so far`} />
      <Tile label="Gates waiting" value={s.waiting.length} sub={s.waiting.length ? `longest ${Math.max(...s.wait)} days` : "none waiting"} tone={s.wait.some((w) => w > p.d.ctx.thresholds.gateWaitDays) ? "orange" : undefined} />
      <Tile label="Average wait" value={s.wait.length ? `${Math.round(s.wait.reduce((a, b) => a + b, 0) / s.wait.length)}d` : "—"} sub={`threshold ${p.d.ctx.thresholds.gateWaitDays} working days`} />
      <Tile label="Sent back this period" value={sendBacks} sub={p.d.period.label.split(" · ")[1]} tone={sendBacks ? "red" : undefined} />
    </div>
  );
}
function PhaseDays({ d }: WProps) {
  const sums: Record<string, number[]> = {};
  d.ctx.releases
    .filter((r) => d.projectIds.includes(r.projectId))
    .forEach((r) =>
      (r.phaseHistory ?? []).forEach((h, i, a) => {
        if (h.phase === "Released" || h.phase === "Post-Release" || h.enteredAt > d.period.asOf) return;
        const end = a[i + 1]?.enteredAt ?? d.period.asOf;
        (sums[h.phase] ??= []).push(days(h.enteredAt, end > d.period.asOf ? d.period.asOf : end));
      }),
    );
  const rows = RELEASE_PHASES.filter((p) => sums[p]).map((p) => ({ label: p, value: Math.round(sums[p]!.reduce((a, b) => a + b, 0) / sums[p]!.length), note: `${sums[p]!.length} release${sums[p]!.length === 1 ? "" : "s"}` }));
  if (!rows.length) return <Empty>No phase history yet.</Empty>;
  const longest = [...rows].sort((a, b) => b.value - a.value)[0]!;
  return (
    <div>
      <HBars rows={rows.map((r) => ({ ...r, fill: r.label === longest.label ? "var(--fill-orange)" : "var(--fill-blue)" }))} unit="d" />
      <p className="mt-2 text-xs text-muted">Average days per phase, including the phase releases are in now. The longest is highlighted.</p>
    </div>
  );
}
function FirstPassTrend({ d }: WProps) {
  const s = gateStats(d);
  const months = Array.from({ length: 6 }, (_, i) => {
    const dt = new Date(`${d.period.asOf.slice(0, 7)}-01T00:00:00`);
    dt.setMonth(dt.getMonth() - (5 - i));
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
  });
  const vals = months.map((m) => {
    const t = s.transitions.filter((x) => x.month === m);
    return t.length ? (t.filter((x) => x.first).length / t.length) * 100 : null;
  });
  if (vals.every((v) => v === null)) return <Empty>No gates were passed in the last six months.</Empty>;
  return <Lines labels={months.map((m) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short" }))} series={[{ name: "First-pass rate", values: vals, color: "var(--fill-blue)" }]} />;
}
function GateFunnel({ d }: WProps) {
  const rels = d.ctx.releases.filter((r) => d.projectIds.includes(r.projectId));
  const rows = RELEASE_PHASES.map((p) => ({ label: p, value: rels.filter((r) => phaseIdx(r.phase) >= phaseIdx(p)).length, note: `${rels.filter((r) => r.phase === p).length} there now` }));
  return (
    <div>
      <HBars rows={rows} max={rels.length || 1} />
      <p className="mt-2 text-xs text-muted">Releases that reached each phase. The biggest drop shows where releases stall.</p>
    </div>
  );
}
function GatesWaiting({ d, hidden, drill }: WProps) {
  const rows = d.ctx.releases.filter((r) => d.projectIds.includes(r.projectId) && r.gate).sort((a, b) => a.gate!.requestedAt.localeCompare(b.gate!.requestedAt));
  if (!rows.length) return <Empty>No gate is waiting for approval.</Empty>;
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">Release</th>
            <th className="px-3 py-2 font-normal">Gate</th>
            <th className="px-3 py-2 text-right font-normal">Waiting</th>
            <th className="px-3 py-2 font-normal">Gate-keeper</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const w = days(r.gate!.requestedAt.slice(0, 10), d.period.asOf);
            const role = GATE_KEEPER[r.phase];
            const p = d.ctx.projects.find((x) => x.id === r.projectId);
            return (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2">
                  <Drill href={`/projects/${r.projectId}?tab=releases&release=${r.id}`} drill={drill} className="font-medium">
                    {pname(d, r.projectId)} v{r.version}
                  </Drill>
                </td>
                <td className="px-3 py-2">
                  {r.phase} → {RELEASE_PHASES[phaseIdx(r.phase) + 1]}
                </td>
                <td className={cx("px-3 py-2 text-right tabular-nums", w > d.ctx.thresholds.gateWaitDays && "font-medium text-tone-orange")}>{w}d</td>
                <td className="px-3 py-2">
                  {hidden.has("people") ? role : `${uname(d, role ? p?.roles[role] : null)} · ${role}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* KPIs */

const kpisOf = (d: ReportData) => d.ctx.kpis.filter((k) => d.projectIds.includes(k.projectId));
function KpiBullets({ d, lang }: WProps) {
  const ks = kpisOf(d);
  if (!ks.length) return <Empty>No KPIs are set for these projects.</Empty>;
  const thr = d.ctx.thresholds.kpiTolerance;
  return (
    <div className="space-y-3">
      {ks.map((k) => {
        const v = kpiValueAt(k, d.period.asOf);
        const gap = kpiGap(k, v);
        const max = Math.max(k.target, v) * 1.2 || 1;
        const tone = gap <= 0 ? "green" : gap <= thr ? "orange" : "red";
        return (
          <div key={k.id} className="grid grid-cols-[minmax(120px,220px)_1fr_auto] items-center gap-3 text-[13px]" title={`${k.name}: ${v}${k.unit}, target ${k.target}${k.unit}`}>
            <div className="min-w-0">
              <div className="truncate font-medium">{k.name}</div>
              {d.projectIds.length > 1 && <div className="truncate text-xs text-muted">{pname(d, k.projectId)}</div>}
            </div>
            <div className="relative h-4">
              <div className="absolute inset-y-1 left-0 right-0 rounded bg-tone-gray-bg" />
              <div className="absolute inset-y-1 left-0 rounded-r-[4px]" style={{ width: `${(v / max) * 100}%`, background: `var(--fill-${tone})` }} />
              <div className="absolute inset-y-0 w-0.5 bg-text" style={{ left: `${(k.target / max) * 100}%` }} aria-label="Target" />
            </div>
            <div dir="ltr" className="w-28 text-right tabular-nums">
              {v}
              {k.unit} <span className="text-muted">/ {k.target}{k.unit}</span>
            </div>
          </div>
        );
      })}
      <p className="text-xs text-muted">
        {lang === "ar" ? "الشريط = الفعلي · الخط = المستهدف" : `Bar = actual · line = target · breached when more than ${thr}% short of target.`}
      </p>
    </div>
  );
}
function KpiTrends({ d }: WProps) {
  const ks = kpisOf(d).filter((k) => (k.history?.length ?? 0) > 1);
  if (!ks.length) return <Empty>No KPI has more than one measurement yet.</Empty>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {ks.map((k) => {
        const h = (k.history ?? []).filter((x) => x.date <= d.period.asOf).slice(-8);
        const top = Math.max(k.target, ...h.map((x) => x.value));
        const max = k.unit === "%" && top <= 100 ? 100 : top * 1.1;
        return (
          <div key={k.id} className="break-inside-avoid rounded-md border border-line p-3">
            <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate font-medium">{k.name}</span>
              <span className="text-xs text-muted">target {k.target}{k.unit}</span>
            </div>
            <Lines labels={h.map((x) => fmt(x.date, false))} series={[{ name: k.name, values: h.map((x) => x.value), color: "var(--fill-blue)" }, { name: "Target", values: h.map(() => k.target), color: "var(--faint)", dashed: true }]} max={max} unit={k.unit === "%" ? "%" : ""} height={170} width={460} />
          </div>
        );
      })}
    </div>
  );
}
function KpiGaps({ d, drill }: WProps) {
  const rows = kpisOf(d)
    .map((k) => ({ k, v: kpiValueAt(k, d.period.asOf) }))
    .map((x) => ({ ...x, gap: kpiGap(x.k, x.v) }))
    .sort((a, b) => b.gap - a.gap);
  if (!rows.length) return <Empty>No KPIs are set for these projects.</Empty>;
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[520px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">#</th>
            <th className="px-3 py-2 font-normal">KPI</th>
            <th className="px-3 py-2 text-right font-normal">Actual</th>
            <th className="px-3 py-2 text-right font-normal">Target</th>
            <th className="px-3 py-2 text-right font-normal">Gap</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ k, v, gap }, i) => (
            <tr key={k.id} className="border-b border-line last:border-0">
              <td className="px-3 py-2 text-muted">{i + 1}</td>
              <td className="px-3 py-2">
                <Drill href={`/projects/${k.projectId}?tab=plan&view=strategy`} drill={drill} className="font-medium">
                  {k.name}
                </Drill>
                <span className="text-muted"> · {pname(d, k.projectId)}</span>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{v}{k.unit}</td>
              <td className="px-3 py-2 text-right tabular-nums">{k.target}{k.unit}</td>
              <td className={cx("px-3 py-2 text-right tabular-nums", gap > d.ctx.thresholds.kpiTolerance ? "font-medium text-tone-red" : gap > 0 ? "text-tone-orange" : "text-tone-green")}>{gap > 0 ? `${gap < 1 ? gap.toFixed(1) : Math.round(gap)}% short` : "On target"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Release */

function relOrNone(d: ReportData) {
  return d.release;
}
function Readiness({ d }: WProps) {
  const r = relOrNone(d);
  if (!r) return <Empty>Choose a release to see its readiness.</Empty>;
  const checks = gateChecks(asState(d), r);
  const its = d.ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
  const ready = its.length ? its.filter((i) => i.phase === "Ready for UAT").length / its.length : shipped(r) ? 1 : 0;
  const passed = checks.length ? checks.filter((c) => c.passed).length / checks.length : 1;
  const score = Math.round((shipped(r) ? 1 : passed * 0.5 + ready * 0.5) * 100);
  const tone = score >= 80 ? "green" : score >= 50 ? "orange" : "red";
  const a = (score / 100) * Math.PI;
  const R = 70;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 180 100" className="w-48" role="img" aria-label={`Readiness ${score}%`}>
        <path d="M 20 90 A 70 70 0 0 1 160 90" fill="none" stroke="var(--line)" strokeWidth="12" strokeLinecap="round" />
        <path d={`M 20 90 A 70 70 0 0 1 ${90 - R * Math.cos(a)} ${90 - R * Math.sin(a)}`} fill="none" stroke={`var(--fill-${tone})`} strokeWidth="12" strokeLinecap="round" />
        <text x="90" y="80" textAnchor="middle" fontSize="26" fontWeight="600" fill="var(--text)">
          {score}%
        </text>
      </svg>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[13px]">
        <dt className="text-muted">Release</dt>
        <dd>v{r.version} {r.name}</dd>
        <dt className="text-muted">Phase</dt>
        <dd>{r.phase}</dd>
        <dt className="text-muted">Target</dt>
        <dd>{fmt(r.targetDate)}{r.targetDate < d.period.asOf && !shipped(r) ? <span className="text-tone-red"> · {days(r.targetDate, d.period.asOf)} days late</span> : null}</dd>
        <dt className="text-muted">Gate checks</dt>
        <dd>{checks.filter((c) => c.passed).length} of {checks.length} passed</dd>
        <dt className="text-muted">Work ready</dt>
        <dd>{its.filter((i) => i.phase === "Ready for UAT").length} of {its.length} items</dd>
      </dl>
    </div>
  );
}
function GateChecklist({ d }: WProps) {
  const r = relOrNone(d);
  if (!r) return <Empty>Choose a release.</Empty>;
  if (shipped(r)) return <Empty>v{r.version} is {r.phase.toLowerCase()} · no gate left.</Empty>;
  const checks = gateChecks(asState(d), r);
  return (
    <div>
      <p className="mb-2 text-[13px] text-muted">
        Next gate: {r.phase} → {RELEASE_PHASES[phaseIdx(r.phase) + 1]}
        {r.gate ? ` · approval requested ${fmt(r.gate.requestedAt)}` : ""}
      </p>
      <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
        {checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 px-3 py-2">
            {c.passed ? <Check size={15} className="mt-0.5 shrink-0 text-tone-green" aria-label="Passed" /> : <X size={15} className="mt-0.5 shrink-0 text-tone-red" aria-label="Not passed" />}
            <span>
              {c.label}
              <span className="block text-xs text-muted">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
function Burnup({ d }: WProps) {
  const r = relOrNone(d);
  if (!r) return <Empty>Choose a release.</Empty>;
  const pts = d.ctx.snapshots.filter((s) => s.releases[r.id] && s.periodEnd <= d.period.asOf).slice(-8).map((s) => ({ label: fmt(s.periodEnd, false), ...s.releases[r.id]! }));
  const its = d.ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
  pts.push({ label: "Now", scope: its.length, done: its.filter((i) => i.phase === "Ready for UAT").length });
  if (pts.length < 2) return <Empty>Burn-up starts after the first weekly snapshot.</Empty>;
  const max = Math.max(1, ...pts.map((p) => p.scope)) * 1.15;
  return <Lines labels={pts.map((p) => p.label)} series={[{ name: "Agreed scope", values: pts.map((p) => p.scope), color: "var(--faint)", dashed: true }, { name: "Ready", values: pts.map((p) => p.done), color: "var(--fill-green)" }]} max={max} unit="" />;
}
function ReleaseItems({ d, hidden, drill }: WProps) {
  const r = relOrNone(d);
  if (!r) return <Empty>Choose a release.</Empty>;
  const its = d.ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">Item</th>
            <th className="px-3 py-2 font-normal">Phase</th>
            {!hidden.has("blockers") && <th className="px-3 py-2 font-normal">Status</th>}
            {!hidden.has("people") && <th className="px-3 py-2 font-normal">Owner</th>}
          </tr>
        </thead>
        <tbody>
          {its.map((i) => (
            <tr key={i.id} className="border-b border-line last:border-0">
              <td className="px-3 py-2">
                <span className="text-muted">{i.code} </span>
                <Drill href={`/projects/${i.projectId}?tab=work&item=${i.id}`} drill={drill}>
                  {i.title}
                </Drill>
              </td>
              <td className="px-3 py-2">{i.phase}</td>
              {!hidden.has("blockers") && <td className="px-3 py-2">{i.status === "Blocked" ? <Tag tone="red">Blocked</Tag> : i.status}</td>}
              {!hidden.has("people") && <td className="px-3 py-2">{uname(d, i.ownerId)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Client */

function MilestoneTimeline({ d, lang }: WProps) {
  const ms = d.ctx.milestones.filter((m) => d.projectIds.includes(m.projectId)).sort((a, b) => a.date.localeCompare(b.date));
  if (!ms.length) return <Empty>No milestones in scope.</Empty>;
  const all = ms.flatMap((m) => [m.baseline ?? m.date, m.date, m.doneAt ?? m.date]).concat(d.period.asOf).sort();
  const lo = addDays(all[0]!, -14),
    hi = addDays(all[all.length - 1]!, 14);
  const span = Math.max(1, days(lo, hi));
  const x = (s: string) => `${(days(lo, s) / span) * 100}%`;
  return (
    <div className="space-y-2.5">
      <div className="relative ml-[180px] h-4 text-[10px] text-faint max-sm:ml-0">
        <span className="absolute -translate-x-1/2" style={{ left: x(d.period.asOf) }}>
          Today
        </span>
      </div>
      {ms.map((m) => {
        const planned = m.baseline ?? m.date;
        const actual = m.done ? m.doneAt ?? m.date : m.date;
        const late = days(planned, actual);
        const status = m.done ? (late > 0 ? `Done ${late}d late` : "Done on time") : actual < d.period.asOf ? `${days(actual, d.period.asOf)}d overdue` : late > 0 ? `Forecast ${late}d after plan` : "On plan";
        const tone = m.done ? (late > 0 ? "orange" : "green") : actual < d.period.asOf ? "red" : late > 0 ? "orange" : "green";
        return (
          <div key={m.id} className="grid grid-cols-[170px_1fr] items-center gap-2.5 text-[13px] max-sm:grid-cols-1" title={`Planned ${fmt(planned)} · ${m.done ? "done" : "forecast"} ${fmt(actual)}`}>
            <div className="min-w-0">
              <div className="truncate font-medium">{m.title}</div>
              <div className={cx("text-xs", `text-tone-${tone}`)}>{status}</div>
            </div>
            <div className="relative h-6 rounded bg-tone-gray-bg/60">
              <div className="absolute inset-y-0 w-px bg-line" style={{ left: x(d.period.asOf) }} />
              {late !== 0 && <div className="absolute top-1/2 h-0.5 -translate-y-1/2" style={{ left: late > 0 ? x(planned) : x(actual), width: `${(Math.abs(late) / span) * 100}%`, background: `var(--fill-${tone})` }} />}
              <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-text bg-bg" style={{ left: x(planned) }} aria-label={`Planned ${fmt(planned)}`} />
              <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg" style={{ left: x(actual), background: `var(--fill-${tone})` }} aria-label={`${m.done ? "Actual" : "Forecast"} ${fmt(actual)}`} />
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-4 pt-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full border-2 border-text" /> {lang === "ar" ? "المخطط" : "Planned"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: "var(--fill-green)" }} /> {lang === "ar" ? "الفعلي أو المتوقع" : "Actual or forecast"}
        </span>
      </div>
    </div>
  );
}
function Deliverables({ d }: WProps) {
  const rels = d.ctx.releases.filter((r) => d.projectIds.includes(r.projectId) && r.phase !== "Post-Release").sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  if (!rels.length) return <Empty>No releases in scope.</Empty>;
  return (
    <div className="space-y-3">
      {rels.map((r) => {
        const its = d.ctx.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
        const ready = its.filter((i) => i.phase === "Ready for UAT").length;
        const pct = shipped(r) ? 100 : its.length ? Math.round((ready / its.length) * 100) : 0;
        return (
          <div key={r.id} className="text-[13px]">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <span className="font-medium">{d.projectIds.length > 1 ? `${pname(d, r.projectId)} · ` : ""}v{r.version} {r.name}</span>
                <span className="text-muted"> · {r.phase} · due {fmt(r.targetDate)}</span>
              </span>
              <span dir="ltr" className="tabular-nums text-muted">
                {ready} of {its.length} ready · {pct}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-tone-gray-bg">
              <div className="h-2 rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: r.targetDate < d.period.asOf && !shipped(r) ? "var(--fill-orange)" : "var(--fill-green)" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
function ClientActions({ d, lang }: WProps) {
  const uat = d.ctx.releases.filter((r) => d.projectIds.includes(r.projectId) && r.phase === "UAT" && !r.evidence["uat-signoff"]);
  const vals = d.ctx.items.filter((i) => d.projectIds.includes(i.projectId) && i.type !== "Epic" && i.reqValidation && i.reqValidation.po && !i.reqValidation.client);
  const rows = [
    ...uat.map((r) => ({ key: r.id, text: `Sign off UAT for v${r.version} ${r.name}`, sub: `${pname(d, r.projectId)} · in UAT since ${fmt(r.phaseHistory?.find((h) => h.phase === "UAT")?.enteredAt ?? r.targetDate)}`, due: r.targetDate })),
    ...vals.map((i) => ({ key: i.id, text: `Validate the requirement “${i.title}”`, sub: `${pname(d, i.projectId)} · approved by our product owner`, due: null as string | null })),
  ];
  if (!rows.length) return <Empty>{lang === "ar" ? "لا شيء بانتظاركم هذا الأسبوع." : "Nothing is waiting on you this period."}</Empty>;
  return (
    <ol className="space-y-2 text-[13px]">
      {rows.map((r, i) => (
        <li key={r.key} className="flex gap-3 rounded-md border border-line px-3 py-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-tone-blue-bg text-xs font-medium text-tone-blue">{i + 1}</span>
          <span className="flex-1">
            <span className="font-medium">{r.text}</span>
            <span className="block text-xs text-muted">{r.sub}</span>
          </span>
          {r.due && <span className="text-xs text-muted">by {fmt(r.due)}</span>}
        </li>
      ))}
    </ol>
  );
}

/* Promise vs outcome */

function promises(d: ReportData) {
  const reports = d.ctx.sent.filter((r) => r.sentAt.slice(0, 10) <= d.period.asOf);
  const first: Record<string, { c: (typeof reports)[number]["commitments"][number]; at: string; last: string }> = {};
  reports
    .slice()
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    .forEach((r) =>
      r.commitments.forEach((c) => {
        if (!d.projectIds.includes(c.projectId)) return;
        if (!first[c.refId]) first[c.refId] = { c, at: r.sentAt.slice(0, 10), last: c.date };
        else first[c.refId]!.last = c.date;
      }),
    );
  return { reports, list: Object.values(first) };
}
function Slip({ d }: WProps) {
  const { list } = promises(d);
  if (!list.length) return <Empty>No dates have been reported for these projects yet. Dates are recorded each time a report is sent.</Empty>;
  const rows = list.map(({ c, at }) => {
    const o = outcomeOf(d.ctx, c);
    const open = !o.met && o.current < d.period.asOf;
    const actual = o.met ?? (open ? d.period.asOf : o.current);
    return { c, at, actual, met: !!o.met, open, slip: days(c.date, actual) };
  });
  const max = Math.max(5, ...rows.map((r) => Math.abs(r.slip)));
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[minmax(160px,320px)_1fr_auto] gap-3 text-xs text-muted">
        <span>First reported date → now</span>
        <span className="text-center">← early · late →</span>
        <span className="w-20 text-right">Slip</span>
      </div>
      {rows.map((r) => (
        <div key={r.c.refId} className="grid grid-cols-[minmax(160px,320px)_1fr_auto] items-center gap-3 text-[13px]" title={`First reported ${fmt(r.at)}: ${fmt(r.c.date)} · ${r.met ? "delivered" : "now forecast"} ${fmt(r.actual)}`}>
          <div className="min-w-0">
            <div className="truncate font-medium">{r.c.label}</div>
            <div className="truncate text-xs text-muted">
              {pname(d, r.c.projectId)} · {fmt(r.c.date, false)} → {r.open ? "still open" : `${fmt(r.actual, false)} ${r.met ? "(done)" : "(forecast)"}`}
            </div>
          </div>
          <div className="relative h-4">
            <div className="absolute inset-y-0 left-1/2 w-px bg-line" />
            <div
              className={cx("absolute inset-y-0.5", r.slip >= 0 ? "rounded-r-[4px]" : "rounded-l-[4px]")}
              style={{ left: r.slip >= 0 ? "50%" : `${50 - (Math.abs(r.slip) / max) * 50}%`, width: `${Math.max(r.slip ? 1 : 0, (Math.abs(r.slip) / max) * 50)}%`, background: r.slip > 14 ? "var(--fill-red)" : r.slip > 0 ? "var(--fill-orange)" : "var(--fill-green)" }}
            />
          </div>
          <div dir="ltr" className="w-20 text-right tabular-nums">{r.slip > 0 ? `+${r.slip}d${r.open ? "+" : ""}` : r.slip < 0 ? `${r.slip}d` : "On time"}</div>
        </div>
      ))}
    </div>
  );
}
function ForecastAccuracy({ d }: WProps) {
  const { reports } = promises(d);
  const byMonth: Record<string, { ok: number; n: number }> = {};
  reports.forEach((r) =>
    r.commitments
      .filter((c) => d.projectIds.includes(c.projectId) && c.date <= d.period.asOf)
      .forEach((c) => {
        const o = outcomeOf(d.ctx, c);
        const m = r.sentAt.slice(0, 7);
        const b = (byMonth[m] ??= { ok: 0, n: 0 });
        b.n++;
        if (o.met && o.met <= c.date) b.ok++;
      }),
  );
  const months = Object.keys(byMonth).sort().slice(-6);
  if (!months.length) return <Empty>No reported date has come due yet.</Empty>;
  const rows = months.map((m) => ({ label: new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" }), value: Math.round((byMonth[m]!.ok / byMonth[m]!.n) * 100), note: `${byMonth[m]!.ok} of ${byMonth[m]!.n} dates met` }));
  return (
    <div>
      <HBars rows={rows} max={100} unit="%" />
      <p className="mt-2 text-xs text-muted">Of the dates in reports sent each month that have since come due, the share delivered on or before the date we gave.</p>
    </div>
  );
}

/* Project */

function ProjectTiles({ d, hidden, lang }: WProps) {
  const pid = d.projectIds[0];
  if (!pid) return <Empty>Choose a project.</Empty>;
  const its = d.ctx.items.filter((i) => i.projectId === pid && i.type !== "Epic");
  const shippedIds = new Set(d.ctx.releases.filter((r) => r.projectId === pid && shipped(r)).map((r) => r.id));
  const done = its.filter((i) => (i.releaseId && shippedIds.has(i.releaseId)) || i.phase === "Ready for UAT").length;
  const ex = d.exceptions.filter((e) => e.projectId === pid);
  const was = d.prevHealth?.[pid];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Tile label="Health" value={<RagTag rag={d.health[pid]!} lang={lang} />} sub={was ? (was === d.health[pid] ? `same as ${prevWord(d)}` : `${RAG_LABEL[was]} ${prevWord(d)}`) : tr(lang, "First period")} />
      <Tile label="Items ready or shipped" value={`${done}/${its.length}`} sub={its.length ? `${Math.round((done / its.length) * 100)}%` : undefined} />
      <Tile label="Overdue" value={ex.filter((e) => e.type === "overdue").length} sub="milestones and releases" />
      {!hidden.has("blockers") && <Tile label={tr(lang, "Blocked")} value={its.filter((i) => i.status === "Blocked").length} sub={`${ex.filter((e) => e.type === "blocked").length} past ${d.ctx.thresholds.blockedDays} working days`} />}
    </div>
  );
}
function WorkByPhase({ d }: WProps) {
  const its = d.ctx.items.filter((i) => d.projectIds.includes(i.projectId) && i.type !== "Epic");
  return <HBars rows={ITEM_PHASES.map((p) => ({ label: p, value: its.filter((i) => i.phase === p).length, note: `${its.filter((i) => i.phase === p && i.status === "Blocked").length} blocked` }))} />;
}
function Requirements({ d }: WProps) {
  const its = d.ctx.items.filter((i) => d.projectIds.includes(i.projectId) && i.type !== "Epic");
  const ready = its.filter((i) => i.description && i.acceptance.length).length;
  const po = its.filter((i) => i.reqValidation?.po).length;
  const cl = its.filter((i) => i.reqValidation?.client).length;
  return (
    <div className="grid grid-cols-3 gap-3">
      <Tile label="Ready to build" value={`${ready}/${its.length}`} sub="description and acceptance criteria" />
      <Tile label="Validated by PO" value={`${po}/${its.length}`} />
      <Tile label="Validated by client" value={`${cl}/${its.length}`} />
    </div>
  );
}
function TopRisks({ d, hidden, drill }: WProps) {
  const S: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
  const P: Record<string, number> = { Rare: 1, Unlikely: 2, Possible: 3, Likely: 4, "Almost certain": 5 };
  const rows = d.ctx.raid
    .filter((x) => d.projectIds.includes(x.projectId) && x.status !== "Closed" && x.type !== "Assumption")
    .map((x) => ({ x, score: (S[x.severity] ?? 1) * (P[x.probability] ?? 1) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  if (!rows.length) return <Empty>No open risks or issues.</Empty>;
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">Risk or issue</th>
            <th className="px-3 py-2 font-normal">Severity</th>
            <th className="px-3 py-2 text-right font-normal">Score</th>
            {!hidden.has("people") && <th className="px-3 py-2 font-normal">Owner</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ x, score }) => (
            <tr key={x.id} className="border-b border-line last:border-0">
              <td className="px-3 py-2">
                <Drill href={`/projects/${x.projectId}?tab=governance&view=raid`} drill={drill} className="font-medium">
                  {x.title}
                </Drill>
                <div className="text-xs text-muted">
                  {x.type} · {x.probability.toLowerCase()} · {pname(d, x.projectId)}
                </div>
              </td>
              <td className="px-3 py-2">
                <Tag tone={x.severity === "Critical" || x.severity === "High" ? "red" : x.severity === "Medium" ? "orange" : "gray"}>{x.severity}</Tag>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{score}</td>
              {!hidden.has("people") && <td className="px-3 py-2">{uname(d, x.ownerId)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Decisions({ d, drill }: WProps) {
  const rows = d.ctx.decisions.filter((x) => x.projectId && d.projectIds.includes(x.projectId) && x.date >= d.period.from && x.date <= d.period.to).sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) return <Empty>No decisions were recorded in this period.</Empty>;
  return (
    <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
      {rows.map((x) => (
        <li key={x.id} className="px-3 py-2">
          <Drill href={`/projects/${x.projectId}?tab=governance&view=decisions`} drill={drill} className="font-medium">
            #{x.number} {x.title}
          </Drill>
          <div className="text-xs text-muted">
            {fmt(x.date)} · {pname(d, x.projectId!)} · {uname(d, x.decidedBy)} · {x.source}
          </div>
        </li>
      ))}
    </ul>
  );
}

export const WIDGET_VIEW: Record<string, (p: WProps) => ReactNode> = {
  "tiles.summary": Summary,
  "chart.healthTrend": HealthTrend,
  "chart.heatmap": Heatmap,
  "table.exceptions": Exceptions,
  "list.resolved": Resolved,
  "table.projects": Projects,
  "tiles.gates": GateTiles,
  "chart.phaseDays": PhaseDays,
  "chart.firstPassTrend": FirstPassTrend,
  "chart.gateFunnel": GateFunnel,
  "table.gatesWaiting": GatesWaiting,
  "chart.kpiBullets": KpiBullets,
  "chart.kpiTrends": KpiTrends,
  "table.kpiGaps": KpiGaps,
  "gauge.readiness": Readiness,
  "list.gateChecklist": GateChecklist,
  "chart.scopeBurnup": Burnup,
  "table.releaseItems": ReleaseItems,
  "chart.milestones": MilestoneTimeline,
  "chart.deliverables": Deliverables,
  "list.clientActions": ClientActions,
  "chart.slip": Slip,
  "chart.forecastAccuracy": ForecastAccuracy,
  "tiles.project": ProjectTiles,
  "chart.workByPhase": WorkByPhase,
  "tiles.requirements": Requirements,
  "table.topRisks": TopRisks,
  "table.decisions": Decisions,
};
