"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Plus, Trash2, UserRound, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { byId, fmtKpi, kpiGapLabel, kpiOnTarget, kpiProgress, traceability } from "@/lib/selectors";
import type { Kpi, Project } from "@/lib/types";
import { Button, Field, Hint, IconButton, Input, Modal, Progress, SectionTitle, Select, Tag, Textarea, cx } from "../ui";

export function StrategyTab({ project, openItem }: { project: Project; openItem: (id: string) => void }) {
  const { state, actions } = useStore();
  const t = traceability(state, project.id);
  const [vision, setVision] = useState(project.vision);
  const [newObj, setNewObj] = useState("");
  const [kpiModal, setKpiModal] = useState<{ objectiveId: string | null } | null>(null);
  const [persona, setPersona] = useState(false);
  useEffect(() => {
    setVision(project.vision);
  }, [project.vision]);

  const chain: ChainNode[] = [
    { label: "Vision", n: project.vision ? 1 : 0, linked: project.vision ? 1 : 0, gap: project.vision ? null : "Not written" },
    { label: "Objectives", n: t.objectives.length, linked: t.objectives.length - t.objectivesNoKpi.length, gap: t.objectivesNoKpi.length ? `${t.objectivesNoKpi.length} without a KPI` : null },
    { label: "KPIs", n: t.kpis.length, linked: t.kpis.length - t.kpisNoItems.length, gap: t.kpisNoItems.length ? `${t.kpisNoItems.length} with no work` : null },
    { label: "Milestones", n: t.milestones.length, linked: t.milestones.length, gap: null },
    { label: "Releases", n: t.releases.length, linked: t.releases.length - t.releasesNoMilestone.length, gap: t.releasesNoMilestone.length ? `${t.releasesNoMilestone.length} without a milestone` : null },
    { label: "Items", n: t.items.length, linked: t.items.length - t.itemsNoKpi.length, gap: t.itemsNoKpi.length ? `${t.itemsNoKpi.length} not traced` : null },
  ];

  return (
    <div className="flex flex-col gap-9">
      <section className="flex flex-col gap-3">
        <SectionTitle hint="Why this project exists">Vision</SectionTitle>
        <Textarea
          value={vision}
          onChange={(e) => setVision(e.target.value)}
          onBlur={() => vision !== project.vision && actions.updateProject(project.id, { vision }, true)}
          placeholder="Who is this for, what changes for them, and how will you know? Two or three sentences."
          aria-label="Vision"
          className="quiet-field -mx-2.5 min-h-[72px] resize-none text-[15px] [field-sizing:content]"
        />
      </section>

      <StrategySummary project={project} onGaps={() => document.getElementById("strategy-gaps")?.scrollIntoView({ behavior: "smooth", block: "start" })} />

      <section className="flex flex-col gap-3">
        <SectionTitle hint={<span className="inline-flex items-center gap-1">How work traces back to why it exists <Hint term="chain" /></span>}>The chain</SectionTitle>
        <ChainFlow chain={chain} />
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle hint="Open an objective to see the KPIs and the work moving them" right={<Button size="sm" onClick={() => setKpiModal({ objectiveId: null })}><Plus size={13} /> KPI</Button>}>Objectives and KPIs</SectionTitle>
        <ul className="flex flex-col gap-3">
          {t.objectives.map((o, idx) => (
            <ObjectiveRow key={o.id} objective={o} kpis={t.kpis.filter((k) => k.objectiveId === o.id)} defaultOpen={idx === 0} openItem={openItem} onAddKpi={() => setKpiModal({ objectiveId: o.id })} />
          ))}
          {t.kpis.filter((k) => !k.objectiveId).map((k) => (
            <li key={k.id}><KpiCard k={k} openItem={openItem} /></li>
          ))}
        </ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newObj.trim()) { actions.addObjective({ projectId: project.id, title: newObj.trim() }); setNewObj(""); } }}>
          <Input value={newObj} onChange={(e) => setNewObj(e.target.value)} placeholder="Add an objective, e.g. “Cut onboarding time in half”" aria-label="New objective" />
          <Button type="submit" disabled={!newObj.trim()}>Add</Button>
        </form>
      </section>

      {(t.itemsNoKpi.length > 0 || t.releasesNoMilestone.length > 0 || t.itemsNoCriteria.length > 0) && (
        <section id="strategy-gaps" className="flex scroll-mt-28 flex-col gap-3">
          <SectionTitle hint="Fix these to close the chain">Gaps</SectionTitle>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <GapList title="Items not linked to a KPI" items={t.itemsNoKpi.map((i) => ({ id: i.id, label: `${i.code} ${i.title}` }))} onOpen={openItem} />
            <GapList title="Items without acceptance criteria" items={t.itemsNoCriteria.map((i) => ({ id: i.id, label: `${i.code} ${i.title}` }))} onOpen={openItem} />
            <GapList title="Releases without a milestone" items={t.releasesNoMilestone.map((r) => ({ id: r.id, label: `v${r.version} ${r.name}` }))} />
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionTitle hint="Who the work is for" right={<Button size="sm" onClick={() => setPersona(true)}><Plus size={13} /> Persona</Button>}>Personas</SectionTitle>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {state.personas.filter((p) => p.projectId === project.id).map((p) => {
            const used = state.items.filter((i) => i.personaId === p.id).length;
            return (
              <div key={p.id} className="group rounded-lg border border-line p-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 items-center justify-center rounded-full bg-tone-blue-bg text-tone-blue"><UserRound size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{p.name}</div>
                    <div className="text-xs text-muted">{p.role} · primary actor on {used} items</div>
                  </div>
                  <IconButton label="Delete persona" className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.deletePersona(p.id)}><X size={14} /></IconButton>
                </div>
                <dl className="mt-3 grid gap-1.5 text-[13px]">
                  <div><dt className="inline text-muted">Wants: </dt><dd className="inline">{p.goals}</dd></div>
                  <div><dt className="inline text-muted">Struggles with: </dt><dd className="inline">{p.pains}</dd></div>
                </dl>
              </div>
            );
          })}
        </div>
      </section>

      <KpiModal open={!!kpiModal} objectiveId={kpiModal?.objectiveId ?? null} project={project} onClose={() => setKpiModal(null)} />
      <PersonaModal open={persona} project={project} onClose={() => setPersona(false)} />
    </div>
  );
}

