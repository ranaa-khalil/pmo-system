"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight, Clock, Gauge, PauseCircle, Sparkles, TrendingUp, UserX } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { PlanTag, Panel, TenantStatusTag, useUsage } from "@/components/admin/parts";
import { fmtMoney, monthlyValue, planOf, tightest, useAdmin, limitsOf } from "@/lib/admin-store";
import { LIMIT_LABEL, type Tenant } from "@/lib/admin-types";
import { daysBetween, formatDate, formatDateTime, todayISO } from "@/lib/dates";
import { StatCard, cx, PageHeader } from "@/components/ui";

export default function AdminOverview() {
  const { state } = useAdmin();
  const today = todayISO();
  const ts = state.tenants;
  const by = (s: Tenant["status"]) => ts.filter((t) => t.status === s).length;
  const live = ts.filter((t) => t.status !== "Cancelled");
  const mrr = ts.reduce((a, t) => a + monthlyValue(state, t), 0);
  const users = live.reduce((a, t) => a + t.usage.users, 0);
    const ai = live.reduce((a, t) => a + t.usage.aiCalls, 0);
  const cur = state.settings.currency;

  const attention = useMemo(() => {
    const out: { t: Tenant; icon: React.ReactNode; tone: string; text: string; sort: number }[] = [];
    ts.forEach((t) => {
      if (t.status === "Cancelled") return;
      const tight = tightest(state, t);
      if (tight && tight.pct >= 0.8) out.push({ t, icon: <Gauge size={15} />, tone: tight.pct >= 1 ? "text-tone-red" : "text-tone-orange", text: `${LIMIT_LABEL[tight.key]} at ${Math.round(tight.pct * 100)}% of the plan limit`, sort: 1 });
      if (t.status === "Trial" && t.trialEndsAt) out.push({ t, icon: <Clock size={15} />, tone: "text-tone-blue", text: `Trial ends ${daysBetween(today, t.trialEndsAt) <= 0 ? "today" : `in ${daysBetween(today, t.trialEndsAt)} days`} · ${formatDate(t.trialEndsAt)}`, sort: 0 });
      if (t.status === "Suspended") out.push({ t, icon: <PauseCircle size={15} />, tone: "text-tone-orange", text: `Suspended · ${t.statusReason ?? "no reason recorded"}`, sort: 2 });
      if (t.status === "Active" && t.renewalDate && daysBetween(today, t.renewalDate) <= 30) out.push({ t, icon: <TrendingUp size={15} />, tone: "text-tone-blue", text: `Renews in ${daysBetween(today, t.renewalDate)} days · ${t.billingRef || "no billing reference"}`, sort: 3 });
      if (t.status === "Active" && daysBetween(t.lastActiveAt, today) >= 30) out.push({ t, icon: <UserX size={15} />, tone: "text-muted", text: `No activity for ${daysBetween(t.lastActiveAt, today)} days`, sort: 4 });
    });
    return out.sort((a, b) => a.sort - b.sort);
  }, [ts, state, today]);

  // Plan distribution (non-cancelled tenants)
  const dist = state.plans
    .map((p) => ({ p, n: live.filter((t) => t.planId === p.id).length, mrr: live.filter((t) => t.planId === p.id).reduce((a, t) => a + monthlyValue(state, t), 0) }))
    .filter((d) => d.n > 0 || !d.p.archived);
  const colors = ["bg-faint", "bg-fill-blue", "bg-fill-purple", "bg-fill-green", "bg-fill-orange", "bg-fill-pink"];

  // New tenants per month, last 6 months
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - (5 - i));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return { key, label: d.toLocaleString("en-GB", { month: "short" }), n: ts.filter((t) => t.createdAt.startsWith(key)).length };
  });
  const maxN = Math.max(1, ...months.map((m) => m.n));

  return (
    <AdminPage crumbs={[{ label: "Overview" }]}>
      <PageHeader title={<>Platform overview</>} lead={<>
          {ts.length} tenants: {by("Active")} active, {by("Trial")} on trial, {by("Suspended")} suspended, {by("Cancelled")} cancelled. {attention.length ? `${attention.length} things need a look.` : "Nothing needs a look."}
        </>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Paying tenants" value={by("Active")} caption={`${by("Trial")} on trial`} href="/admin/tenants" />
        <StatCard label="Monthly revenue" value={fmtMoney(Math.round(mrr), cur)} caption="Active tenants, yearly plans ÷ 12" />
        <StatCard label="Members" value={users.toLocaleString("en-US")} caption="Across all active tenants" href="/admin/people" />
        <StatCard label="AI calls this month" value={ai.toLocaleString("en-US")} caption={state.settings.aiEnabled ? `${state.settings.aiProvider} · ${state.settings.aiModel}` : "AI is switched off platform-wide"} />
      </div>

      <Panel title="Needs a look" right={<span className="text-xs text-muted">{attention.length}</span>}>
        {attention.length === 0 ? (
          <p className="text-[13px] text-muted">Every tenant is within limits, no trials ending, nothing suspended.</p>
        ) : (
          <ul className="-my-1 flex flex-col divide-y divide-line">
            {attention.map((a, i) => (
              <li key={i}>
                <Link href={`/admin/tenants/${a.t.id}`} className="group flex items-center gap-3 rounded-md py-2.5 hover:bg-hover sm:px-2">
                  <span className={cx("shrink-0", a.tone)}>{a.icon}</span>
                  <span className="w-44 shrink-0 truncate text-sm font-medium">{a.t.name}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{a.text}</span>
                  <span className="hidden sm:block"><PlanTag name={planOf(state, a.t).name} /></span>
                  <ArrowRight size={14} className="text-faint group-hover:text-text" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Plans" right={<Link href="/admin/plans" className="text-xs text-link hover:underline">Manage plans</Link>}>
          <div className="flex h-3 overflow-hidden rounded-full bg-tone-gray-bg" role="img" aria-label="Tenants per plan">
            {dist.map((d, i) => d.n > 0 && <span key={d.p.id} className={colors[i % colors.length]} style={{ width: `${(d.n / Math.max(1, live.length)) * 100}%` }} title={`${d.p.name}: ${d.n}`} />)}
          </div>
          <ul className="mt-4 flex flex-col gap-2">
            {dist.map((d, i) => (
              <li key={d.p.id} className="flex items-center gap-2.5 text-[13px]">
                <span className={cx("size-2.5 rounded-sm", colors[i % colors.length])} />
                <span className="flex-1">{d.p.name}{d.p.visibility === "Legacy" && <span className="text-faint"> · legacy</span>}</span>
                <span className="w-24 text-right tabular-nums text-muted">{d.n} tenant{d.n === 1 ? "" : "s"}</span>
                <span className="w-24 text-right tabular-nums">{d.p.monthly === 0 ? "Free" : d.mrr ? <>{fmtMoney(Math.round(d.mrr), cur)}<span className="text-faint"> /mo</span></> : <span className="text-faint">—</span>}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="New tenants" right={<span className="text-xs text-muted">last 6 months</span>}>
          <div className="flex h-32 items-end gap-3">
            {months.map((m) => (
              <div key={m.key} className="flex flex-1 flex-col items-center gap-1.5">
                <span className="text-xs tabular-nums text-muted">{m.n || ""}</span>
                <div className="anim-grow w-full rounded-t bg-fill-blue/80" style={{ height: `${Math.max(3, (m.n / maxN) * 88)}px` }} title={`${m.n} new in ${m.label}`} />
                <span className="text-xs text-muted">{m.label}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Largest tenants" right={<Link href="/admin/tenants" className="text-xs text-link hover:underline">All tenants</Link>}>
          <ul className="-my-1 flex flex-col divide-y divide-line">
            {[...live].sort((a, b) => b.usage.users - a.usage.users).slice(0, 5).map((t) => <BigRow key={t.id} t={t} />)}
          </ul>
        </Panel>
        <Panel title="Recent admin activity" right={<Link href="/admin/audit" className="text-xs text-link hover:underline">Audit log</Link>}>
          <ul className="-my-1 flex flex-col divide-y divide-line">
            {state.audit.slice(0, 6).map((e) => (
              <li key={e.id} className="flex flex-col py-2 text-[13px]">
                <span><span className="font-medium">{state.admins.find((a) => a.id === e.actorId)?.name ?? "System"}</span> · {e.action.toLowerCase()} <span className="text-muted">{e.detail}</span></span>
                <span className="text-xs text-faint">{formatDateTime(e.at)}{e.reason ? ` · “${e.reason}”` : ""}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-faint"><Sparkles size={12} /> Revenue is calculated from plan prices. Payments are handled outside Obelion.</p>
    </AdminPage>
  );
}

function BigRow({ t }: { t: Tenant }) {
  const { state } = useAdmin();
  const usage = useUsage(t);
  const lim = limitsOf(state, t);
  return (
    <li>
      <Link href={`/admin/tenants/${t.id}`} className="flex items-center gap-3 py-2.5 text-[13px] hover:bg-hover sm:px-2">
        <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
        <TenantStatusTag status={t.status} />
        <span className="w-28 text-right tabular-nums text-muted">{usage.users} / {lim.users ?? "∞"} members</span>
      </Link>
    </li>
  );
}
