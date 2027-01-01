"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { Button, Drawer, Field, FieldError, IconButton, Input, Select, Tag, Textarea, cx } from "@/components/ui";
import { useStore, uid } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { Audience, ReportTemplate, ScopeKind, ScopeRef } from "@/lib/report-types";
import { AUDIENCES } from "@/lib/report-types";
import { WIDGETS, widgetMeta } from "@/lib/report-catalog";
import { draftNarrative, PERIOD_LABEL } from "@/lib/reporting";
import { todayISO } from "@/lib/dates";
import { defaultScope, PERIOD_KEYS, ScopeSelect, useLiveReport } from "./common";
import { ReportDocument, visibleSections } from "./report-document";

/** Build or adjust a report template, with a live preview on real data. */
export function TemplateEditor({ initial, onClose, onSave, platform }: { initial: ReportTemplate; onClose: () => void; onSave?: (t: ReportTemplate) => void; platform?: boolean }) {
  const { state, actions } = useStore();
  const rep = useReporting();
  const [t, setT] = useState<ReportTemplate>(initial);
  const [err, setErr] = useState("");
  const adjusting = !!t.replaces; // a system template adjusted for this workspace: show, hide and reorder only
  const set = (x: Partial<ReportTemplate>) => (setT((o) => ({ ...o, ...x })), setErr(""));
  const [scope, setScope] = useState<ScopeRef>(() => defaultScope(state, initial, rep.role));
  const [as, setAs] = useState<Audience>(initial.audiences[0] ?? "PMO");
  const pv = { ...t, scopes: t.scopes.length ? t.scopes : (["portfolio"] as ScopeKind[]) };
  const scopeOk = pv.scopes.includes(scope.kind);
  const effScope = scopeOk ? scope : defaultScope(state, pv, rep.role);
  const live = useLiveReport(pv, effScope, t.defaultPeriod, undefined, as);
  const move = (i: number, dir: -1 | 1) => {
    const s = [...t.sections];
    const j = i + dir;
    if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j]!, s[i]!];
    set({ sections: s });
  };
  const addable = WIDGETS.filter((w) => (platform || rep.released.has(w.id)) && !t.sections.some((s) => s.widget === w.id) && w.scopes.some((x) => t.scopes.includes(x)));
  const save = (status: ReportTemplate["status"]) => {
    if (!t.name.trim()) return setErr("Give the template a name.");
    if (!t.audiences.length) return setErr("Choose at least one audience.");
    if (!t.scopes.length) return setErr("Choose at least one scope.");
    if (!t.sections.some((s) => s.visible)) return setErr("Show at least one section.");
    if (onSave) onSave({ ...t, name: t.name.trim(), status: "published" });
    else actions.saveTemplate({ ...t, name: t.name.trim(), status });
    onClose();
  };
  const toggleIn = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <Drawer
      open
      onClose={onClose}
      width={1180}
      title={
        <div>
          <h2 className="text-base font-semibold">{platform ? `System template · ${initial.name}` : adjusting ? `Adjust ${initial.name}` : initial.updatedAt ? `Edit ${initial.name || "template"}` : "New template"}</h2>
          <p className="text-xs text-muted">{platform ? "System template: every tenant inherits it unless they adjust it. Preview uses the demo workspace." : adjusting ? "Show, hide and reorder sections for this workspace. The platform's version stays as the default." : "Changes apply to the next reports. Sent reports never change."}</p>
        </div>
      }
      footer={
        <>
          <FieldError>{err}</FieldError>
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!platform && (
            <Button variant="secondary" onClick={() => save("draft")}>
              Save draft
            </Button>
          )}
          <Button variant="primary" onClick={() => save("published")}>
            {platform ? "Publish to tenants" : "Publish"}
          </Button>
        </>
      }
    >
      <div className="grid min-h-full lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 border-line px-5 py-5 lg:border-r">
          <Field label="Name">{(id) => <Input id={id} value={t.name} onChange={(e) => set({ name: e.target.value })} disabled={adjusting} />}</Field>
          <Field label="Description">{(id) => <Textarea id={id} value={t.description} onChange={(e) => set({ description: e.target.value })} className="min-h-[56px]" />}</Field>
          {!adjusting && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Question it answers">{(id) => <Input id={id} value={t.question} onChange={(e) => set({ question: e.target.value })} />}</Field>
                <Field label="Decision it drives">{(id) => <Input id={id} value={t.decision} onChange={(e) => set({ decision: e.target.value })} />}</Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">Audiences</span>
                <div className="flex flex-wrap gap-1.5">
                  {AUDIENCES.map((a) => (
                    <button key={a} type="button" aria-pressed={t.audiences.includes(a)} onClick={() => set({ audiences: toggleIn(t.audiences, a) })} className={cx("h-7 rounded-full border px-2.5 text-[13px]", t.audiences.includes(a) ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>
                      {a}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted">The first is the main audience. Best practice: one audience per report.</p>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">Runs for</span>
                <div className="flex flex-wrap gap-1.5">
                  {(["portfolio", "project", "release"] as ScopeKind[]).map((k) => (
                    <button key={k} type="button" aria-pressed={t.scopes.includes(k)} onClick={() => set({ scopes: toggleIn(t.scopes, k) })} className={cx("h-7 rounded-full border px-2.5 text-[13px] capitalize", t.scopes.includes(k) ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Default period">
                {(id) => (
                  <Select id={id} value={t.defaultPeriod} onChange={(e) => set({ defaultPeriod: e.target.value as ReportTemplate["defaultPeriod"] })}>
                    {PERIOD_KEYS.filter((k) => k !== "custom").map((k) => (
                      <option key={k} value={k}>
                        {PERIOD_LABEL[k]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Sections</span>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {t.sections.map((s, i) => {
                const m = widgetMeta(s.widget);
                return (
                  <li key={s.id} className={cx("flex items-center gap-1 px-2.5 py-1.5 text-[13px]", !s.visible && "text-faint")}>
                    <span className="min-w-0 flex-1 truncate">
                      {m?.name ?? s.widget} <span className="text-xs text-faint">{m?.kind}</span>
                      {m && !rep.released.has(m.id) && <Tag className="ml-1">Beta</Tag>}
                    </span>
                    <IconButton label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                      <ArrowUp size={13} />
                    </IconButton>
                    <IconButton label="Move down" onClick={() => move(i, 1)} disabled={i === t.sections.length - 1}>
                      <ArrowDown size={13} />
                    </IconButton>
                    <IconButton label={s.visible ? "Hide section" : "Show section"} onClick={() => set({ sections: t.sections.map((x) => (x.id === s.id ? { ...x, visible: !x.visible } : x)) })}>
                      {s.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                    </IconButton>
                    {!adjusting && (
                      <IconButton label="Remove section" onClick={() => set({ sections: t.sections.filter((x) => x.id !== s.id) })}>
                        <Trash2 size={13} />
                      </IconButton>
                    )}
                  </li>
                );
              })}
            </ul>
            {!adjusting && addable.length > 0 && (
              <Select aria-label="Add a section" value="" onChange={(e) => e.target.value && set({ sections: [...t.sections, { id: uid("s"), widget: e.target.value, visible: true }] })}>
                <option value="">+ Add a section from the widget library…</option>
                {(["Text", "Tiles", "Chart", "Table", "List"] as const).map((k) => (
                  <optgroup key={k} label={k}>
                    {addable.filter((w) => w.kind === k).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {w.description}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-3 bg-faint/5 px-5 py-5">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium">Preview with live data</span>
            <span className="flex-1" />
            <ScopeSelect t={pv} value={effScope} onChange={setScope} className="w-56" />
            <Select aria-label="Preview as" value={as} onChange={(e) => setAs(e.target.value as Audience)} className="w-32">
              {AUDIENCES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </div>
          {live ? (
            <div className="rounded-xl border border-line bg-bg p-5">
              <ReportDocument title={t.name || "Untitled report"} d={live.d} sections={visibleSections(t.sections, live.hidden, undefined, effScope.kind)} audience={as} hidden={live.hidden} branding={state.reportSettings.branding} narrative={draftNarrative(t, live.d, live.hidden)} drill={false} scopeLabel="Preview" />
            </div>
          ) : null}
          <p className="text-xs text-muted">Updated {todayISO()} · sections an audience can&apos;t see are left out automatically.</p>
        </div>
      </div>
    </Drawer>
  );
}

export function newTemplate(): ReportTemplate {
  return { id: uid("tt"), name: "", description: "", question: "", decision: "", audiences: ["PMO"], scopes: ["portfolio", "project"], sections: [{ id: "s0", widget: "narrative", visible: true }, { id: "s1", widget: "tiles.summary", visible: true }], defaultPeriod: "thisWeek", system: false, status: "draft", updatedAt: "" };
}
export function adjustTemplate(sys: ReportTemplate): ReportTemplate {
  return { ...sys, id: uid("tt"), system: false, basedOn: sys.id, replaces: sys.id, status: "draft", updatedAt: "" };
}
export function duplicateTemplate(src: ReportTemplate): ReportTemplate {
  return { ...src, id: uid("tt"), name: `${src.name} (copy)`, system: false, basedOn: src.basedOn ?? (src.system ? src.id : undefined), replaces: undefined, status: "draft", updatedAt: "", sections: src.sections.map((s) => ({ ...s, id: uid("s") })) };
}
