"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Info, TriangleAlert } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { KeyVal, Panel, PermButton } from "@/components/admin/parts";
import { useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import type { PlatformSettings } from "@/lib/admin-types";
import { Button, ConfirmModal, Field, Input, Select, Switch, Tabs, Textarea, cx, PageHeader } from "@/components/ui";
import { RolesAndPermissions } from "@/components/admin/roles";

type Tab = "general" | "email" | "ai" | "announcement" | "support" | "roles" | "system";
const TABS: { id: Tab; label: string }[] = [
  { id: "general", label: "General" },
  { id: "roles", label: "Roles & permissions" },
  { id: "email", label: "Email" },
  { id: "ai", label: "AI" },
  { id: "announcement", label: "Announcement" },
  { id: "support", label: "Support access" },
  { id: "system", label: "System" },
];

export default function AdminSettingsPage() {
  return (
    <Suspense fallback={null}>
      <AdminSettings />
    </Suspense>
  );
}

function AdminSettings() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (TABS.some((t) => t.id === sp.get("tab")) ? sp.get("tab") : "general") as Tab;
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const s = state.settings;
  const [f, setF] = useState<PlatformSettings>(s);
  const [aiOff, setAiOff] = useState(false);
  useEffect(() => setF(state.settings), [state.settings]);
  const ok = can("settings");
  const dirty = JSON.stringify(f) !== JSON.stringify(s);
  const planName = (id: string) => state.plans.find((p) => p.id === id)?.name ?? "";

  const save = () => {
    const changed: string[] = [];
    if (f.defaultPlanId !== s.defaultPlanId) changed.push(`default plan ${planName(s.defaultPlanId)} → ${planName(f.defaultPlanId)}`);
    if (f.trialDays !== s.trialDays) changed.push(`trial ${s.trialDays} → ${f.trialDays} days`);
    if (f.currency !== s.currency) changed.push(`currency ${s.currency} → ${f.currency}`);
    if (f.emailFrom !== s.emailFrom || f.emailFromName !== s.emailFromName) changed.push("email sender");
    if (f.aiProvider !== s.aiProvider || f.aiModel !== s.aiModel) changed.push(`AI ${s.aiProvider} · ${s.aiModel} → ${f.aiProvider} · ${f.aiModel}`);
    if (f.supportMinutes !== s.supportMinutes) changed.push(`support access ${s.supportMinutes} → ${f.supportMinutes} min`);
    if (JSON.stringify(f.announcement) !== JSON.stringify(s.announcement)) changed.push(f.announcement.on ? "announcement on" : "announcement off");
    actions.updateSettings(f, changed.join("; ") || "Settings");
    toast("Platform settings saved", { tone: "success" });
  };

  return (
    <AdminPage crumbs={[{ label: "Settings" }]}>
      <PageHeader title={<>Platform settings</>} lead={<>Defaults and switches that apply to every tenant.{!ok && " Only a super admin can change them."}</>} />
      <Tabs<Tab> label="Settings sections" value={tab} onChange={(t) => router.replace(t === "general" ? "/admin/settings" : `/admin/settings?tab=${t}`, { scroll: false })} tabs={TABS} className="-mb-3" />
      <div key={tab} className="anim-enter flex flex-col gap-6">
      {tab === "roles" && <RolesAndPermissions />}
      {tab === "general" && (<>

      <Panel title="New tenants">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Default plan">{(id) => <Select id={id} disabled={!ok} value={f.defaultPlanId} onChange={(e) => setF({ ...f, defaultPlanId: e.target.value })}>{state.plans.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
          <Field label="Trial length (days)">{(id) => <Input id={id} type="number" min={1} max={90} disabled={!ok} value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: Math.max(1, Math.min(90, Number(e.target.value) || 14)) })} />}</Field>
        </div>
      </Panel>

      <Panel title="Billing" right={<span className="text-xs text-muted">Payments are handled outside Obelion</span>}>
        <Field label="Currency" hint="Used for plan prices and revenue across the console">
          {(id) => <Select id={id} disabled={!ok} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} className="w-40">{["SAR", "AED", "USD", "EUR"].map((c) => <option key={c}>{c}</option>)}</Select>}
        </Field>
      </Panel>
      </>)}

      {tab === "email" && <Panel title="Email">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Sender name">{(id) => <Input id={id} disabled={!ok} value={f.emailFromName} onChange={(e) => setF({ ...f, emailFromName: e.target.value })} />}</Field>
          <Field label="Sender address" hint="Scheduled reports, notifications and client portal emails">{(id) => <Input id={id} type="email" disabled={!ok} value={f.emailFrom} onChange={(e) => setF({ ...f, emailFrom: e.target.value })} />}</Field>
        </div>
      </Panel>}

      {tab === "ai" && <Panel title="AI" right={<Switch checked={s.aiEnabled} disabled={!ok} label="AI on for all tenants" onChange={(v) => (v ? (actions.updateSettings({ aiEnabled: true }, "AI switched on platform-wide", "Off", "On"), toast("AI is on for all tenants")) : setAiOff(true))} />}>
        <div className="flex flex-col gap-4">
          {!s.aiEnabled && <p className="flex items-center gap-2 rounded-md bg-tone-orange-bg px-3 py-2 text-[13px] text-tone-orange"><TriangleAlert size={14} /> AI is off for every tenant. Copilot, briefings and drafting are unavailable.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Default provider">{(id) => <Select id={id} disabled={!ok} value={f.aiProvider} onChange={(e) => setF({ ...f, aiProvider: e.target.value })}>{["Anthropic", "Azure OpenAI", "OpenAI"].map((p) => <option key={p}>{p}</option>)}</Select>}</Field>
            <Field label="Default model" hint="Tenants can override in their integrations">{(id) => <Input id={id} disabled={!ok} value={f.aiModel} onChange={(e) => setF({ ...f, aiModel: e.target.value })} />}</Field>
          </div>
        </div>
      </Panel>}

      {tab === "announcement" && <Panel title="Announcement" right={<Switch checked={f.announcement.on} disabled={!ok} label="Show announcement" onChange={(v) => setF({ ...f, announcement: { ...f.announcement, on: v } })} />}>
        <div className="flex flex-col gap-4">
          <Field label="Message" hint="Shown at the top of every workspace until people close it">{(id) => <Textarea id={id} disabled={!ok} value={f.announcement.text} onChange={(e) => setF({ ...f, announcement: { ...f.announcement, text: e.target.value } })} className="min-h-[60px]" />}</Field>
          <Field label="Tone">{(id) => <Select id={id} disabled={!ok} value={f.announcement.tone} onChange={(e) => setF({ ...f, announcement: { ...f.announcement, tone: e.target.value as PlatformSettings["announcement"]["tone"] } })} className="w-48"><option value="blue">Information</option><option value="orange">Warning</option><option value="red">Incident</option></Select>}</Field>
          <div className={cx("flex items-center gap-2 rounded-md px-3 py-2 text-[13px]", { blue: "bg-tone-blue-bg text-tone-blue", orange: "bg-tone-orange-bg text-tone-orange", red: "bg-tone-red-bg text-tone-red" }[f.announcement.tone], !f.announcement.on && "opacity-50")}>
            {f.announcement.tone === "blue" ? <Info size={15} /> : <TriangleAlert size={15} />}
            <span>{f.announcement.text || "Your message"}</span>
          </div>
        </div>
      </Panel>}

      {tab === "support" && <Panel title="Support access">
        <Field label="How long a support session lasts" hint="Admins open a workspace as its Company Admin; they're notified and every session is logged">
          {(id) => <Select id={id} disabled={!ok} value={String(f.supportMinutes)} onChange={(e) => setF({ ...f, supportMinutes: Number(e.target.value) })} className="w-40">{[15, 30, 60, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select>}
        </Field>
      </Panel>}

      {tab === "system" && <Panel title="System">
        <div className="-my-2 divide-y divide-line">
          <KeyVal k="Version">1.1.0 (redesign)</KeyVal>
          <KeyVal k="Environment">Production · Riyadh region</KeyVal>
          <KeyVal k="Tenants">{state.tenants.length}</KeyVal>
        </div>
      </Panel>}
      </div>

      {dirty && (
        <div className="sticky bottom-4 z-10 flex items-center justify-end gap-2 rounded-lg border border-line bg-bg/95 p-3 shadow-pop backdrop-blur">
          <span className="flex-1 text-[13px] text-muted">Unsaved changes</span>
          <Button onClick={() => setF(s)}>Discard</Button>
          <PermButton perm="settings" variant="primary" onClick={save}>Save settings</PermButton>
        </div>
      )}
      <ConfirmModal open={aiOff} danger title="Turn AI off for every tenant?" body="Copilot, briefings, drafting and AI proposals stop working in all workspaces until it's switched back on." confirm="Turn AI off" onClose={() => setAiOff(false)} onConfirm={() => { actions.updateSettings({ aiEnabled: false }, "AI switched off platform-wide", "On", "Off"); toast("AI is off for all tenants"); setAiOff(false); }} />
    </AdminPage>
  );
}