function KpiCard({ k, openItem }: { k: Kpi; openItem?: (id: string) => void }) {
  const { state, actions } = useStore();
  const ok = kpiOnTarget(k);
  const prog = kpiProgress(k);
  const tone = ok ? "green" : prog < 0.5 ? "red" : "orange";
  const moving = state.items.filter((i) => i.type !== "Epic" && (i.kpiId === k.id || (i.epicId && byId(state.items, i.epicId)?.kpiId === k.id)));
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-side p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium">{k.name}</span>
        <Tag tone={tone}>{kpiGapLabel(k)}</Tag>
      </div>
      <div className="flex items-end justify-between gap-4">
        <div className="flex items-baseline gap-1.5">
          <input type="number" step="any" aria-label={`${k.name} current value`} title="Click to update the measured value" value={k.current} onChange={(e) => actions.updateKpi(k.id, { current: Number(e.target.value) })} className="quiet-field -ml-1.5 h-9 w-24 rounded border px-1.5 text-2xl font-semibold tabular-nums text-text focus:outline-none" />
          <span className="text-[13px] text-muted">{k.unit} · target {fmtKpi(k.target, k.unit)} {k.direction === "lower" ? "↓" : "↑"}</span>
        </div>
        <Sparkline values={(k.history ?? []).map((h) => h.value)} tone={tone} lowerIsBetter={k.direction === "lower"} />
      </div>
      <BulletBar k={k} tone={tone} />
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5 text-xs text-muted">
        <span>{moving.length ? `Moved by ${moving.length} item${moving.length === 1 ? "" : "s"}:` : "No work linked yet"}</span>
        {moving.slice(0, 3).map((i) => (
          <button key={i.id} type="button" onClick={() => openItem?.(i.id)} className="max-w-[180px] truncate rounded border border-line bg-bg px-1.5 py-0.5 text-text hover:bg-hover">{i.code} {i.title}</button>
        ))}
        {moving.length > 3 && <span>+{moving.length - 3} more</span>}
      </div>
    </div>
  );
}

