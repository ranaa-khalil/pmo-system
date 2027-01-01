"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronRight, Plus, Search } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { PermButton, PlanTag, TenantStatusTag, useUsage } from "@/components/admin/parts";
import { NewTenantDrawer } from "@/components/admin/new-tenant";
import { limitsOf, planOf, tightest, useAdmin } from "@/lib/admin-store";
import { LIMIT_LABEL, type Tenant, type TenantStatus } from "@/lib/admin-types";
import { daysBetween, formatDate, relative, todayISO } from "@/lib/dates";
import { usePersistentState } from "@/lib/hooks";
import { Chip, EmptyState, Input, Select, cx, PageHeader } from "@/components/ui";

const STATUSES: ("All" | TenantStatus)[] = ["All", "Active", "Trial", "Suspended", "Cancelled"];

export default function TenantsPage() {
  const { state } = useAdmin();
  const router = useRouter();
  const [status, setStatus] = usePersistentState<"All" | TenantStatus>("admin:tenants:status", "All");
  const [plan, setPlan] = usePersistentState("admin:tenants:plan", "all");
  const [near, setNear] = usePersistentState("admin:tenants:near", false);
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const shown = useMemo(
    () =>
      state.tenants
        .filter((t) => status === "All" || t.status === status)
        .filter((t) => plan === "all" || t.planId === plan)
        .filter((t) => !near || (tightest(state, t)?.pct ?? 0) >= 0.8)
        .filter((t) => !q || `${t.name} ${t.slug} ${state.users.filter((u) => u.tenantId === t.id).map((u) => u.email).join(" ")}`.toLowerCase().includes(q.toLowerCase())),
    [state, status, plan, near, q],
  );
  const count = (s: "All" | TenantStatus) => (s === "All" ? state.tenants.length : state.tenants.filter((t) => t.status === s).length);

  return (
    <AdminPage crumbs={[{ label: "Tenants" }]} width="wide" actions={<PermButton perm="tenants" variant="primary" onClick={() => setCreating(true)}><Plus size={14} /> New tenant</PermButton>}>
      <PageHeader title={<>Tenants</>} lead={<>Every organisation using Obelion. Open one to manage its members, plan, features, keys and branding.</>} />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUSES.map((s) => (
            <Chip key={s} on={status === s} onClick={() => setStatus(s)}>
              {s} <span className="tabular-nums text-faint">{count(s)}</span>
            </Chip>
          ))}
          <span className="mx-1 h-5 w-px bg-line" />
          <Chip on={near} onClick={() => setNear(!near)}>Near a limit</Chip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, subdomain or member email" aria-label="Search tenants" className="w-full pl-8" />
          </div>
          <Select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} className="w-44">
            <option value="all">All plans</option>
            {state.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <span className="text-[13px] text-muted">{shown.length} of {state.tenants.length}</span>
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No tenants match" body="Try another status or plan, or clear the search." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[880px] text-[13px]">
            <thead>
              <tr className="border-b border-line bg-side text-left text-xs text-muted">
                <th className="px-4 py-2 font-medium">Tenant</th>
                <th className="px-3 py-2 font-medium">Plan</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Members</th>
                <th className="px-3 py-2 text-right font-medium">Projects</th>
                <th className="w-48 px-3 py-2 font-medium">Closest limit</th>
                <th className="px-3 py-2 font-medium">Renewal / trial</th>
                <th className="px-3 py-2 font-medium">Last active</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="stagger">
              {shown.map((t) => <Row key={t.id} t={t} onOpen={() => router.push(`/admin/tenants/${t.id}`)} />)}
            </tbody>
          </table>
        </div>
      )}
      <NewTenantDrawer open={creating} onClose={() => setCreating(false)} />
    </AdminPage>
  );
}

function Row({ t, onOpen }: { t: Tenant; onOpen: () => void }) {
  const { state } = useAdmin();
  const usage = useUsage(t);
  const lim = limitsOf(state, t);
  const tight = tightest(state, { ...t, usage });
  const today = todayISO();
  const pct = tight?.pct ?? null;
  return (
    <tr onClick={onOpen} className="cursor-pointer border-b border-line last:border-0 hover:bg-hover">
      <td className="px-4 py-2.5">
        <Link href={`/admin/tenants/${t.id}`} onClick={(e) => e.stopPropagation()} className="block font-medium hover:underline">{t.name}</Link>
        <span className="text-xs text-muted">{t.slug}.pmo.obelion.ai</span>
      </td>
      <td className="px-3 py-2.5"><PlanTag name={planOf(state, t).name} /></td>
      <td className="px-3 py-2.5"><TenantStatusTag status={t.status} /></td>
      <td className="px-3 py-2.5 text-right tabular-nums">{usage.users}<span className="text-faint"> / {lim.users ?? "∞"}</span></td>
      <td className="px-3 py-2.5 text-right tabular-nums">{usage.projects}<span className="text-faint"> / {lim.projects ?? "∞"}</span></td>
      <td className="px-3 py-2.5">
        {t.status === "Cancelled" ? (
          <span className="text-xs text-faint">—</span>
        ) : tight && pct !== null ? (
          <div className="flex items-center gap-2" title={`${LIMIT_LABEL[tight.key]}: ${Math.round(pct * 100)}%`}>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-tone-gray-bg">
              <div className={cx("h-full rounded-full", pct >= 1 ? "bg-fill-red" : pct >= 0.8 ? "bg-fill-orange" : "bg-fill-green")} style={{ width: `${Math.min(100, Math.max(3, pct * 100))}%` }} />
            </div>
            <span className={cx("w-24 truncate text-xs", pct >= 0.8 ? "text-tone-orange" : "text-muted")}>{LIMIT_LABEL[tight.key].replace(" / month", "")} {Math.round(pct * 100)}%</span>
          </div>
        ) : (
          <span className="text-xs text-faint">All unlimited</span>
        )}
      </td>
      <td className="px-3 py-2.5 text-muted">
        {t.status === "Trial" && t.trialEndsAt ? <span className="text-tone-blue">Trial ends {relative(t.trialEndsAt)}</span> : t.status === "Cancelled" ? "—" : t.renewalDate ? <span className={daysBetween(today, t.renewalDate) <= 30 ? "text-text" : undefined}>{formatDate(t.renewalDate)}</span> : "—"}
      </td>
      <td className={cx("px-3 py-2.5", daysBetween(t.lastActiveAt, today) >= 30 ? "text-tone-orange" : "text-muted")}>{relative(t.lastActiveAt)}</td>
      <td className="pr-3 text-faint"><ChevronRight size={15} /></td>
    </tr>
  );
}
