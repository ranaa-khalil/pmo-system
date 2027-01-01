"use client";

import { useRouteId } from "@/lib/route-id";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ChevronDown, LifeBuoy, PauseCircle, PlayCircle, XCircle } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { PermButton, PlanTag, ReasonModal, TenantStatusTag } from "@/components/admin/parts";
import { ApiKeysTab, AuditTab, BrandingTab, DangerTab, FeaturesTab, IntegrationsTab, MembersTab, OverviewTab, PlanTab } from "@/components/admin/tenant-tabs";
import { planOf, useAdmin } from "@/lib/admin-store";
import type { TenantStatus } from "@/lib/admin-types";
import { useStore } from "@/lib/store";
import { formatDate } from "@/lib/dates";
import { Button, EmptyState, Menu, MenuItem, Tabs } from "@/components/ui";

const TABS = ["overview", "members", "plan", "features", "branding", "integrations", "keys", "audit", "danger"] as const;
type Tab = (typeof TABS)[number];

export default function TenantPageWrap() {
  return (
    <Suspense>
      <TenantPage />
    </Suspense>
  );
}

function TenantPage() {
  const { id } = useRouteId();
  const search = useSearchParams();
  const router = useRouter();
  const admin = useAdmin();
  const { actions: ws, toast } = useStore();
  const t = admin.state.tenants.find((x) => x.id === id);
  const tab = (TABS as readonly string[]).includes(search.get("tab") ?? "") ? (search.get("tab") as Tab) : "overview";
  const [statusTo, setStatusTo] = useState<TenantStatus | null>(null);
  const [support, setSupport] = useState(false);

  if (!t) {
    return (
      <AdminPage crumbs={[{ label: "Tenants", href: "/admin/tenants" }, { label: "Not found" }]}>
        <EmptyState title="This tenant doesn't exist" body="It may have been deleted." action={<Button onClick={() => router.push("/admin/tenants")}>All tenants</Button>} />
      </AdminPage>
    );
  }
  const members = admin.state.users.filter((u) => u.tenantId === t.id);
  const keys = admin.state.apiKeys.filter((k) => k.tenantId === t.id && !k.revokedAt);
  const owner = members.find((m) => m.role === "Company Admin" && m.status === "Active");
  const go = (v: Tab) => router.replace(`/admin/tenants/${t.id}${v === "overview" ? "" : `?tab=${v}`}`, { scroll: false });

  const statusCopy: Record<TenantStatus, { title: string; body: string; confirm: string; danger?: boolean }> = {
    Suspended: { title: `Suspend ${t.name}?`, body: "Members can't sign in and the client portal closes. Data, settings and API keys are kept, and you can reactivate any time.", confirm: "Suspend tenant", danger: true },
    Cancelled: { title: `Cancel ${t.name}?`, body: "Members lose access, API keys stop working and the renewal is cleared. Data is kept so it can be exported; you can delete it afterwards from Danger zone.", confirm: "Cancel tenant", danger: true },
    Active: { title: `Reactivate ${t.name}?`, body: "Members can sign in again and everything works as before.", confirm: "Reactivate" },
    Trial: { title: "", body: "", confirm: "" },
  };

  return (
    <AdminPage
      width="wide"
      crumbs={[{ label: "Tenants", href: "/admin/tenants" }, { label: t.name }]}
      actions={
        <>
          <PermButton perm="support" onClick={() => setSupport(true)} disabled={t.status === "Cancelled"} title={t.status === "Cancelled" ? "A cancelled workspace can't be opened" : undefined}>
            <LifeBuoy size={14} /> Open workspace
          </PermButton>
          {admin.can("tenants") && (
            <Menu
              align="right"
              trigger={({ toggle, open }) => (
                <Button onClick={toggle} aria-expanded={open} aria-haspopup="menu">Status <ChevronDown size={14} /></Button>
              )}
            >
              {(close) => (
                <>
                  {t.status !== "Active" && <MenuItem icon={<PlayCircle size={15} />} onClick={() => { close(); setStatusTo("Active"); }}>{t.status === "Trial" ? "Activate (end trial)" : "Reactivate"}</MenuItem>}
                  {(t.status === "Active" || t.status === "Trial") && <MenuItem icon={<PauseCircle size={15} />} onClick={() => { close(); setStatusTo("Suspended"); }}>Suspend</MenuItem>}
                  {t.status !== "Cancelled" && <MenuItem danger icon={<XCircle size={15} />} onClick={() => { close(); setStatusTo("Cancelled"); }}>Cancel tenant</MenuItem>}
                </>
              )}
            </Menu>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg text-lg font-bold text-white" style={{ background: t.branding.color }}>{t.name[0]}</span>
          <div className="min-w-0 flex-1">
            <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em] sm:text-[34px]">{t.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
              <TenantStatusTag status={t.status} />
              <PlanTag name={planOf(admin.state, t).name} />
              <span>{t.slug}.pmo.obelion.ai</span>
              <span>Company Admin: {owner ? `${owner.name}` : "none"}</span>
              <span>Since {formatDate(t.createdAt)}</span>
            </div>
          </div>
        </div>
        {t.status !== "Active" && t.statusReason && (
          <p className="rounded-md bg-side px-3 py-2 text-[13px] text-muted"><span className="font-medium text-text">{t.status}:</span> {t.statusReason}</p>
        )}
      </div>

      <Tabs<Tab>
        label="Tenant sections"
        value={tab}
        onChange={go}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "members", label: "Members", count: members.length },
          { id: "plan", label: "Plan & limits" },
          { id: "features", label: "Features" },
          { id: "branding", label: "Branding" },
          { id: "integrations", label: "Integrations" },
          { id: "keys", label: "API keys", count: keys.length },
          { id: "audit", label: "Audit log" },
          { id: "danger", label: "Danger zone" },
        ]}
      />

      <div key={tab} className="anim-enter">
        {tab === "overview" && <OverviewTab t={t} go={go} />}
        {tab === "members" && <MembersTab t={t} />}
        {tab === "plan" && <PlanTab t={t} />}
        {tab === "features" && <FeaturesTab t={t} />}
        {tab === "branding" && <BrandingTab t={t} />}
        {tab === "integrations" && <IntegrationsTab t={t} />}
        {tab === "keys" && <ApiKeysTab t={t} />}
        {tab === "audit" && <AuditTab tenantId={t.id} />}
        {tab === "danger" && <DangerTab t={t} />}
      </div>

      <ReasonModal
        open={!!statusTo && statusTo !== "Trial"}
        title={statusTo ? statusCopy[statusTo].title : ""}
        body={statusTo ? statusCopy[statusTo].body : ""}
        confirm={statusTo ? statusCopy[statusTo].confirm : ""}
        danger={statusTo ? statusCopy[statusTo].danger : false}
        reasonHint="Shown on the tenant and kept in the audit log"
        onClose={() => setStatusTo(null)}
        onConfirm={(reason) => {
          admin.actions.setTenantStatus(t.id, statusTo!, reason);
          toast(`${t.name} is now ${statusTo!.toLowerCase()}`, { tone: "success" });
          setStatusTo(null);
        }}
      />
      <ReasonModal
        open={support}
        title={`Open ${t.name} for support`}
        body={<>You&apos;ll be signed in to the workspace as its Company Admin{owner ? ` (${owner.name})` : ""} for {admin.state.settings.supportMinutes} minutes. The owner is notified and everything you do is logged. Demo: every workspace opens the sample data.</>}
        confirm="Open workspace"
        reasonHint="Shown to the Company Admin and kept in the audit log, e.g. a ticket number"
        onClose={() => setSupport(false)}
        onConfirm={(reason) => {
          admin.actions.startSupport(t.id, reason);
          ws.startSession(owner && owner.tenantId === "t-opex" ? owner.id : "u-rana");
          setSupport(false);
          router.push("/");
        }}
      />
    </AdminPage>
  );
}
