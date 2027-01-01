"use client";

import { AreaGate } from "@/components/area-gate";
import Link from "next/link";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3, CalendarClock, ChevronRight, ClipboardCheck, FileBarChart, FileText, Gauge, ListChecks, Rocket, Settings2, Target, TriangleAlert, Users } from "lucide-react";
import { Page } from "@/components/shell";
import { EmptyState, PageHeader, Tabs, cx } from "@/components/ui";
import { useReporting } from "@/lib/use-reporting";
import type { ReportTemplate } from "@/lib/report-types";
import { AUD_LABEL } from "@/components/reports/common";
import { ReportSettingsPanel, SECTION_LABEL, SETTINGS_SECTIONS, type SettingsSection } from "@/components/reports/settings-panel";

const ICON: Record<string, typeof FileText> = {
  "sys-exceptions": TriangleAlert,
  "sys-gates": ClipboardCheck,
  "sys-client": Users,
  "sys-readiness": Rocket,
  "sys-kpi": Target,
  "sys-promise": CalendarClock,
  "sys-status": Gauge,
};
const iconOf = (t: ReportTemplate) => ICON[t.replaces ?? t.basedOn ?? t.id] ?? FileBarChart;

export default function ReportsPage() {
  return (
    <AreaGate area="reports" title="Reports">
      <Suspense fallback={null}>
        <Reports />
      </Suspense>
    </AreaGate>
  );
}

function Reports() {
  const sp = useSearchParams();
  const router = useRouter();
  const rep = useReporting();
  const admin = rep.can("configure");
  const canSettings = admin;
  const tab = canSettings && sp.get("tab") === "settings" ? "settings" : "reports";
  const sections: SettingsSection[] = [...SETTINGS_SECTIONS];
  const raw = sp.get("section") as SettingsSection | null;
  const section: SettingsSection = raw && sections.includes(raw) ? raw : sections[0]!;

  return (
    <Page crumbs={[{ label: "Reports" }]} width="wide">
      <PageHeader title="Reports" lead={tab === "reports" ? "Pick a report to get it for any project or portfolio. Download it, send it or schedule it from there." : "Choose which reports each role can get, and how reports work in this workspace."} />
      {canSettings && (
        <Tabs
          label="Reports sections"
          value={tab}
          onChange={(t) => router.replace(t === "reports" ? "/reports" : "/reports?tab=settings", { scroll: false })}
          tabs={[
            { id: "reports", label: "Reports", icon: <BarChart3 size={15} /> },
            { id: "settings", label: "Settings", icon: <Settings2 size={15} /> },
          ]}
          className="-mb-3"
        />
      )}

      {tab === "reports" ? (
        rep.mine.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rep.mine.map((t) => {
              const Icon = iconOf(t);
              return (
                <Link key={t.id} href={`/reports/view?t=${t.id}`} className="press group flex flex-col gap-3 rounded-lg border border-line p-4 hover:bg-hover">
                  <span className="flex size-9 items-center justify-center rounded-md bg-hover text-muted group-hover:bg-active">
                    <Icon size={18} />
                  </span>
                  <span className="flex flex-col gap-1">
                    <span className="font-semibold">{t.name}</span>
                    <span className="text-[13px] text-muted">{t.description}</span>
                  </span>
                  <span className="mt-auto flex items-center justify-between text-xs text-faint">
                    {AUD_LABEL[t.audiences[0] ?? "PMO"]}
                    <span className="inline-flex items-center gap-0.5 text-[13px] font-medium text-text opacity-0 transition-opacity group-hover:opacity-100">
                      Get report <ChevronRight size={14} />
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={<FileText size={22} />} title="No reports for your role yet" body="Ask a workspace admin to give your role access." />
        )
      ) : (
        <div className="grid gap-6 lg:grid-cols-[190px_minmax(0,1fr)]">
          <nav aria-label="Report settings" className="no-scrollbar flex gap-1 overflow-x-auto lg:flex-col">
            {sections.map((s) => (
              <Link key={s} href={`/reports?tab=settings&section=${s}`} scroll={false} aria-current={s === section ? "page" : undefined} className={cx("shrink-0 rounded-md px-2.5 py-1.5 text-sm", s === section ? "bg-active font-medium" : "text-muted hover:bg-hover hover:text-text")}>
                {SECTION_LABEL[s]}
              </Link>
            ))}
          </nav>
          <div key={section} className="anim-enter min-w-0">
            <ReportSettingsPanel section={section} admin={admin} />
          </div>
        </div>
      )}
    </Page>
  );
}