/** Current value against target on one scale; the tick is the target. */
function BulletBar({ k, tone }: { k: Kpi; tone: "green" | "orange" | "red" }) {
  const max = Math.max(k.target, k.current) * 1.15 || 1;
  const fill = { green: "bg-fill-green", orange: "bg-fill-orange", red: "bg-fill-red" }[tone];
  return (
    <div className="relative h-2.5 rounded-full bg-tone-gray-bg" role="img" aria-label={`${k.name}: ${k.current}${k.unit} against a target of ${k.target}${k.unit}`}>
      <div className={cx("anim-grow absolute inset-y-0 left-0 rounded-full", fill)} style={{ width: `${(k.current / max) * 100}%` }} />
      <div className="absolute -top-1 bottom-[-4px] w-0.5 rounded bg-text" style={{ left: `${(k.target / max) * 100}%` }} title={`Target ${k.target}${k.unit}`} />
    </div>
  );
}

function Sparkline({ values, tone, lowerIsBetter }: { values: number[]; tone: "green" | "orange" | "red"; lowerIsBetter?: boolean }) {
  if (values.length < 2) return <span className="text-xs text-faint">No trend yet</span>;
  const w = 112, h = 32, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 4) + 2, h - 3 - ((v - min) / span) * (h - 6)] as const);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const stroke = { green: "var(--fill-green)", orange: "var(--fill-orange)", red: "var(--fill-red)" }[tone];
  const delta = values[values.length - 1]! - values[0]!;
  const better = lowerIsBetter ? delta < 0 : delta > 0;
  return (
    <span className="flex items-center gap-2" title={`Last ${values.length} readings`}>
      <svg width={w} height={h} aria-hidden="true"><path d={d} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx={pts[pts.length - 1]![0]} cy={pts[pts.length - 1]![1]} r="3" fill={stroke} /></svg>
      <span className={cx("text-xs font-medium tabular-nums", better ? "text-tone-green" : "text-tone-red")}>{delta > 0 ? "+" : ""}{Math.round(delta * 10) / 10}</span>
    </span>
  );
}

