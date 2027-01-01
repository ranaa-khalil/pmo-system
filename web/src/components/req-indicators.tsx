"use client";

import { CheckCircle2, ClipboardCheck, ListChecks } from "lucide-react";
import type { BacklogItem } from "@/lib/types";
import { isReady, isValidated, readinessAuto, validationLabel } from "@/lib/selectors";
import { cx } from "./ui";

type State = "ok" | "part" | "no";
const tone: Record<State, string> = { ok: "text-tone-green", part: "text-tone-orange", no: "text-faint opacity-60" };

function vState(v?: { po?: unknown; client?: unknown }): State {
  return isValidated(v) ? "ok" : v?.po || v?.client ? "part" : "no";
}

/** Three compact signals: requirement ready · requirement validated · acceptance criteria validated. */
export function ReqIndicators({ item, showLabels = false, className }: { item: BacklogItem; showLabels?: boolean; className?: string }) {
  const ready = isReady(item);
  const auto = readinessAuto(item);
  const rows: { key: string; icon: React.ReactNode; state: State; title: string; label: string }[] = [
    {
      key: "ready",
      icon: <CheckCircle2 size={14} />,
      state: ready ? "ok" : "no",
      label: ready ? "Ready" : "Not ready",
      title: `Requirement readiness: ${ready ? "Ready" : "Not ready"}${item.readyOverride !== undefined ? " (set by hand)" : auto.missing.length ? ` — missing ${auto.missing.join(", ")}` : ""}`,
    },
    { key: "req", icon: <ClipboardCheck size={14} />, state: vState(item.reqValidation), label: validationLabel(item.reqValidation), title: `Requirement validation: ${validationLabel(item.reqValidation)}` },
    { key: "ac", icon: <ListChecks size={14} />, state: vState(item.acValidation), label: validationLabel(item.acValidation), title: `Acceptance criteria validation: ${validationLabel(item.acValidation)}` },
  ];
  return (
    <span className={cx("inline-flex items-center gap-1.5", className)} aria-label={rows.map((r) => r.title).join(". ")}>
      {rows.map((r) => (
        <span key={r.key} title={r.title} className={cx("inline-flex items-center gap-1", tone[r.state])}>
          {r.icon}
          {showLabels && <span className="text-xs">{r.label}</span>}
        </span>
      ))}
    </span>
  );
}

export const REQ_LEGEND = [
  { icon: <CheckCircle2 size={13} />, label: "Ready" },
  { icon: <ClipboardCheck size={13} />, label: "Requirement validated" },
  { icon: <ListChecks size={13} />, label: "Criteria validated" },
];
