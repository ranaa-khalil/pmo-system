"use client";

import { useRouteId } from "@/lib/route-id";

import Link from "next/link";
import { ArrowRight, CalendarClock, ChevronDown, Download, FileSpreadsheet, FileText, Lock, PencilLine } from "lucide-react";
import { Page } from "@/components/shell";
import { Button, Callout, EmptyState, Menu, MenuItem } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import { AudienceTag } from "@/components/reports/common";
import { SentReportView, useSentData } from "@/components/reports/sent-view";
import { exportCsv } from "@/components/reports/export";
import { hiddenFor } from "@/lib/reporting";
import { formatDate, formatDateTime } from "@/lib/dates";

export default function SentReportPage() {
  const { id } = useRouteId();
  const { state, toast } = useStore();
  const rep = useReporting();
  const r = state.sentReports.find((x) => x.id === id);
  const d = useSentData(r);
  if (!r) {
    return (
      <Page crumbs={[{ label: "Reports", href: "/reports" }, { label: "Not found" }]}>
        <EmptyState title="This sent report doesn't exist" action={<Link href="/reports"><Button variant="secondary">Back to reports</Button></Link>} />
      </Page>
    );
  }
  const orig = r.correctionOf ? state.sentReports.find((x) => x.id === r.correctionOf) : null;
  const fix = r.correctedBy ? state.sentReports.find((x) => x.id === r.correctedBy) : null;
  const who = r.sentBy === "schedule" ? "a schedule" : state.users.find((u) => u.id === r.sentBy)?.name;
  const names = r.recipients.map((x) => (x.kind === "user" ? state.users.find((u) => u.id === x.id)?.name ?? x.id : x.id));
  return (
    <Page crumbs={[{ label: "Reports", href: "/reports" }, ...(r.frozen ? [{ label: r.templateName, href: `/reports/view?t=${r.templateId}&scope=${r.scope.kind}:${r.scope.id}` }] : []), { label: `Sent ${formatDate(r.sentAt.slice(0, 10))}` }]} width="wide">
      <div data-print-hide className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em]">
              {r.frozen ? r.templateName : r.narrative}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              <Lock size={12} /> Sent {formatDateTime(r.sentAt)} by {who} {r.sentBy === "schedule" && <CalendarClock size={12} />} · <AudienceTag a={r.audience} /> · {r.scopeLabel}
            </p>
            <p className="mt-1 text-[13px] text-muted">To: {names.join(", ")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {r.frozen && d && rep.can("export") && (
              <Menu
                align="right"
                trigger={({ toggle }) => (
                  <Button variant="secondary" onClick={toggle}>
                    <Download size={14} /> Download <ChevronDown size={13} />
                  </Button>
                )}
              >
                {(close) => (
                  <>
                    <MenuItem icon={<FileText size={14} />} onClick={() => (close(), setTimeout(() => window.print(), 50))}>
                      PDF
                    </MenuItem>
                    <MenuItem icon={<FileSpreadsheet size={14} />} onClick={() => (close(), exportCsv(`${r.templateName} - ${r.scopeLabel} - ${r.period.to} (sent)`, d, hiddenFor(state.reportSettings, r.audience)), toast("Exported for Excel"))}>
                      Excel
                    </MenuItem>
                  </>
                )}
              </Menu>
            )}
            {r.frozen && !r.correctedBy && rep.can("send") && (
              <Link href={`/reports/view?correct=${r.id}`}>
                <Button variant="secondary">
                  <PencilLine size={14} /> Send a correction
                </Button>
              </Link>
            )}
          </div>
        </div>
        {fix && (
          <Callout tone="orange" icon={<PencilLine size={15} />} action={<Link href={`/reports/sent/${fix.id}`}><Button size="sm" variant="secondary">Open #{fix.number} <ArrowRight size={13} /></Button></Link>}>
            This report was corrected. Version {fix.version} was sent {formatDateTime(fix.sentAt)}.
          </Callout>
        )}
        {orig && (
          <Callout tone="blue" icon={<PencilLine size={15} />} action={<Link href={`/reports/sent/${orig.id}`}><Button size="sm" variant="secondary">Open original #{orig.number}</Button></Link>}>
            Correction of report #{orig.number} (version {orig.version}).
          </Callout>
        )}
        {r.message && <p className="rounded-md bg-callout px-4 py-2.5 text-sm">{r.message}</p>}
      </div>
      <div className="rounded-xl border border-line p-5 sm:p-7 print:border-0 print:p-0">
        <SentReportView r={r} drill />
      </div>
    </Page>
  );
}
