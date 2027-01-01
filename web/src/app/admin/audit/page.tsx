"use client";

import { useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { AuditList } from "@/components/admin/audit-list";
import { useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import { Button, Input, Select, PageHeader } from "@/components/ui";

export default function AuditPage() {
  const { state } = useAdmin();
  const { toast } = useStore();
  const [q, setQ] = useState("");
  const [actor, setActor] = useState("all");
  const [tenant, setTenant] = useState("all");
  const [action, setAction] = useState("all");
  const actions = useMemo(() => [...new Set(state.audit.map((a) => a.action))].sort(), [state.audit]);
  const shown = state.audit.filter(
    (e) => (actor === "all" || e.actorId === actor) && (tenant === "all" || (tenant === "platform" ? !e.tenantId : e.tenantId === tenant)) && (action === "all" || e.action === action) && (!q || `${e.action} ${e.detail} ${e.reason ?? ""} ${e.before ?? ""} ${e.after ?? ""}`.toLowerCase().includes(q.toLowerCase())),
  );
  const exportCsv = () => {
    const rows = [["When", "Admin", "Tenant", "Action", "Detail", "Before", "After", "Reason"], ...shown.map((e) => [e.at, state.admins.find((a) => a.id === e.actorId)?.name ?? "System", state.tenants.find((t) => t.id === e.tenantId)?.name ?? "", e.action, e.detail, e.before ?? "", e.after ?? "", e.reason ?? ""])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "obelion-admin-audit.csv";
    a.click();
    toast(`Exported ${shown.length} entries`);
  };
  return (
    <AdminPage crumbs={[{ label: "Audit log" }]} width="wide" actions={<Button onClick={exportCsv}><Download size={14} /> Export CSV</Button>}>
      <PageHeader title={<>Audit log</>} lead={<>Every action taken in this console: who, what, when, what changed and why. Entries can&apos;t be edited or deleted.</>} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search details and reasons" aria-label="Search audit log" className="w-full pl-8" />
        </div>
        <Select aria-label="Admin" value={actor} onChange={(e) => setActor(e.target.value)} className="w-44">
          <option value="all">Any admin</option>
          {state.admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
        <Select aria-label="Tenant" value={tenant} onChange={(e) => setTenant(e.target.value)} className="w-48">
          <option value="all">Any tenant</option>
          <option value="platform">Platform only</option>
          {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select aria-label="Action" value={action} onChange={(e) => setAction(e.target.value)} className="w-48">
          <option value="all">Any action</option>
          {actions.map((a) => <option key={a}>{a}</option>)}
        </Select>
        <span className="text-[13px] text-muted">{shown.length} entries</span>
      </div>
      <AuditList entries={shown} />
    </AdminPage>
  );
}
