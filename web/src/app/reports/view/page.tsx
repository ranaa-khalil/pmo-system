"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, ChevronDown, Download, FileSpreadsheet, FileText, History, Lock, Send, SlidersHorizontal, X } from "lucide-react";
import { Page } from "@/components/shell";
import { Button, Callout, Drawer, EmptyState, Field, Input, Menu, MenuItem, Modal, Select, Textarea } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { Audience, PeriodKey, Recipient, ScopeRef } from "@/lib/report-types";
import { draftNarrative, fmt, visibleEx, type ReportData } from "@/lib/reporting";
import { ReportDocument, visibleSections } from "@/components/reports/report-document";
import { exportCsv } from "@/components/reports/export";
import { ScopeSelect, decScope, defaultScope, encScope, PeriodSelect, RecipientPicker, ScheduleDialog, scopeLabel, useLiveReport } from "@/components/reports/common";
import { ScheduleRow } from "@/components/reports/schedule-row";
import { formatDateTime, todayISO } from "@/lib/dates";

export default function ReportViewPage() {
  return (
    <Suspense fallback={null}>
      <Viewer />
    </Suspense>
  );
}

function Viewer() {
  const sp = useSearchParams();
  const router = useRouter();
  const { state, actions, toast } = useStore();
  const rep = useReporting();
  const correctId = sp.get("correct");
  const original = correctId ? state.sentReports.find((r) => r.id === correctId) : null;
  const tid = sp.get("t") ?? original?.templateId;
  // A standard report customised for this workspace keeps its old links working.
  const t = rep.templates.find((x) => x.id === tid) ?? rep.templates.find((x) => x.replaces === tid);
  const scope: ScopeRef = decScope(sp.get("scope")) ?? original?.scope ?? (t ? defaultScope(state, t, rep.role) : { kind: "portfolio", id: "pf-all" });
  const [periodKey, setPeriodKey] = useState<PeriodKey>((sp.get("period") as PeriodKey) ?? original?.period.key ?? t?.defaultPeriod ?? "thisWeek");
  const [custom, setCustom] = useState({ from: original?.period.from ?? todayISO().slice(0, 8) + "01", to: original?.period.to ?? todayISO() });
  const audience: Audience = original?.audience ?? t?.audiences[0] ?? "PMO";
  const [f, setF] = useState({ project: "", dept: "", owner: "", health: "" });
  const [showFilters, setShowFilters] = useState(false);
  const [narr, setNarr] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [sendOpen, setSendOpen] = useState(!!original);
  const [schedOpen, setSchedOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const customRange = useMemo(() => (periodKey === "custom" ? custom : undefined), [periodKey, custom]);
  const live = useLiveReport(t, scope, periodKey, customRange, audience);

  const opened = useRef("");
  useEffect(() => {
    if (!t || !rep.canGet(t)) return;
    const k = `${t.id}|${encScope(scope)}`;
    if (opened.current === k) return;
    opened.current = k;
    actions.markOpened(t.id, scope);
  }, [t, scope, actions, rep]);

  const setScope = (s: ScopeRef) => {
    const q = new URLSearchParams(sp.toString());
    q.set("scope", encScope(s));
    q.delete("correct");
    router.replace(`/reports/view?${q.toString()}`);
    setNarr(null);
    setF({ project: "", dept: "", owner: "", health: "" });
  };

  // Filters narrow the same data the view, PDF and Excel all use.
  const data = useMemo(() => {
    if (!live) return null;
    const d = live.d;
    let pids = d.projectIds;
    if (f.project) pids = pids.filter((p) => p === f.project);
    if (f.dept) pids = pids.filter((p) => d.ctx.projects.find((x) => x.id === p)?.department === f.dept);
    if (f.health) pids = pids.filter((p) => d.health[p] === f.health);
    const keep = (e: { projectId: string; ownerId?: string | null }) => pids.includes(e.projectId) && (!f.owner || e.ownerId === f.owner);
    return { ...d, projectIds: pids, exceptions: d.exceptions.filter(keep), resolved: d.resolved.filter((e) => pids.includes(e.projectId)) } as ReportData;
  }, [live, f]);

  if (!t || !rep.canGet(t)) {
    return (
      <Page crumbs={[{ label: "Reports", href: "/reports" }, { label: t?.name ?? "Not available" }]}>
        <EmptyState icon={<Lock size={22} />} title={t ? `${t.name} isn't available to you` : "This report isn't available"} body={t ? "Ask a workspace admin to give your role access." : "It may have been removed or switched off."} action={<Link href="/reports"><Button variant="secondary">Back to reports</Button></Link>} />
      </Page>
    );
  }
  if (!live || !data) return null;
  const hidden = live.hidden;
  const sections = visibleSections(t.sections, hidden, rep.released, scope.kind);
  const auto = draftNarrative(t, data, hidden);
  const narrative = narr ?? auto;
  const label = scopeLabel(state, scope);
  const projects = live.d.projectIds.map((id) => state.projects.find((p) => p.id === id)!).filter(Boolean);
  const depts = [...new Set(projects.map((p) => p.department).filter(Boolean))] as string[];
  const owners = [...new Set(live.d.exceptions.map((e) => e.ownerId).filter(Boolean))] as string[];
  const nFilters = Object.values(f).filter(Boolean).length;
  const canFilter = scope.kind !== "release" && live.d.projectIds.length > 1;
  const drill = audience !== "Client";
  const ids = [t.id, t.replaces].filter(Boolean);
  const sent = state.sentReports.filter((r) => ids.includes(r.templateId)).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const schedules = state.reportSchedules.filter((s) => ids.includes(s.templateId) && (s.ownerId === state.currentUserId || rep.can("configure")));

  const draftAi = () => {
    setDrafting(true);
    setTimeout(() => {
      actions.useAi(1);
      const extra = data.exceptions.filter(visibleEx(hidden)).filter((e) => e.severity === "high").slice(0, 2);
      setNarr(`${auto}${extra.length ? ` Needs attention first: ${extra.map((e) => e.title.charAt(0).toLowerCase() + e.title.slice(1)).join("; ")}.` : ""}`);
      setDrafting(false);
      toast("Drafted from the report data · edit before sending");
    }, 700);
  };

  return (
    <Page crumbs={[{ label: "Reports", href: "/reports" }, { label: t.name }]} width="wide">
      <div data-print-hide className="flex flex-col gap-3">
        <div>
          <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em]">{t.name}</h1>
          <p className="mt-0.5 text-[13px] text-muted">
            {t.description}
            {audience === "Client" ? " Written for clients: internal risks, blockers and people are left out." : ""}
          </p>
        </div>

        {original && (
          <Callout tone="blue" icon={<Lock size={15} />}>
            Sending a correction of the copy sent {fmt(original.sentAt.slice(0, 10))}. The original stays as it was; this one goes out as version {original.version + 1}, linked to it.
          </Callout>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <ScopeSelect t={t} value={scope} onChange={setScope} className="w-64" />
          <PeriodSelect value={periodKey} onChange={(v) => (setPeriodKey(v), setNarr(null))} />
          {periodKey === "custom" && (
            <>
              <Input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} className="w-36" />
              <Input type="date" aria-label="To" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} className="w-36" />
            </>
          )}
          {canFilter && (
            <Button variant="ghost" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters || nFilters > 0}>
              <SlidersHorizontal size={14} /> Filter{nFilters ? ` (${nFilters})` : ""}
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={() => setHistoryOpen(true)}>
            <History size={14} /> History {sent.length ? <span className="text-muted">{sent.length}</span> : null}
          </Button>
          {rep.can("export") && (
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
                  <MenuItem icon={<FileSpreadsheet size={14} />} onClick={() => (close(), exportCsv(`${t.name} - ${label} - ${data.period.to}`, data, hidden), toast("Downloaded for Excel"))}>
                    Excel
                  </MenuItem>
                </>
              )}
            </Menu>
          )}
          <Button variant="secondary" onClick={() => setSchedOpen(true)}>
            <CalendarClock size={14} /> Schedule
          </Button>
          {rep.can("send") && (
            <Button variant="primary" onClick={() => setSendOpen(true)}>
              <Send size={14} /> Send
            </Button>
          )}
        </div>

        {canFilter && (showFilters || nFilters > 0) && (
          <div className="anim-enter flex flex-wrap items-center gap-2 text-[13px]">
            <Select aria-label="Project" value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })} className="w-40">
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {depts.length > 1 && (
              <Select aria-label="Team" value={f.dept} onChange={(e) => setF({ ...f, dept: e.target.value })} className="w-36">
                <option value="">All teams</option>
                {depts.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </Select>
            )}
            {!hidden.has("people") && owners.length > 0 && (
              <Select aria-label="Owner" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} className="w-36">
                <option value="">Any owner</option>
                {owners.map((o) => (
                  <option key={o} value={o}>
                    {state.users.find((u) => u.id === o)?.name}
                  </option>
                ))}
              </Select>
            )}
            <Select aria-label="Health" value={f.health} onChange={(e) => setF({ ...f, health: e.target.value })} className="w-32">
              <option value="">Any health</option>
              <option value="Red">Breached</option>
              <option value="Amber">At risk</option>
              <option value="Green">On track</option>
            </Select>
            {nFilters > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setF({ project: "", dept: "", owner: "", health: "" })}>
                <X size={13} /> Clear
              </Button>
            )}
          </div>
        )}
      </div>

      {data.projectIds.length === 0 ? (
        <EmptyState title={nFilters ? "No project matches these filters" : "No projects here yet"} body={nFilters ? "Clear a filter to see more." : "Pick another project or portfolio."} />
      ) : (
        <div className="rounded-xl border border-line p-5 sm:p-7 print:border-0 print:p-0">
          <ReportDocument title={t.name} d={data} sections={sections} audience={audience} hidden={hidden} branding={state.reportSettings.branding} narrative={narrative} onNarrative={setNarr} onDraft={rep.aiOn ? draftAi : undefined} drafting={drafting} drill={drill} scopeLabel={label} />
        </div>
      )}

      <SendDialog
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        title={t.name}
        audience={audience}
        defaultRecipients={original?.recipients}
        correction={!!original}
        onSend={(recipients, message) => {
          const id = actions.sendNow({ templateId: t.id, scope, periodKey, custom: customRange, audience, recipients, message, narrative, correctionOf: original?.id ?? null }, rep.system);
          setSendOpen(false);
          router.push(`/reports/sent/${id}`);
        }}
      />
      {schedOpen && <ScheduleDialog open onClose={() => setSchedOpen(false)} t={t} scope={scope} audience={audience} personal={rep.can("schedule") ? undefined : true} />}
      <Drawer open={historyOpen} onClose={() => setHistoryOpen(false)} width={520} title={<h2 className="text-base font-semibold">{t.name} · history</h2>}>
        <div className="flex flex-col gap-5 px-5 py-5">
          {schedules.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-[13px] font-semibold text-muted">Scheduled</h3>
              <ul className="divide-y divide-line rounded-lg border border-line">{schedules.map((s) => <ScheduleRow key={s.id} s={s} showOwner={rep.can("configure")} />)}</ul>
            </section>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold text-muted">Sent</h3>
            {sent.length ? (
              <ul className="divide-y divide-line rounded-lg border border-line text-[13px]">
                {sent.map((r) => (
                  <li key={r.id}>
                    <Link href={`/reports/sent/${r.id}`} className="flex items-start gap-2 px-3 py-2.5 hover:bg-hover">
                      <Lock size={12} className="mt-1 shrink-0 text-faint" />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{r.scopeLabel}</span>
                        <span className="text-muted"> · {r.period.label.split(" · ").pop()}</span>
                        <span className="block text-xs text-muted">
                          {formatDateTime(r.sentAt)} by {r.sentBy === "schedule" ? "schedule" : state.users.find((u) => u.id === r.sentBy)?.name} · {r.recipients.length} recipient{r.recipients.length === 1 ? "" : "s"}
                          {r.version > 1 ? " · correction" : ""}
                          {r.correctedBy ? " · corrected later" : ""}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">Nothing sent yet. Sent copies are kept here exactly as they went out.</p>
            )}
          </section>
        </div>
      </Drawer>
    </Page>
  );
}

function SendDialog({ open, onClose, title, audience, onSend, defaultRecipients, correction }: { open: boolean; onClose: () => void; title: string; audience: Audience; onSend: (r: Recipient[], m: string) => void; defaultRecipients?: Recipient[]; correction: boolean }) {
  const [rcpt, setRcpt] = useState<Recipient[]>(defaultRecipients ?? []);
  const [msg, setMsg] = useState(correction ? "Correction to the report we sent earlier: " : "");
  const [err, setErr] = useState("");
  const go = () => {
    if (!rcpt.length) return setErr("Add at least one recipient.");
    onSend(rcpt, msg);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={correction ? `Send a correction of ${title}` : `Send ${title}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={go}>
            <Send size={13} /> {correction ? "Send correction" : "Send"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">To</span>
        <RecipientPicker value={rcpt} onChange={(v) => (setRcpt(v), setErr(""))} audience={audience} />
        {err && <p className="text-xs text-tone-red">{err}</p>}
      </div>
      <Field label="Message" optional>
        {(id) => <Textarea id={id} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Shown above the report in the email" />}
      </Field>
      <p className="flex items-start gap-2 rounded-md bg-callout px-3 py-2 text-[13px]">
        <Lock size={13} className="mt-0.5 shrink-0" />
        <span>
          They get the report as you see it, with a PDF. A copy is kept in History and can&apos;t be changed; mistakes are fixed by sending a correction.
          {audience === "Client" ? " Internal details are left out for clients." : ""}
        </span>
      </p>
    </Modal>
  );
}
