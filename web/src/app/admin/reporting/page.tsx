"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpCircle, Pencil, RotateCcw } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { Panel, PermButton } from "@/components/admin/parts";
import { NO_PERM, useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import { Input, Select, Switch, Tabs, Tag, cx, PageHeader } from "@/components/ui";
import { WIDGETS, SYSTEM_TEMPLATES } from "@/lib/report-catalog";
import { SYSTEM_THRESHOLDS } from "@/lib/reporting";
import type { ReportTemplate, Thresholds } from "@/lib/report-types";
import { TemplateEditor } from "@/components/reports/template-editor";
import { AudienceTag } from "@/components/reports/common";
import { formatDate } from "@/lib/dates";

type Tab = "widgets" | "templates" | "defaults" | "packaging";

export default function AdminReportingPage() {
  return (
    <Suspense fallback={null}>
      <AdminReporting />
    </Suspense>
  );
}

function AdminReporting() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (["widgets", "templates", "defaults", "packaging"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "widgets") as Tab;
  return (
    <AdminPage crumbs={[{ label: "Reporting" }]} width="wide">
      <PageHeader title={<>Reporting</>} lead={<>The building blocks every tenant inherits: widgets, system reports, default definitions and which reports each plan includes. Tenants can adjust them; changes apply to their next reports, never to ones already sent.</>} />
      <Tabs<Tab>
        label="Reporting sections"
        value={tab}
        onChange={(t) => router.replace(t === "widgets" ? "/admin/reporting" : `/admin/reporting?tab=${t}`, { scroll: false })}
        tabs={[
          { id: "widgets", label: "Widget library", count: WIDGETS.length },
          { id: "templates", label: "System templates", count: SYSTEM_TEMPLATES.length },
          { id: "defaults", label: "Defaults" },
          { id: "packaging", label: "Plan packaging" },
        ]}
      />
      <div key={tab} className="anim-enter">
        {tab === "widgets" && <Widgets />}
        {tab === "templates" && <SysTemplates />}
        {tab === "defaults" && <Defaults />}
        {tab === "packaging" && <Packaging />}
      </div>
    </AdminPage>
  );
}

function Widgets() {
  const { state, can, actions } = useAdmin();
  const { toast } = useStore();
  const ok = can("settings");
  const w = state.reporting.widgets;
  const used = (id: string) => state.reporting.systemTemplates.filter((t) => t.sections.some((s) => s.widget === id)).length;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[820px] text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">Widget</th>
            <th className="px-3 py-2 font-normal">Type</th>
            <th className="px-3 py-2 font-normal">Version</th>
            <th className="px-3 py-2 text-right font-normal">In templates</th>
            <th className="px-3 py-2 font-normal">Released to tenants</th>
            <th className="px-3 py-2 font-normal" />
          </tr>
        </thead>
        <tbody>
          {WIDGETS.map((m) => {
            const st = w[m.id] ?? { version: "1.0", released: true, updatedAt: "" };
            return (
              <tr key={m.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2">
                  <span className="font-medium">{m.name}</span>
                  <span className="block text-xs text-muted">{m.description}</span>
                </td>
                <td className="px-3 py-2">{m.kind}</td>
                <td className="px-3 py-2 tabular-nums">
                  {st.version}
                  <span className="block text-xs text-faint">{st.updatedAt ? formatDate(st.updatedAt) : ""}</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{used(m.id)}</td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-2">
                    <Switch label={`Release ${m.name}`} checked={st.released} disabled={!ok || m.id === "narrative"} onChange={(v) => (actions.setWidgetRelease(m.id, v), toast(v ? `${m.name} released to all tenants` : `${m.name} withdrawn · hidden from tenants' reports`))} />
                    {!st.released && <Tag tone="orange">Beta</Tag>}
                  </span>
                </td>
                <td className="px-3 py-2 text-right">
                  <PermButton perm="settings" size="sm" variant="ghost" onClick={() => (actions.publishWidgetVersion(m.id), toast(`${m.name} updated · tenants get it in their next reports`))}>
                    <ArrowUpCircle size={13} /> New version
                  </PermButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!ok && <p className="border-t border-line px-3 py-2 text-xs text-muted">{NO_PERM.settings}</p>}
    </div>
  );
}

function SysTemplates() {
  const { state, can, actions } = useAdmin();
  const { toast } = useStore();
  const [edit, setEdit] = useState<ReportTemplate | null>(null);
  const plansWith = (id: string) => state.plans.filter((p) => !p.archived && (state.reporting.packaging[p.id] ?? []).includes(id)).map((p) => p.name);
  return (
    <div className="flex flex-col gap-2">
      {state.reporting.systemTemplates.map((t) => {
        const orig = SYSTEM_TEMPLATES.find((x) => x.id === t.id);
        const changed = orig && JSON.stringify({ ...orig, updatedAt: "" }) !== JSON.stringify({ ...t, updatedAt: "" });
        return (
          <article key={t.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-line px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{t.name}</span>
                {t.audiences.map((a) => <AudienceTag key={a} a={a} />)}
                {changed && <Tag tone="blue">Edited</Tag>}
              </div>
              <p className="text-[13px] text-muted">{t.description}</p>
              <p className="mt-1 text-xs text-faint">
                {t.sections.filter((s) => s.visible).length} sections · {t.scopes.join(", ")} · plans: {plansWith(t.id).join(", ") || "none"} · updated {formatDate(t.updatedAt)}
              </p>
            </div>
            <div className="flex gap-1">
              <PermButton perm="settings" size="sm" variant="ghost" onClick={() => setEdit(t)}>
                <Pencil size={13} /> Edit
              </PermButton>
              {changed && orig && (
                <PermButton perm="settings" size="sm" variant="ghost" onClick={() => (actions.saveSystemTemplate(orig), toast("Back to the original template"))}>
                  <RotateCcw size={13} /> Reset
                </PermButton>
              )}
            </div>
          </article>
        );
      })}
      {!can("settings") && <p className="text-xs text-muted">{NO_PERM.settings}</p>}
      {edit && <TemplateEditor platform initial={edit} onClose={() => setEdit(null)} onSave={(t) => (actions.saveSystemTemplate({ ...t, system: true }), toast(`${t.name} published to tenants · their adjustments are kept`))} />}
    </div>
  );
}

function Defaults() {
  const { state, can, actions } = useAdmin();
  const { toast } = useStore();
  const ok = can("settings");
  const d = state.reporting.defaults;
  const [t, setT] = useState<Thresholds>(d.thresholds);
  const [pdf, setPdf] = useState(d.pdf);
  const dirty = JSON.stringify({ t, pdf }) !== JSON.stringify({ t: d.thresholds, pdf: d.pdf });
  const n = (k: keyof Thresholds, label: string, unit: string) => (
    <label className="flex items-center justify-between gap-3 py-2 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <Input type="number" min={0} aria-label={label} disabled={!ok} value={t[k] as number} onChange={(e) => setT({ ...t, [k]: Math.max(0, Number(e.target.value)) })} className="w-20" />
        <span className="w-24 text-[13px] text-muted">{unit}</span>
      </span>
    </label>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Definitions" right={<Tag>Tenants can change</Tag>}>
        <div className="divide-y divide-line">
          {n("redLateDays", "Breached when late by more than", "working days")}
          {n("blockedDays", "Blocked too long after", "working days")}
          {n("gateWaitDays", "Gate waiting too long after", "working days")}
          {n("kpiTolerance", "KPI below target by more than", "%")}
          {n("highRiskScore", "High risk score from", "out of 20")}
          <label className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>Reporting week and send time</span>
            <span className="flex gap-2">
              <Select aria-label="Week starts" disabled={!ok} value={t.periodStart} onChange={(e) => setT({ ...t, periodStart: e.target.value as Thresholds["periodStart"] })} className="w-28">
                <option value="Monday">Mon – Sun</option>
                <option value="Sunday">Sun – Sat</option>
              </Select>
              <Input type="time" aria-label="Send time" disabled={!ok} value={t.sendTime} onChange={(e) => setT({ ...t, sendTime: e.target.value })} className="w-28" />
            </span>
          </label>
        </div>
      </Panel>
      <Panel title="PDF layout" right={<Tag>Tenants can change</Tag>}>
        <div className="flex flex-col gap-3 text-sm">
          <label className="flex items-center justify-between gap-3">
            Page size
            <Select aria-label="Page size" disabled={!ok} value={pdf.pageSize} onChange={(e) => setPdf({ ...pdf, pageSize: e.target.value as "A4" | "Letter" })} className="w-32">
              <option>A4</option>
              <option>Letter</option>
            </Select>
          </label>
          <label className="flex items-center justify-between gap-3">
            Orientation
            <Select aria-label="Orientation" disabled={!ok} value={pdf.orientation} onChange={(e) => setPdf({ ...pdf, orientation: e.target.value as "landscape" | "portrait" })} className="w-32">
              <option value="landscape">Landscape</option>
              <option value="portrait">Portrait</option>
            </Select>
          </label>
          <label className="flex items-center justify-between gap-3">
            Cover page
            <Switch label="Cover page" disabled={!ok} checked={pdf.cover} onChange={(v) => setPdf({ ...pdf, cover: v })} />
          </label>
          <p className="text-xs text-muted">Applies to new tenants and to tenants that haven&apos;t set their own.</p>
        </div>
      </Panel>
      <div className="flex gap-2 lg:col-span-2">
        <PermButton perm="settings" variant="primary" disabled={!dirty} onClick={() => (actions.setReportDefaults({ thresholds: t, pdf }, "Definitions and PDF layout"), toast("Defaults saved · tenants that haven't changed them get them in their next reports"))}>
          Save defaults
        </PermButton>
        <PermButton perm="settings" variant="ghost" onClick={() => (setT(SYSTEM_THRESHOLDS), setPdf({ pageSize: "A4", orientation: "landscape", cover: true }))}>
          <RotateCcw size={13} /> Original values
        </PermButton>
      </div>
    </div>
  );
}

function Packaging() {
  const { state, can, actions } = useAdmin();
  const { toast } = useStore();
  const ok = can("plans");
  const plans = state.plans.filter((p) => !p.archived);
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-3 py-2 font-normal">Report</th>
              {plans.map((p) => (
                <th key={p.id} className="px-3 py-2 text-center font-normal">
                  {p.name}
                  <span className="block text-[11px] text-faint">{state.tenants.filter((t) => t.planId === p.id && t.status !== "Cancelled").length} tenants</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.reporting.systemTemplates.map((t) => (
              <tr key={t.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2">
                  <span className="font-medium">{t.name}</span>
                  <span className="block text-xs text-muted">{t.question}</span>
                </td>
                {plans.map((p) => {
                  const on = (state.reporting.packaging[p.id] ?? []).includes(t.id);
                  return (
                    <td key={p.id} className={cx("px-3 py-2 text-center", on && "bg-tone-green-bg/40")}>
                      <input type="checkbox" aria-label={`${t.name} in ${p.name}`} checked={on} disabled={!ok} onChange={(e) => (actions.setPackaging(p.id, t.id, e.target.checked), toast(`${t.name} ${e.target.checked ? "added to" : "removed from"} ${p.name}`))} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Tenants see reports outside their plan as locked cards. Their own templates based on a locked report are locked too. Sent reports stay readable.{!ok ? ` ${NO_PERM.plans}` : ""}</p>
    </div>
  );
}
