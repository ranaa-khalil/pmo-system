"use client";

import { useState } from "react";
import { FolderKanban, Lock, Pencil, Plus, RotateCcw, Trash2, Upload } from "lucide-react";
import { Button, ConfirmButton, EmptyState, Field, Input, SectionTitle, Select, Switch, Tag, cx } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { Portfolio, ReportTemplate, Thresholds } from "@/lib/report-types";
import { ALL_ROLES, canSeePortfolio, isOff, portfolioProjects, rolesFor } from "@/lib/reporting";
import { SEVERITIES } from "@/lib/types";
import { PortfolioEditor, blankPortfolio } from "./portfolio-editor";
import { TemplateEditor, adjustTemplate, newTemplate } from "./template-editor";
import { ScheduleRow } from "./schedule-row";
import { AUD_LABEL } from "./common";

export const SETTINGS_SECTIONS = ["access", "portfolios", "schedules", "rules", "branding"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const SECTION_LABEL: Record<SettingsSection, string> = { access: "Reports and access", portfolios: "Portfolios", schedules: "Schedules", rules: "Rules", branding: "Look and PDF" };

export function ReportSettingsPanel({ section, admin }: { section: SettingsSection; admin: boolean }) {
  if (section === "portfolios") return <Portfolios admin={admin} />;
  if (section === "schedules") return <AllSchedules />;
  if (section === "rules") return <Definitions />;
  if (section === "branding") return <Branding />;
  return <Access />;
}

/* ── Reports and access ── */

function Access() {
  const { state, actions } = useStore();
  const rep = useReporting();
  const [edit, setEdit] = useState<ReportTemplate | null>(null);
  const s = state.reportSettings;
  // One row per report people can get: platform reports (or this workspace's adjusted copy) and its own.
  const rows = [...rep.systemTemplates.map((t) => state.reportTemplates.find((x) => x.replaces === t.id && x.status === "published") ?? t), ...state.reportTemplates.filter((t) => !t.replaces)];
  const setRoles = (t: ReportTemplate, role: string, on: boolean) => {
    const cur = rolesFor(s, t);
    const next = on ? [...cur, role] : cur.filter((r) => r !== role);
    actions.updateReportSettings({ access: { ...s.access, [t.replaces ?? t.id]: next } }, `${t.name}: ${role} ${on ? "can" : "can no longer"} get it`);
  };
  const setOn = (t: ReportTemplate, on: boolean) => {
    const id = t.replaces ?? t.id;
    actions.updateReportSettings({ off: on ? (s.off ?? []).filter((x) => x !== id) : [...(s.off ?? []), id] }, `${t.name} switched ${on ? "on" : "off"}`);
  };
  const senders = s.permissions.send;
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle hint="Who can get each report" right={<Button size="sm" variant="primary" onClick={() => setEdit(newTemplate())}><Plus size={13} /> New report</Button>}>
        Reports and access
      </SectionTitle>
      <ul className="flex flex-col gap-2">
        {rows.map((t) => {
          const locked = rep.locked(t);
          const on = !isOff(s, t);
          const draft = t.status !== "published";
          const roles = rolesFor(s, t);
          const sys = t.system || !!t.replaces;
          return (
            <li key={t.id} className={cx("flex flex-col gap-3 rounded-lg border border-line px-4 py-3", (!on || locked || draft) && "bg-faint/5")}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cx("font-medium", (!on || locked) && "text-muted")}>{t.name}</span>
                    <span className="text-xs text-muted">· {AUD_LABEL[t.audiences[0] ?? "PMO"]}</span>
                    {t.replaces && <Tag tone="blue">Customised</Tag>}
                    {!sys && <Tag tone="blue">Your own</Tag>}
                    {draft && <Tag>Draft</Tag>}
                    {locked && <Tag><Lock size={11} /> Not in your {rep.planName} plan</Tag>}
                  </div>
                  <p className="text-[13px] text-muted">{t.description}</p>
                </div>
                {!locked && (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEdit(t.system ? adjustTemplate(t) : t)}>
                      <Pencil size={13} /> Customise
                    </Button>
                    {t.replaces && (
                      <ConfirmButton size="sm" variant="ghost" title={`Reset ${t.name}?`} body="Your section changes are removed and the standard version comes back. Sent reports don't change." confirm="Reset" onConfirm={() => actions.deleteTemplate(t.id)} aria-label={`Reset ${t.name}`}>
                        <RotateCcw size={13} />
                      </ConfirmButton>
                    )}
                    {!sys && (
                      <ConfirmButton size="sm" variant="ghost" danger title={`Delete ${t.name}?`} body="Sent copies stay in its history." confirm="Delete report" onConfirm={() => actions.deleteTemplate(t.id)} aria-label={`Delete ${t.name}`}>
                        <Trash2 size={13} />
                      </ConfirmButton>
                    )}
                    {!draft && <Switch label={`${t.name} on`} checked={on} onChange={(v) => setOn(t, v)} />}
                  </div>
                )}
              </div>
              {!locked && on && !draft && (
                <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                  <span className="mr-1 text-muted">Available to</span>
                  {ALL_ROLES.map((r) => {
                    const has = roles.includes(r);
                    return (
                      <button key={r} type="button" aria-pressed={has} disabled={r === "Company Admin"} title={r === "Company Admin" ? "Company Admins can always get every report" : undefined} onClick={() => setRoles(t, r, !has)} className={cx("h-7 rounded-full border px-2.5 text-[13px]", has ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover", r === "Company Admin" && "cursor-default opacity-70")}>
                        {r}
                      </button>
                    );
                  })}
                </div>
              )}
              {draft && (
                <p className="text-[13px] text-muted">
                  Draft · publish it from <button type="button" className="text-link hover:underline" onClick={() => setEdit(t)}>Customise</button> to make it available.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line px-4 py-3 text-[13px]">
        <span className="mr-1 text-muted">Can send and schedule reports</span>
        {ALL_ROLES.map((r) => {
          const has = r === "Company Admin" || senders.includes(r);
          return (
            <button key={r} type="button" aria-pressed={has} disabled={r === "Company Admin"} onClick={() => actions.updateReportSettings({ permissions: { ...s.permissions, send: has ? senders.filter((x) => x !== r) : [...senders, r], schedule: has ? s.permissions.schedule.filter((x) => x !== r) : [...new Set([...s.permissions.schedule, r])] } }, `${r} ${has ? "can no longer" : "can"} send reports`)} className={cx("h-7 rounded-full border px-2.5 text-[13px]", has ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover", r === "Company Admin" && "cursor-default opacity-70")}>
              {r}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted">Client reports never include internal risks, blockers, people or decisions, whoever gets them.</p>
      {edit && <TemplateEditor initial={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}

/* ── Portfolios ── */

function Portfolios({ admin }: { admin: boolean }) {
  const { state } = useStore();
  const rep = useReporting();
  const [edit, setEdit] = useState<(Omit<Portfolio, "id" | "createdAt"> & { id?: string }) | null>(null);
  const list = state.portfolios.filter((p) => (admin ? true : p.ownerId === state.currentUserId && p.allowOwnerEdit));
  const vis = { everyone: "Everyone", owner: "Owner and admins", people: "Chosen people" };
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle hint="Groups of projects that reports run on" right={admin && <Button size="sm" variant="primary" onClick={() => setEdit(blankPortfolio(state.currentUserId))}><Plus size={13} /> New portfolio</Button>}>
        Portfolios
      </SectionTitle>
      <ul className="flex flex-col gap-2">
        {list.map((p) => {
          const n = portfolioProjects(p, state.projects);
          return (
            <li key={p.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-line px-4 py-3">
              <FolderKanban size={17} className="mt-0.5 text-faint" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{p.name}</span>
                  <Tag>{p.kind === "all" ? "Default" : p.kind === "rules" ? "Rules" : "Manual"}</Tag>
                  {Object.keys(p.overrides).length > 0 && <Tag tone="blue">Own thresholds</Tag>}
                  {!canSeePortfolio(p, state.currentUserId, rep.role) && <Tag tone="orange">Hidden from you</Tag>}
                </div>
                <p className="mt-0.5 text-[13px] text-muted">
                  {n.length} project{n.length === 1 ? "" : "s"} · owner {state.users.find((u) => u.id === p.ownerId)?.name} · {vis[p.visibility]}
                </p>
                {p.kind === "rules" && (
                  <p className="mt-0.5 text-xs text-faint">
                    {p.conditions.map((c) => `${c.field} ${c.op} ${c.field === "client" ? state.clients.find((x) => x.id === c.value)?.name : c.field === "lead" ? state.users.find((u) => u.id === c.value)?.name : c.value}`).join(p.match === "all" ? " and " : " or ")}
                  </p>
                )}
              </div>
              <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>
                <Pencil size={13} /> Edit
              </Button>
            </li>
          );
        })}
      </ul>
      {edit && <PortfolioEditor initial={edit} ownerOnly={!admin} onClose={() => setEdit(null)} />}
    </section>
  );
}

/* ── Definitions ── */

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ZONES = ["Asia/Riyadh", "Asia/Dubai", "Africa/Cairo", "Europe/London", "UTC"];
function Definitions() {
  const { state, actions } = useStore();
  const rep = useReporting();
  const sys = rep.systemThresholds;
  const [t, setT] = useState<Partial<Thresholds>>(state.reportSettings.thresholds);
  const eff = { ...sys, ...t };
  const num = (k: keyof Thresholds, v: string) => {
    const o = { ...t } as Record<string, unknown>;
    if (v === "" || Number(v) === sys[k]) delete o[k];
    else o[k] = Math.max(0, Number(v));
    setT(o as Partial<Thresholds>);
  };
  const val = <K extends keyof Thresholds>(k: K, v: Thresholds[K]) => {
    const o = { ...t } as Record<string, unknown>;
    if (JSON.stringify(v) === JSON.stringify(sys[k])) delete o[k];
    else o[k] = v;
    setT(o as Partial<Thresholds>);
  };
  const dirty = JSON.stringify(t) !== JSON.stringify(state.reportSettings.thresholds);
  const row = (k: keyof Thresholds, label: string, hint: string, unit: string) => (
    <div className="flex flex-wrap items-center gap-3 py-2.5">
      <div className="min-w-[220px] flex-1">
        <div className="text-sm">{label}</div>
        <div className="text-[13px] text-muted">{hint}</div>
      </div>
      <Input type="number" min={0} aria-label={label} value={eff[k] as number} onChange={(e) => num(k, e.target.value)} className="w-20" />
      <span className="w-28 text-[13px] text-muted">{unit}</span>
      {k in t ? <Tag tone="blue">Changed</Tag> : <span className="w-[70px] text-xs text-faint">Platform</span>}
    </div>
  );
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle hint="When a project is on track, at risk or breached, and when alerts go out" right={<div className="flex gap-2"><Button size="sm" variant="ghost" disabled={!Object.keys(t).length} onClick={() => setT({})}><RotateCcw size={13} /> Platform defaults</Button><Button size="sm" variant="primary" disabled={!dirty} onClick={() => actions.updateReportSettings({ thresholds: t }, "Definitions saved")}>Save</Button></div>}>
        Rules
      </SectionTitle>
      <div className="rounded-lg bg-callout px-4 py-3 text-[13px] leading-relaxed">
        <b>Breached</b> when a milestone or release is more than {eff.redLateDays} working days late, a high risk is open, or a gate was sent back in the last 7 days. <b>At risk</b> when anything is late or work is blocked more than {eff.blockedDays} working days. Otherwise <b>on track</b>.
      </div>
      <div className="divide-y divide-line">
        {row("redLateDays", "Late enough to be breached", "Milestones and releases", "working days late")}
        {row("blockedDays", "Blocked too long", "Items blocked longer than this are exceptions", "working days")}
        {row("gateWaitDays", "Gate waiting too long", "Approval requested and not decided", "working days")}
        {row("kpiTolerance", "KPI below target", "Shortfall against target before it's an exception", "% of target")}
        {row("highRiskScore", "High risk score", "Severity × probability, out of 20", "or more")}
        <div className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-[220px] flex-1">
            <div className="text-sm">High risk severities</div>
            <div className="text-[13px] text-muted">Always counted as high, whatever the score</div>
          </div>
          <div className="flex gap-1.5">
            {SEVERITIES.map((s) => {
              const on = eff.highRiskSeverities.includes(s);
              return (
                <button key={s} type="button" aria-pressed={on} onClick={() => val("highRiskSeverities", on ? eff.highRiskSeverities.filter((x) => x !== s) : [...eff.highRiskSeverities, s])} className={cx("h-7 rounded-full border px-2.5 text-[13px]", on ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>
                  {s}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-[220px] flex-1">
            <div className="text-sm">Reporting week</div>
            <div className="text-[13px] text-muted">Weekly reports cover this week; scheduled ones go out at this time</div>
          </div>
          <Select aria-label="Week starts" value={eff.periodStart} onChange={(e) => val("periodStart", e.target.value as Thresholds["periodStart"])} className="w-32">
            <option value="Monday">Mon – Sun</option>
            <option value="Sunday">Sun – Sat</option>
          </Select>
          <Select aria-label="Send day" value={eff.sendDay} onChange={(e) => val("sendDay", e.target.value)} className="w-32">
            {WEEKDAYS.map((d) => <option key={d}>{d}</option>)}
          </Select>
          <Input type="time" aria-label="Send time" value={eff.sendTime} onChange={(e) => val("sendTime", e.target.value)} className="w-28" />
          <Select aria-label="Time zone" value={eff.timezone} onChange={(e) => val("timezone", e.target.value)} className="w-36">
            {ZONES.map((z) => <option key={z}>{z}</option>)}
          </Select>
        </div>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-line px-4 py-3 text-sm">
        <span>
          Portfolios can override these
          <span className="block text-[13px] text-muted">Each portfolio can set its own thresholds. Overrides: {state.portfolios.filter((p) => Object.keys(p.overrides).length).map((p) => p.name).join(", ") || "none"}</span>
        </span>
        <Switch label="Allow portfolio overrides" checked={state.reportSettings.allowPortfolioOverrides} onChange={(v) => actions.updateReportSettings({ allowPortfolioOverrides: v }, v ? "Portfolio overrides on" : "Portfolio overrides off")} />
      </label>
      <div className="flex flex-col gap-2 rounded-lg border border-line px-4 py-3">
        <span className="text-sm font-medium">Threshold alerts</span>
        <label className="flex items-center justify-between gap-3 text-sm">
          A project becomes breached
          <Switch label="Breached project alerts" checked={state.reportSettings.alerts.projectRed} onChange={(v) => actions.updateReportSettings({ alerts: { ...state.reportSettings.alerts, projectRed: v } }, "Alerts saved")} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          A gate waits too long
          <Switch label="Gate waiting alerts" checked={state.reportSettings.alerts.gateWaiting} onChange={(v) => actions.updateReportSettings({ alerts: { ...state.reportSettings.alerts, gateWaiting: v } }, "Alerts saved")} />
        </label>
        <p className="text-xs text-muted">Alerts appear in the notifications bell of people who can get Portfolio Exceptions.</p>
      </div>
      <p className="text-xs text-muted">Changes apply to the next reports. Sent reports keep the definitions they were sent with.</p>
    </section>
  );
}

/* ── Schedules ── */

function AllSchedules() {
  const { state } = useStore();
  const list = [...state.reportSchedules].sort((a, b) => Number(a.personal) - Number(b.personal));
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle hint={`${list.length} in this workspace`}>Schedules</SectionTitle>
      {list.length ? <ul className="divide-y divide-line rounded-lg border border-line">{list.map((s) => <ScheduleRow key={s.id} s={s} showOwner />)}</ul> : <EmptyState title="No schedules" />}
      <p className="text-xs text-muted">Schedules run at their time zone. If a run fails, it retries once and the owner is notified.</p>
    </section>
  );
}

/* ── Branding ── */

function Branding() {
  const { state, actions } = useStore();
  const b = state.reportSettings.branding;
  const set = (p: Partial<typeof b>, label = "Branding saved") => actions.updateReportSettings({ branding: { ...b, ...p } }, label);
  const [title, setTitle] = useState(b.coverTitle);
  const onLogo = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 300_000) return actions.updateReportSettings({}, "Logo must be under 300 KB");
    const r = new FileReader();
    r.onload = () => set({ logo: String(r.result) }, "Logo saved");
    r.readAsDataURL(f);
  };
  return (
    <section className="flex flex-col gap-5">
      <SectionTitle hint="How downloaded and emailed reports look">Look and PDF</SectionTitle>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {b.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.logo} alt="Report logo" className="h-10 w-auto rounded border border-line" />
            ) : (
              <span className="flex size-10 items-center justify-center rounded font-bold text-white" style={{ background: b.color }}>
                O
              </span>
            )}
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line px-3 text-[13px] hover:bg-hover">
              <Upload size={13} /> Upload logo
              <input type="file" accept="image/png,image/jpeg,image/svg+xml" className="sr-only" onChange={(e) => onLogo(e.target.files?.[0])} />
            </label>
            {b.logo && (
              <Button size="sm" variant="ghost" onClick={() => set({ logo: null }, "Logo removed")}>
                Remove
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Accent colour">
              {(id) => (
                <div className="flex items-center gap-2">
                  <input id={id} type="color" value={b.color} onChange={(e) => set({ color: e.target.value })} className="h-8 w-12 cursor-pointer rounded border border-line" />
                  <span className="font-mono text-[13px] text-muted">{b.color}</span>
                </div>
              )}
            </Field>
            <Field label="Language" hint="Arabic reports read right to left.">
              {(id) => (
                <Select id={id} value={b.language} onChange={(e) => set({ language: e.target.value as "en" | "ar" }, "Report language saved")}>
                  <option value="en">English</option>
                  <option value="ar">العربية (Arabic)</option>
                </Select>
              )}
            </Field>
            <Field label="Page size">
              {(id) => (
                <Select id={id} value={b.pageSize} onChange={(e) => set({ pageSize: e.target.value as "A4" | "Letter" })}>
                  <option>A4</option>
                  <option>Letter</option>
                </Select>
              )}
            </Field>
            <Field label="Orientation">
              {(id) => (
                <Select id={id} value={b.orientation} onChange={(e) => set({ orientation: e.target.value as "landscape" | "portrait" })}>
                  <option value="landscape">Landscape</option>
                  <option value="portrait">Portrait</option>
                </Select>
              )}
            </Field>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-lg border border-line px-4 py-3 text-sm">
            <span>
              Cover page
              <span className="block text-[13px] text-muted">Logo, title, scope and period on the first PDF page</span>
            </span>
            <Switch label="Cover page" checked={b.cover} onChange={(v) => set({ cover: v })} />
          </label>
          {b.cover && (
            <div className="flex items-end gap-2">
              <Field label="Cover label">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} className="w-64" />}</Field>
              <Button disabled={title === b.coverTitle || !title.trim()} onClick={() => set({ coverTitle: title.trim() })}>
                Save
              </Button>
            </div>
          )}
        </div>
        <div aria-label="PDF preview" className={cx("mx-auto flex flex-col rounded-md border border-line bg-white p-3 text-[9px] text-neutral-800 shadow-sm", b.orientation === "landscape" ? "aspect-[297/210] w-[260px]" : "aspect-[210/297] w-[180px]")} dir={b.language === "ar" ? "rtl" : "ltr"}>
          <div className="flex items-center gap-1.5 border-b-2 pb-1" style={{ borderColor: b.color }}>
            {b.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.logo} alt="" className="h-3 w-auto" />
            ) : (
              <span className="size-3 rounded-sm" style={{ background: b.color }} />
            )}
            <span className="font-semibold">{b.language === "ar" ? "استثناءات المحفظة" : "Portfolio Exceptions"}</span>
          </div>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-4 rounded-sm bg-neutral-100" />)}
          </div>
          <div className="mt-1.5 flex-1 space-y-1">
            {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-1.5 rounded-sm bg-neutral-100" />)}
          </div>
          <div className="text-[7px] text-neutral-400">{b.pageSize} · {b.orientation}</div>
        </div>
      </div>
    </section>
  );
}

