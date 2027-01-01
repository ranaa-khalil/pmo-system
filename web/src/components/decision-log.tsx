"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useListKeys } from "@/lib/hooks";
import { ArrowRight, Bell, BarChart3, CornerDownRight, Gavel, GitBranch, Hash, Link2, Lock, Plus, Search, Sparkles } from "lucide-react";
import { useStore } from "@/lib/store";
import { formatDate } from "@/lib/dates";
import { byId, decisionAudience } from "@/lib/selectors";
import type { Decision } from "@/lib/types";
import { Avatar, Button, Chip, Drawer, EmptyState, Field, Input, Modal, ProjectIcon, Select, StatusTag, Tag, Textarea, TypeIcon, cx } from "./ui";

export function DecisionLog({ projectId, focusId }: { projectId?: string; focusId?: string | null }) {
  const { state } = useStore();
  const [source, setSource] = useState<"all" | Decision["source"]>("all");
  const [q, setQ] = useState("");
  const [showSuperseded, setShowSuperseded] = useState(true);
  const [recording, setRecording] = useState<{ supersedes: string | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(focusId ?? null);
  useEffect(() => {
    if (focusId) setOpenId(focusId);
  }, [focusId]);

  const all = useMemo(() => state.decisions.filter((d) => !projectId || d.projectId === projectId).sort((a, b) => b.number - a.number), [state.decisions, projectId]);
  const shown = all.filter((d) => (source === "all" || d.source === source) && (showSuperseded || !d.supersededBy) && (!q || `${d.title} ${d.rationale}`.toLowerCase().includes(q.toLowerCase())));

  const noop = useCallback(() => {}, []);
  const openAt = useCallback((id: string) => setOpenId(id), []);
  const { cursor } = useListKeys(shown, openAt);
  void noop;
  useEffect(() => {
    if (focusId) document.getElementById(`dec-${focusId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {(["all", "Manual", "Gate", "Client", "AI"] as const).filter((s) => s !== "Client" || all.some((d) => d.source === "Client")).map((s) => (
            <Chip key={s} on={source === s} onClick={() => setSource(s)}>
              {s === "all" ? "All" : s} {s === "all" ? all.length : all.filter((d) => d.source === s).length}
            </Chip>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">Search decisions</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search decisions" className="w-52 pl-8" />
        </label>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} className="accent-[var(--accent)]" />
          Show superseded
        </label>
        <span className="flex-1" />
        <Button variant="primary" onClick={() => setRecording({ supersedes: null })}>
          <Plus size={14} /> Record decision
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-[13px] text-muted">
        <Lock size={13} /> Decisions can&apos;t be edited. To change one, supersede it: the old record stays, linked to the new one.
      </p>

      {shown.length === 0 ? (
        all.length ? (
          <EmptyState icon={<Gavel size={22} />} title="No decisions match" body={q ? `Nothing matches “${q}” with these filters.` : "Try another source filter."} action={<Button onClick={() => { setQ(""); setSource("all"); setShowSuperseded(true); }}>Clear filters</Button>} />
        ) : (
          <EmptyState icon={<Gavel size={22} />} title="No decisions here yet" body="Record the calls that shape the work, with the alternatives you considered. Gate approvals are recorded automatically." />
        )
      ) : (
        <ol className="stagger flex flex-col gap-3">
          {shown.map((d, idx) => {
            const u = byId(state.users, d.decidedBy);
            const p = byId(state.projects, d.projectId);
            const rel = byId(state.releases, d.releaseId);
            const sup = byId(state.decisions, d.supersedes);
            const by = byId(state.decisions, d.supersededBy);
            return (
              <li key={d.id} id={`dec-${d.id}`} data-row-index={idx} className={cx("rounded-lg border border-line p-4 transition-colors", d.supersededBy && "bg-side/60", focusId === d.id && "ring-2 ring-accent/40", cursor === idx && "border-faint bg-hover")}>
                <div className="flex flex-wrap items-start gap-2">
                  <span className="mt-0.5 text-[13px] font-semibold tabular-nums text-muted">#{d.number}</span>
                  <h3 className={cx("min-w-[200px] flex-1 text-[15px] font-medium", d.supersededBy && "text-muted line-through decoration-faint")}>
                    <button type="button" onClick={() => setOpenId(d.id)} className="text-left hover:underline">{d.title}</button>
                  </h3>
                  <StatusTag status={d.source} />
                  {d.supersededBy ? <Tag tone="gray">Superseded by #{by?.number}</Tag> : <Tag tone="green">Current</Tag>}
                </div>
                {d.phase && <PhaseChange phase={d.phase} className="mt-2" />}
                <p className="mt-2 text-sm leading-relaxed">{d.rationale}</p>
                {d.alternatives.length > 0 && (
                  <div className="mt-2 text-[13px] text-muted">
                    Considered: {d.alternatives.join(" · ")}
                  </div>
                )}
                {sup && (
                  <div className="mt-2 flex items-center gap-1.5 text-[13px] text-muted">
                    <CornerDownRight size={13} /> Replaces #{sup.number} “{sup.title}”
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span className="flex items-center gap-1.5"><Avatar name={u?.name ?? "?"} tone={u?.tone} size={18} />{u?.name}</span>
                  <span>{formatDate(d.date)}</span>
                  {!projectId && p && <Link href={`/projects/${p.id}?tab=governance&view=decisions&decision=${d.id}`} className="flex items-center gap-1 hover:text-text"><ProjectIcon letter={p.letter} tone={p.tone} size={14} />{p.name}</Link>}
                  {rel && <Link href={`/projects/${rel.projectId}?tab=releases&release=${rel.id}`} className="hover:text-text hover:underline">v{rel.version}</Link>}
                  {(d.itemIds?.length ?? 0) > 0 && <span className="flex items-center gap-1"><Link2 size={12} />{d.itemIds!.length} item{d.itemIds!.length === 1 ? "" : "s"}</span>}
                  {(d.notified?.length ?? 0) > 0 && <span className="flex items-center gap-1"><Bell size={12} />{d.notified!.length} notified</span>}
                  <span className="flex-1" />
                  <button type="button" className="text-link hover:underline" onClick={() => setOpenId(d.id)}>Impact</button>
                  {!d.supersededBy && d.source !== "Gate" && (
                    <button type="button" className="text-link hover:underline" onClick={() => setRecording({ supersedes: d.id })}>Supersede</button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <DecisionDetail id={openId} onClose={() => setOpenId(null)} onSupersede={(id) => { setOpenId(null); setRecording({ supersedes: id }); }} onOpen={setOpenId} />
      <RecordDecision open={!!recording} supersedes={recording?.supersedes ?? null} projectId={projectId} onClose={() => setRecording(null)} />
    </div>
  );
}

function RecordDecision({ open, onClose, supersedes, projectId }: { open: boolean; onClose: () => void; supersedes: string | null; projectId?: string }) {
  const { state, actions } = useStore();
  const old = byId(state.decisions, supersedes);
  const nextNumber = Math.max(0, ...state.decisions.map((x) => x.number)) + 1;
  const [f, setF] = useState({ title: "", rationale: "", alternatives: "", projectId: projectId ?? "", releaseId: "", itemIds: [] as string[] });
  const [itemQ, setItemQ] = useState("");
  const notifyCount = decisionAudience(state, f.projectId).length;
  useEffect(() => {
    if (open) setF({ title: "", rationale: "", alternatives: "", projectId: old?.projectId ?? projectId ?? state.projects[0]?.id ?? "", releaseId: old?.releaseId ?? "", itemIds: old?.itemIds ?? [] });
    setItemQ("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={old ? `Supersede #${old.number}` : "Record a decision"}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!f.title.trim() || !f.rationale.trim()}
            onClick={() => {
              actions.recordDecision({ title: f.title.trim(), rationale: f.rationale.trim(), alternatives: f.alternatives.split("\n").map((s) => s.trim()).filter(Boolean), projectId: f.projectId || null, releaseId: f.releaseId || null, itemIds: f.itemIds, source: "Manual", supersedes });
              onClose();
            }}
          >
            Record
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-[1fr_240px]">
        <div className="flex min-w-0 flex-col gap-4">
          {old && <div className="rounded-md bg-callout px-3 py-2 text-[13px] text-muted">The old decision stays on record as superseded: “{old.title}”</div>}
          <Field label="Decision">{(id) => <Input id={id} autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="What was decided, in one line" />}</Field>
          <Field label="Why">{(id) => <Textarea id={id} value={f.rationale} onChange={(e) => setF({ ...f, rationale: e.target.value })} placeholder="The reason, and the evidence behind it" />}</Field>
          <Field label="Alternatives considered" hint="One per line" optional>{(id) => <Textarea id={id} value={f.alternatives} onChange={(e) => setF({ ...f, alternatives: e.target.value })} className="min-h-[60px]" />}</Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Project">
              {(id) => (
                <Select id={id} value={f.projectId} disabled={!!projectId} onChange={(e) => setF({ ...f, projectId: e.target.value, releaseId: "", itemIds: [] })}>
                  {state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Release" optional>
              {(id) => (
                <Select id={id} value={f.releaseId} onChange={(e) => setF({ ...f, releaseId: e.target.value })}>
                  <option value="">None</option>
                  {state.releases.filter((r) => r.projectId === f.projectId).map((r) => <option key={r.id} value={r.id}>v{r.version} {r.name}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <ItemPicker projectId={f.projectId} releaseId={f.releaseId} value={f.itemIds} q={itemQ} setQ={setItemQ} onChange={(itemIds) => setF({ ...f, itemIds })} />
        </div>
        <WhatHappensNext number={nextNumber} notifiedCount={notifyCount} hasRelease={!!f.releaseId} itemCount={f.itemIds.length} superseding={!!old} />
      </div>
    </Modal>
  );
}

function PhaseChange({ phase, className }: { phase: { from: string; to: string }; className?: string }) {
  const sent = phase.from === phase.to;
  return (
    <div className={cx("flex flex-wrap items-center gap-1.5 text-[13px]", className)}>
      <StatusTag status={phase.from} />
      {sent ? <span className="text-tone-orange">stays in phase (sent back)</span> : <><ArrowRight size={13} className="text-muted" aria-label="moved to" /><StatusTag status={phase.to} /></>}
    </div>
  );
}

function ItemPicker({ projectId, releaseId, value, onChange, q, setQ }: { projectId: string; releaseId: string; value: string[]; onChange: (v: string[]) => void; q: string; setQ: (v: string) => void }) {
  const { state } = useStore();
  const items = state.items
    .filter((i) => i.projectId === projectId && i.type !== "Epic" && (!releaseId || i.releaseId === releaseId || value.includes(i.id)))
    .filter((i) => !q || `${i.code} ${i.title}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-medium">Items it affects <span className="font-normal text-faint">optional · {value.length} picked</span></legend>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={releaseId ? "Filter items in this release" : "Filter items"} aria-label="Filter items" className="h-8" />
      <ul className="max-h-40 overflow-y-auto rounded-md border border-line">
        {items.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">No items</li>}
        {items.slice(0, 60).map((i) => (
          <li key={i.id}>
            <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[13px] hover:bg-hover">
              <input type="checkbox" checked={value.includes(i.id)} onChange={(e) => onChange(e.target.checked ? [...value, i.id] : value.filter((x) => x !== i.id))} className="accent-[var(--accent)]" />
              <TypeIcon type={i.type} />
              <span className="shrink-0 tabular-nums text-muted">{i.code}</span>
              <span className="truncate">{i.title}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function WhatHappensNext({ number, notifiedCount, hasRelease, itemCount, superseding }: { number: number; notifiedCount: number; hasRelease: boolean; itemCount: number; superseding: boolean }) {
  const steps = [
    { icon: <Hash size={14} />, text: <>Saved as <b>#{number}</b>, dated today. It can&apos;t be edited after this.</> },
    { icon: <Link2 size={14} />, text: hasRelease || itemCount ? <>Shown on {hasRelease ? "the release" : ""}{hasRelease && itemCount ? " and " : ""}{itemCount ? `${itemCount} item${itemCount === 1 ? "" : "s"}` : ""}, so anyone opening them sees why.</> : <>Link a release or items so the reason shows up where the work is.</> },
    { icon: <Bell size={14} />, text: <>{notifiedCount ? <>{notifiedCount} {notifiedCount === 1 ? "person is" : "people are"} notified: the project lead, gate role holders and owners of its work.</> : <>No one else to notify yet: you hold every role on this project.</>}</> },
    { icon: <BarChart3 size={14} />, text: <>Appears in project reports and the activity feed.</> },
    { icon: <Sparkles size={14} />, text: <>Copilot can cite it when someone asks why.</> },
    { icon: <GitBranch size={14} />, text: superseding ? <>The old decision is kept and marked superseded, linked to this one.</> : <>To change it later, supersede it. The history stays.</> },
  ];
  return (
    <aside className="flex flex-col gap-3 rounded-lg bg-side p-4" aria-label="What happens next">
      <div className="text-[13px] font-semibold">What happens next</div>
      <ol className="flex flex-col gap-3">
        {steps.map((st, i) => (
          <li key={i} className="flex gap-2.5 text-[13px] leading-snug text-muted">
            <span className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full bg-bg text-text">{st.icon}</span>
            <span>{st.text}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function DecisionDetail({ id, onClose, onSupersede, onOpen }: { id: string | null; onClose: () => void; onSupersede: (id: string) => void; onOpen: (id: string) => void }) {
  const { state } = useStore();
  const d = byId(state.decisions, id);
  if (!d) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  const u = byId(state.users, d.decidedBy);
  const rel = byId(state.releases, d.releaseId);
  const items = (d.itemIds ?? []).map((x) => byId(state.items, x)).filter((x): x is NonNullable<typeof x> => !!x);
  const notified = (d.notified ?? []).map((x) => byId(state.users, x)).filter((x): x is NonNullable<typeof x> => !!x);
  // lineage: walk back then forward
  const back: Decision[] = [];
  let cur = byId(state.decisions, d.supersedes);
  while (cur) { back.unshift(cur); cur = byId(state.decisions, cur.supersedes); }
  const fwd: Decision[] = [];
  cur = byId(state.decisions, d.supersededBy);
  while (cur) { fwd.push(cur); cur = byId(state.decisions, cur.supersededBy); }
  const lineage = [...back, d, ...fwd];
  return (
    <Drawer open onClose={onClose} label="Decision" title={<span className="flex items-center gap-2"><span className="tabular-nums text-muted">#{d.number}</span> Decision</span>}
      footer={!d.supersededBy && d.source !== "Gate" ? <Button onClick={() => onSupersede(d.id)}><GitBranch size={14} /> Supersede</Button> : undefined}>
      <div className="flex flex-col gap-6 px-5 py-5">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2"><StatusTag status={d.source} />{d.supersededBy ? <Tag tone="gray">Superseded</Tag> : <Tag tone="green">Current</Tag>}<span className="flex items-center gap-1 text-xs text-muted"><Lock size={12} /> Locked</span></div>
          <h2 className="text-lg font-semibold leading-snug">{d.title}</h2>
          <p className="text-sm leading-relaxed">{d.rationale}</p>
          {d.alternatives.length > 0 && <p className="text-[13px] text-muted">Considered: {d.alternatives.join(" · ")}</p>}
          <div className="flex items-center gap-1.5 text-xs text-muted"><Avatar name={u?.name ?? (d.source === "Client" ? "Client" : "?")} tone={u?.tone ?? "orange"} size={18} />{u?.name ?? "Client"} · {formatDate(d.date)}</div>
        </div>

        {d.phase && (
          <Section title="Phase change">
            <PhaseChange phase={d.phase} />
          </Section>
        )}

        <Section title="Impact">
          <ul className="flex flex-col gap-1.5 text-[13px]">
            <li className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-muted">Release</span>
              {rel ? <Link href={`/projects/${rel.projectId}?tab=releases&release=${rel.id}`} className="hover:underline">v{rel.version} {rel.name}</Link> : <span className="text-faint">None linked</span>}
            </li>
            <li className="flex items-start gap-2">
              <span className="w-20 shrink-0 text-muted">Items</span>
              {items.length ? (
                <span className="flex min-w-0 flex-col gap-1">
                  {items.map((i) => <Link key={i.id} href={`/projects/${i.projectId}?tab=work&item=${i.id}`} className="flex items-center gap-1.5 truncate hover:underline"><TypeIcon type={i.type} /><span className="text-muted">{i.code}</span> {i.title}</Link>)}
                </span>
              ) : <span className="text-faint">None linked</span>}
            </li>
          </ul>
        </Section>

        <Section title={`Notified · ${notified.length}`}>
          {notified.length ? (
            <ul className="flex flex-wrap gap-2">
              {notified.map((n) => <li key={n.id} className="flex items-center gap-1.5 rounded-full border border-line py-0.5 pl-0.5 pr-2.5 text-[13px]"><Avatar name={n.name} tone={n.tone} size={20} />{n.name}</li>)}
            </ul>
          ) : <p className="text-[13px] text-faint">No one else was notified.</p>}
        </Section>

        <Section title="History">
          <ol className="relative ml-2 flex flex-col gap-3 border-l border-line pl-4">
            {lineage.map((x) => (
              <li key={x.id} className="relative">
                <span className={cx("absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-bg", x.id === d.id ? "bg-accent" : "bg-faint")} />
                <button type="button" disabled={x.id === d.id} onClick={() => onOpen(x.id)} className={cx("text-left text-[13px]", x.id !== d.id && "hover:underline")}>
                  <span className="tabular-nums text-muted">#{x.number}</span> <span className={cx(x.supersededBy && "text-muted line-through decoration-faint")}>{x.title}</span>
                </button>
                <div className="text-xs text-faint">{formatDate(x.date)}{x.supersededBy ? " · superseded" : " · current"}</div>
              </li>
            ))}
          </ol>
          {lineage.length === 1 && <p className="text-xs text-faint">Never superseded.</p>}
        </Section>
      </div>
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}
