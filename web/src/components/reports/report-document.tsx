"use client";

import type { ReactNode } from "react";
import { Lock, Sparkles } from "lucide-react";
import { cx, Textarea } from "@/components/ui";
import type { Audience, DataCategory, ReportSettings, TemplateSection } from "@/lib/report-types";
import { widgetMeta } from "@/lib/report-catalog";
import { fmt, tr, type ReportData } from "@/lib/reporting";
import { WIDGET_VIEW } from "./widgets";

/** Which sections an audience gets: a widget is dropped when it shows data the audience can't see. */
export function visibleSections(sections: TemplateSection[], hidden: Set<DataCategory>, released?: Set<string>, scopeKind?: string) {
  return sections.filter((s) => {
    if (!s.visible) return false;
    const m = widgetMeta(s.widget);
    if (!m) return false;
    if (released && !released.has(s.widget)) return false;
    if (scopeKind && !m.scopes.includes(scopeKind as never)) return false;
    return !m.categories.some((c) => hidden.has(c));
  });
}

export function ReportDocument({
  title,
  d,
  sections,
  audience,
  hidden,
  branding,
  narrative,
  onNarrative,
  onDraft,
  drafting,
  drill,
  sent,
  scopeLabel,
  watermark,
}: {
  title: string;
  d: ReportData;
  sections: TemplateSection[];
  audience: Audience;
  hidden: Set<DataCategory>;
  branding: ReportSettings["branding"];
  narrative: string;
  onNarrative?: (v: string) => void;
  onDraft?: () => void;
  drafting?: boolean;
  drill: boolean;
  sent?: { at: string; by: string; version: number } | null;
  scopeLabel: string;
  watermark?: ReactNode;
}) {
  const lang = branding.language;
  const prepared = sent ? fmt(sent.at.slice(0, 10)) : fmt(d.period.asOf);
  const logo = branding.logo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={branding.logo} alt="" className="h-7 w-auto" />
  ) : (
    <span className="flex size-7 items-center justify-center rounded text-xs font-bold text-white" style={{ background: branding.color }}>
      O
    </span>
  );
  return (
    <article dir={lang === "ar" ? "rtl" : "ltr"} lang={lang} className="report-doc" data-orientation={branding.orientation} data-size={branding.pageSize}>
      {branding.cover && (
        <section className="report-cover hidden print:flex">
          <div className="flex items-center gap-3">{logo}</div>
          <div className="mt-auto">
            <div className="h-1 w-16" style={{ background: branding.color }} />
            <p className="mt-6 text-sm text-muted">{branding.coverTitle}</p>
            <h1 className="mt-2 text-4xl font-bold">{tr(lang, title)}</h1>
            <p className="mt-3 text-lg">{scopeLabel}</p>
            <p className="mt-1 text-muted">{d.period.label}</p>
          </div>
          <p className="mt-10 text-sm text-muted">
            {tr(lang, "Prepared")} {prepared} · {audience}
            {sent && sent.version > 1 ? ` · version ${sent.version}` : ""}
          </p>
        </section>
      )}
      <header className="report-header flex flex-wrap items-center gap-3 border-b-2 pb-3" style={{ borderColor: branding.color }}>
        {logo}
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold leading-tight">
            {tr(lang, title)} <span className="font-normal text-muted">· {scopeLabel}</span>
          </h2>
          <p className="text-[13px] text-muted">
            {tr(lang, "Period")}: {d.period.label} · {tr(lang, "Compared with")} {d.period.prev.label}
          </p>
        </div>
        {sent ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <Lock size={12} /> Sent {fmt(sent.at.slice(0, 10))}
            {sent.version > 1 ? ` · v${sent.version}` : ""}
          </span>
        ) : (
          <span className="text-xs text-muted">
            {tr(lang, "Prepared")} {prepared}
          </span>
        )}
      </header>
      {watermark}
      <div className="mt-5 flex flex-col gap-7">
        {sections.map((s) => {
          const m = widgetMeta(s.widget)!;
          if (s.widget === "narrative") {
            return (
              <section key={s.id} className="report-section">
                <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-muted">
                  {tr(lang, "Headline")}
                  {onDraft && (
                    <button type="button" onClick={onDraft} disabled={drafting} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium normal-case tracking-normal text-tone-purple hover:bg-hover print:hidden">
                      <Sparkles size={12} /> {drafting ? "Drafting…" : "Draft with AI"}
                    </button>
                  )}
                </h3>
                {onNarrative ? (
                  <>
                    <Textarea aria-label="Headline" value={narrative} onChange={(e) => onNarrative(e.target.value)} className="min-h-[72px] text-[15px] print:hidden" />
                    <p className="hidden whitespace-pre-wrap text-[15px] leading-relaxed print:block">{narrative}</p>
                  </>
                ) : (
                  <p className="whitespace-pre-wrap rounded-lg bg-callout px-4 py-3 text-[15px] leading-relaxed">{narrative || <span className="text-muted">No headline.</span>}</p>
                )}
              </section>
            );
          }
          const View = WIDGET_VIEW[s.widget];
          if (!View) return null;
          return (
            <section key={s.id} className={cx("report-section", m.kind === "Table" ? "" : "break-inside-avoid")}>
              <h3 className="mb-3 text-[15px] font-semibold">{tr(lang, m.name)}</h3>
              <View d={d} hidden={hidden} lang={lang} drill={drill} />
            </section>
          );
        })}
      </div>
      <footer className="mt-8 border-t border-line pt-2 text-[11px] text-faint">
        {tr(lang, title)} · {scopeLabel} · {d.period.label}
      </footer>
    </article>
  );
}
