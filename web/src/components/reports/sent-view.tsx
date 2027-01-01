"use client";

import { useMemo } from "react";
import { useStore } from "@/lib/store";
import type { SentReport } from "@/lib/report-types";
import { buildData, frozenCtx, hiddenFor, periodFromSent } from "@/lib/reporting";
import { ReportDocument, visibleSections } from "./report-document";

/** Data for a sent report, rebuilt only from its frozen copy. */
export function useSentData(r: SentReport | undefined) {
  return useMemo(() => {
    if (!r?.frozen) return null;
    const ctx = frozenCtx(r.frozen);
    const period = periodFromSent(r.period, ctx.thresholds, r.frozen.asOf);
    return buildData(ctx, r.scope, period, ctx.projects.map((p) => p.id));
  }, [r]);
}

export function SentReportView({ r, drill }: { r: SentReport; drill: boolean }) {
  const { state } = useStore();
  const d = useSentData(r);
  if (!r.frozen || !d) {
    return (
      <article className="report-doc" data-size={state.reportSettings.branding.pageSize} data-orientation={state.reportSettings.branding.orientation}>
        <h2 className="text-lg font-semibold">{r.narrative}</h2>
        <p className="mt-1 text-[13px] text-muted">Text update from the earlier reports desk · {r.scopeLabel}</p>
        <div className="mt-4 whitespace-pre-wrap rounded-lg bg-callout px-5 py-4 text-sm leading-relaxed">{r.body}</div>
      </article>
    );
  }
  // Audience rules as they were configured are applied again here; for clients they are always enforced.
  const hidden = hiddenFor(state.reportSettings, r.audience);
  const sections = visibleSections(r.sections, hidden, undefined, r.scope.kind);
  return <ReportDocument title={r.templateName} d={d} sections={sections} audience={r.audience} hidden={hidden} branding={state.reportSettings.branding} narrative={r.narrative} drill={drill && r.audience !== "Client"} sent={{ at: r.sentAt, by: r.sentBy, version: r.version }} scopeLabel={r.scopeLabel} />;
}
