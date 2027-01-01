"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useAdmin, usePct, fmtLimit, type AdminPerm, NO_PERM } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import type { LimitKey, Tenant, TenantStatus } from "@/lib/admin-types";
import { Button, Field, FieldError, Modal, Tag, Textarea, cx } from "../ui";

export function TenantStatusTag({ status }: { status: TenantStatus }) {
  const tone = { Active: "green", Trial: "blue", Suspended: "orange", Cancelled: "gray" } as const;
  return <Tag tone={tone[status]}>{status}</Tag>;
}

export function PlanTag({ name }: { name: string }) {
  return <span className="inline-flex h-[22px] items-center rounded border border-line px-2 text-xs font-medium text-muted">{name}</span>;
}

/** Usage against a limit: bar + numbers. Orange at 80%, red at 100%. */
export function UsageBar({ label, used, limit, k, compact }: { label?: string; used: number; limit: number | null; k?: LimitKey; compact?: boolean }) {
  const pct = usePct(used, limit);
  const tone = pct === null ? "bg-fill-green" : pct >= 1 ? "bg-fill-red" : pct >= 0.8 ? "bg-fill-orange" : "bg-fill-green";
  const usedTxt = k === "storageGb" ? `${used} GB` : used.toLocaleString("en-US");
  return (
    <div className={cx("flex flex-col", compact ? "gap-1" : "gap-1.5")}>
      {(label || !compact) && (
        <div className="flex items-baseline justify-between gap-2 text-[13px]">
          {label && <span className="text-muted">{label}</span>}
          <span className="tabular-nums">
            <span className={cx("font-medium", pct !== null && pct >= 1 && "text-tone-red")}>{usedTxt}</span>
            <span className="text-muted"> / {fmtLimit(limit, k)}</span>
          </span>
        </div>
      )}
      <div className="h-1.5 overflow-hidden rounded-full bg-tone-gray-bg" role="progressbar" aria-label={label} aria-valuenow={pct === null ? undefined : Math.round(pct * 100)}>
        {pct === null ? <div className="h-full w-full rounded-full bg-[repeating-linear-gradient(90deg,var(--fill-green)_0_6px,transparent_6px_10px)] opacity-40" /> : <div className={cx("anim-grow h-full rounded-full", tone)} style={{ width: `${Math.min(100, Math.max(2, pct * 100))}%` }} />}
      </div>
    </div>
  );
}

/** A button that respects the admin's role: disabled with an explanation when not allowed. */
export function PermButton({ perm, children, ...rest }: { perm: AdminPerm } & React.ComponentProps<typeof Button>) {
  const { can } = useAdmin();
  const ok = can(perm);
  return (
    <Button {...rest} disabled={!ok || rest.disabled} title={!ok ? NO_PERM[perm] : rest.title}>
      {children}
    </Button>
  );
}

/** Confirm dialog that requires a reason, which goes into the audit log. */
export function ReasonModal({ open, title, body, confirm, danger, reasonLabel = "Reason", reasonHint = "Kept in the audit log", optional, onConfirm, onClose, children }: { open: boolean; title: string; body: ReactNode; confirm: string; danger?: boolean; reasonLabel?: string; reasonHint?: string; optional?: boolean; onConfirm: (reason: string) => void; onClose: () => void; children?: ReactNode }) {
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setReason("");
      setTried(false);
    }
  }, [open]);
  const go = () => {
    setTried(true);
    if (!optional && !reason.trim()) return;
    onConfirm(reason.trim());
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={go}>{confirm}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="text-sm leading-relaxed text-muted">{body}</div>
        {children}
        <Field label={reasonLabel} hint={reasonHint} optional={optional}>
          {(id) => (
            <>
              <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-[64px]" aria-invalid={tried && !optional && !reason.trim()} />
              <FieldError>{tried && !optional && !reason.trim() && "Add a reason"}</FieldError>
            </>
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** The demo workspace shows its real numbers from the workspace data. */
export function useUsage(t: Tenant): Tenant["usage"] {
  const { state } = useStore();
  if (!t.demo) return t.usage;
  return {
    ...t.usage,
    users: state.users.filter((u) => u.active).length,
    projects: state.projects.length,
    clients: state.clients.length,
    releases: state.releases.length,
    backlogItems: state.items.filter((i) => i.type !== "Epic").length,
    portals: state.clients.filter((c) => c.portal.enabled).length,
  };
}

export function KeyVal({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2 text-[13px]">
      <span className="w-36 shrink-0 text-muted">{k}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

export function Panel({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-lg border border-line", className)}>
      {title && (
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <h2 className="flex-1 text-sm font-semibold">{title}</h2>
          {right}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}
