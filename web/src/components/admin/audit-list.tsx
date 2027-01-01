"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useAdmin } from "@/lib/admin-store";
import type { AuditEntry } from "@/lib/admin-types";
import { formatDateTime } from "@/lib/dates";
import { EmptyState } from "../ui";

export function AuditList({ entries, showTenant = true }: { entries: AuditEntry[]; showTenant?: boolean }) {
  const { state } = useAdmin();
  if (!entries.length) return <EmptyState title="Nothing logged yet" body="Every admin action on tenants, plans, people and settings is recorded here." />;
  return (
    <ol className="flex flex-col divide-y divide-line rounded-lg border border-line">
      {entries.map((e) => {
        const who = state.admins.find((a) => a.id === e.actorId);
        const t = state.tenants.find((x) => x.id === e.tenantId);
        return (
          <li key={e.id} className="flex flex-col gap-1 px-4 py-3 text-[13px] sm:flex-row sm:gap-4">
            <span className="w-40 shrink-0 text-xs tabular-nums text-muted sm:pt-0.5">{formatDateTime(e.at)}</span>
            <div className="min-w-0 flex-1">
              <div>
                <span className="font-medium">{e.action}</span>
                <span className="text-muted"> · {e.detail}</span>
                {showTenant && t && (
                  <>
                    <span className="text-muted"> · </span>
                    <Link href={`/admin/tenants/${t.id}`} className="text-link hover:underline">{t.name}</Link>
                  </>
                )}
              </div>
              {(e.before || e.after) && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="rounded bg-tone-red-bg px-1.5 py-0.5 text-tone-red line-through decoration-tone-red/40">{e.before ?? "—"}</span>
                  <ArrowRight size={12} className="text-faint" />
                  <span className="rounded bg-tone-green-bg px-1.5 py-0.5 text-tone-green">{e.after ?? "—"}</span>
                </div>
              )}
              {e.reason && <div className="mt-1 text-xs text-muted">Reason: “{e.reason}”</div>}
            </div>
            <span className="shrink-0 text-xs text-muted sm:w-36 sm:text-right">{who ? `${who.name} · ${who.role}` : "System"}</span>
          </li>
        );
      })}
    </ol>
  );
}