type ChainNode = { label: string; n: number; linked: number; gap: string | null };
/** The chain drawn as connected stations; a broken link turns the connector orange. */
function ChainFlow({ chain }: { chain: ChainNode[] }) {
  return (
    <div className="overflow-x-auto pb-1">
      <ol className="grid min-w-[760px] grid-cols-6 gap-0">
        {chain.map((c, i) => {
          const ok = !c.gap;
          const pct = c.n ? Math.round((c.linked / c.n) * 100) : 0;
          return (
            <li key={c.label} className="relative flex flex-col items-center px-2 text-center">
              {i > 0 && <span aria-hidden="true" className={cx("absolute right-1/2 top-[22px] h-0.5 w-full", chain[i - 1]!.gap ? "border-t-2 border-dashed border-tone-orange bg-transparent" : "bg-fill-green")} />}
              <span className={cx("relative z-[1] flex size-11 items-center justify-center rounded-full border-2 bg-bg text-[15px] font-semibold tabular-nums", ok ? "border-fill-green text-text" : "border-tone-orange text-text")}>{c.n}</span>
              <span className="mt-2 text-[13px] font-medium">{c.label}</span>
              <span className="mt-1.5 h-1.5 w-20 overflow-hidden rounded-full bg-tone-gray-bg"><span className={cx("block h-full rounded-full", ok ? "bg-fill-green" : "bg-fill-orange")} style={{ width: `${pct}%` }} /></span>
              <span className={cx("mt-1 text-xs", ok ? "text-tone-green" : "text-tone-orange")}>{c.gap ?? "All linked"}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Three headline visuals: traceability coverage, KPIs on target, objectives measured. */
function StrategySummary({ project, onGaps }: { project: Project; onGaps: () => void }) {
  const { state } = useStore();
  const t = traceability(state, project.id);
  const coverage = t.items.length ? (t.items.length - t.itemsNoKpi.length) / t.items.length : 0;
  const onTarget = t.kpis.filter(kpiOnTarget).length;
  const measured = t.objectives.length - t.objectivesNoKpi.length;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <button type="button" onClick={onGaps} className="press flex items-center gap-4 rounded-lg border border-line p-4 text-left hover:bg-hover">
        <Ring value={coverage} tone={coverage >= 0.8 ? "green" : "orange"} />
        <span><span className="block text-sm font-medium">Items traced to a KPI</span><span className="text-[13px] text-muted">{t.items.length - t.itemsNoKpi.length} of {t.items.length} · {t.itemsNoKpi.length} to link →</span></span>
      </button>
      <div className="flex flex-col justify-center gap-2.5 rounded-lg border border-line p-4">
        <div className="flex items-baseline justify-between"><span className="text-sm font-medium">KPIs on target</span><span className="text-2xl font-semibold tabular-nums">{onTarget}<span className="text-sm font-normal text-muted"> / {t.kpis.length}</span></span></div>
        <div className="flex gap-1">{t.kpis.map((k) => { const ok = kpiOnTarget(k); const p = kpiProgress(k); return <span key={k.id} title={`${k.name}: ${kpiGapLabel(k)}`} className={cx("h-2 flex-1 rounded-full", ok ? "bg-fill-green" : p < 0.5 ? "bg-fill-red" : "bg-fill-orange")} />; })}</div>
      </div>
      <div className="flex items-center gap-4 rounded-lg border border-line p-4">
        <Ring value={t.objectives.length ? measured / t.objectives.length : 0} tone={measured === t.objectives.length ? "green" : "orange"} />
        <span><span className="block text-sm font-medium">Objectives measured</span><span className="text-[13px] text-muted">{measured} of {t.objectives.length} have a KPI</span></span>
      </div>
    </div>
  );
}

function Ring({ value, tone }: { value: number; tone: "green" | "orange" }) {
  const r = 22, c = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex size-14 shrink-0 items-center justify-center">
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" className="-rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--tone-gray-bg)" strokeWidth="6" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={tone === "green" ? "var(--fill-green)" : "var(--fill-orange)"} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${c * value} ${c}`} />
      </svg>
      <span className="absolute text-[13px] font-semibold tabular-nums">{Math.round(value * 100)}%</span>
    </span>
  );
}

function ObjectiveRow({ objective: o, kpis, defaultOpen, openItem, onAddKpi }: { objective: { id: string; title: string }; kpis: Kpi[]; defaultOpen: boolean; openItem: (id: string) => void; onAddKpi: () => void }) {
  const { actions } = useStore();
  const [open, setOpen] = useState(defaultOpen);
  const onT = kpis.filter(kpiOnTarget).length;
  return (
    <li className="group rounded-lg border border-line">
      <div className="flex items-center gap-2 p-3">
        <button type="button" aria-expanded={open} aria-label={open ? "Collapse" : "Expand"} onClick={() => setOpen((x) => !x)} className="flex size-7 items-center justify-center rounded text-muted hover:bg-hover"><ChevronRight size={16} className={cx("transition-transform duration-200", open && "rotate-90")} /></button>
        <input aria-label="Objective" defaultValue={o.title} onBlur={(e) => e.target.value.trim() && e.target.value !== o.title && actions.updateObjective(o.id, e.target.value.trim())} className="min-w-0 flex-1 bg-transparent text-[15px] font-medium outline-none" />
        {kpis.length === 0 ? <Tag tone="yellow">Not measured</Tag> : <span className="flex items-center gap-1.5 text-[13px] text-muted">{kpis.map((k) => <span key={k.id} className={cx("size-2 rounded-full", kpiOnTarget(k) ? "bg-fill-green" : kpiProgress(k) < 0.5 ? "bg-fill-red" : "bg-fill-orange")} />)}{onT}/{kpis.length} on target</span>}
        <IconButton label="Delete objective" className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.deleteObjective(o.id)}><Trash2 size={14} /></IconButton>
      </div>
      {open && (
        <div className="anim-fade grid grid-cols-1 gap-3 border-t border-line p-3 md:grid-cols-2">
          {kpis.map((k) => <KpiCard key={k.id} k={k} openItem={openItem} />)}
          <button type="button" onClick={onAddKpi} className="press flex min-h-[92px] items-center justify-center gap-1.5 rounded-lg border border-dashed border-line text-[13px] text-muted hover:bg-hover hover:text-text">
            <Plus size={14} /> Add a KPI for this objective
          </button>
        </div>
      )}
    </li>
  );
}

function GapList({ title, items, onOpen }: { title: string; items: { id: string; label: string }[]; onOpen?: (id: string) => void }) {
  return (
    <div className="rounded-lg border border-line p-3.5">
      <div className="mb-2 flex items-center justify-between text-[13px] font-medium">
        {title}
        <Tag tone={items.length ? "orange" : "green"}>{items.length}</Tag>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted">None</p>
      ) : (
        <ul className="flex max-h-40 flex-col overflow-y-auto">
          {items.map((i) => (
            <li key={i.id}>
              {onOpen ? (
                <button type="button" onClick={() => onOpen(i.id)} className="w-full truncate rounded px-1.5 py-1 text-left text-[13px] hover:bg-hover">{i.label}</button>
              ) : (
                <span className="block truncate px-1.5 py-1 text-[13px]">{i.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KpiModal({ open, onClose, project, objectiveId }: { open: boolean; onClose: () => void; project: Project; objectiveId: string | null }) {
  const { state, actions } = useStore();
  const blank = () => ({ name: "", unit: "%", current: 0, target: 100, direction: "higher" as Kpi["direction"], objectiveId });
  const [f, setF] = useState(blank);
  useEffect(() => {
    if (open) setF(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="New KPI" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { actions.addKpi({ ...f, name: f.name.trim(), projectId: project.id }); onClose(); }}>Add KPI</Button></>}>
      <Field label="Name">{(id) => <Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Time to provision a VM" />}</Field>
      <Field label="Objective">
        {(id) => (
          <Select id={id} value={f.objectiveId ?? ""} onChange={(e) => setF({ ...f, objectiveId: e.target.value || null })}>
            <option value="">None</option>
            {state.objectives.filter((o) => o.projectId === project.id).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </Select>
        )}
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Unit" hint="%, min, users…">{(id) => <Input id={id} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />}</Field>
        <Field label="Better when">{(id) => <Select id={id} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as Kpi["direction"] })}><option value="higher">Higher</option><option value="lower">Lower</option></Select>}</Field>
        <Field label="Current">{(id) => <Input id={id} type="number" step="any" value={f.current} onChange={(e) => setF({ ...f, current: Number(e.target.value) })} />}</Field>
        <Field label="Target">{(id) => <Input id={id} type="number" step="any" value={f.target} onChange={(e) => setF({ ...f, target: Number(e.target.value) })} />}</Field>
      </div>
    </Modal>
  );
}

function PersonaModal({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  const { actions } = useStore();
  const [f, setF] = useState({ name: "", role: "", goals: "", pains: "" });
  useEffect(() => {
    if (open) setF({ name: "", role: "", goals: "", pains: "" });
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="New persona" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { actions.addPersona({ ...f, projectId: project.id }); onClose(); }}>Add persona</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Name">{(id) => <Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Finance approver" />}</Field>
        <Field label="Role">{(id) => <Input id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />}</Field>
      </div>
      <Field label="What they want">{(id) => <Textarea id={id} value={f.goals} onChange={(e) => setF({ ...f, goals: e.target.value })} className="min-h-[60px]" />}</Field>
      <Field label="What gets in their way">{(id) => <Textarea id={id} value={f.pains} onChange={(e) => setF({ ...f, pains: e.target.value })} className="min-h-[60px]" />}</Field>
    </Modal>
  );
}
