"use client";

import { useEffect, useState } from "react";
import { Check, CircleDashed, Download, Link2, Lock, Plus, RotateCcw, Snowflake, Sparkles, X } from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { daysBetween, formatDate, formatDateTime, todayISO } from "@/lib/dates";
import { approvalBlock, byId, canManage, gateChecks, gateKeeper, isShipped, projectAccess, nextReleasePhase, nextVersion, releaseDaysLate, releaseIdx, releaseItems, scopeDiff } from "@/lib/selectors";
import { GATE_KEEPER, RELEASE_PHASES, type Project, type Release } from "@/lib/types";
import { Avatar, Button, ConfirmButton, cx, DateInput, EmptyState, Field, Hint, IconButton, Input, Modal, SectionTitle, Select, StatusTag, Tag, Textarea } from "../ui";

export function ReleasesTab({ project, selected, onSelect, openItem }: { project: Project; selected: string | null; onSelect: (id: string) => void; openItem: (id: string) => void }) {
  const { state } = useStore();
  const list = state.releases.filter((r) => r.projectId === project.id).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  const [creating, setCreating] = useState(false);
  // Open on what needs attention: a release waiting at a gate, else the nearest unshipped one.
  const current =
    byId(state.releases, selected) ??
    list.find((r) => r.gate) ??
    [...list].filter((r) => !isShipped(r)).sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0] ??
    list[0];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 pb-1">
          <span className="text-[13px] font-medium text-muted">{list.length} release{list.length === 1 ? "" : "s"}</span>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus size={13} /> New release
          </Button>
        </div>
        <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {list.map((r) => {
            const late = releaseDaysLate(r);
            const on = current?.id === r.id;
            return (
              <li key={r.id} className="shrink-0">
                <button type="button" onClick={() => onSelect(r.id)} aria-current={on ? "true" : undefined} className={cx("press flex w-56 flex-col gap-1 rounded-lg border px-3 py-2.5 text-left lg:w-full", on ? "border-accent bg-tone-blue-bg/30" : "border-line hover:bg-hover")}>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">v{r.version}</span>
                    <span className="truncate text-[13px] text-muted">{r.name}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    <StatusTag status={r.phase} className="h-5 px-1.5 text-[11px]" />
                    {r.gate && <Tag tone="purple" className="h-5 px-1.5 text-[11px]">Gate</Tag>}
                    {late > 0 && <span className="text-tone-red">{late}d late</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      {current ? <ReleaseDetail key={current.id} release={current} project={project} openItem={openItem} /> : <EmptyState title="No releases yet" body="A release is what the client accepts. Create one, add items, and walk it through the gates." action={<Button onClick={() => setCreating(true)}>New release</Button>} />}
      <NewRelease open={creating} project={project} onClose={() => setCreating(false)} onCreated={() => setCreating(false)} />
    </div>
  );
}

function ReleaseDetail({ release: r, project, openItem }: { release: Release; project: Project; openItem: (id: string) => void }) {
  const { state, fullState, actions } = useStore();
  const me = useMe();
  const idx = releaseIdx(r.phase);
  const next = nextReleasePhase(r.phase);
  const keeper = gateKeeper(state, r);
  const keeperUser = byId(state.users, keeper?.userId);
  const checks = gateChecks(state, r);
  const failing = checks.filter((c) => !c.passed);
  const isKeeper = keeper?.userId === me.id;
  const block = r.gate && isKeeper ? approvalBlock(fullState, r, me.id) : null;
  const manager = canManage(projectAccess(fullState, me.id, project));
  const [reopen, setReopen] = useState<string | null>(null);
  const items = releaseItems(state, r).filter((i) => i.type !== "Epic");
  const diff = scopeDiff(state, r);
  const late = releaseDaysLate(r);
  const [evidence, setEvidence] = useState<Record<string, { url: string; note: string }>>({});
  const [backNote, setBackNote] = useState<string | null>(null);
  const [approveNote, setApproveNote] = useState("");
  const [notes, setNotes] = useState(r.notes);
  const [uatUrl, setUatUrl] = useState(r.uatUrl ?? "");
  const projectUat = project.environments.find((e) => e.id === project.uatEnvId);
  const [m, setM] = useState(r.measurement ?? { metric: "", value: "", source: "", lesson: "" });
  useEffect(() => {
    setNotes(r.notes);
  }, [r.notes]);
  const unplanned = state.items.filter((i) => i.projectId === project.id && !i.releaseId && i.type !== "Epic");

  const downloadRecord = () => {
    const rows = r.signoffs.map((s) => `<tr><td>${s.from} → ${s.to}</td><td>${s.role}</td><td>${byId(state.users, s.userId)?.name}</td><td>${formatDateTime(s.at)}</td><td>${s.outcome}</td><td>${s.note}</td></tr>`).join("");
    const its = items.map((i) => `<li>${i.code} ${i.title} — ${i.phase}</li>`).join("");
    const html = `<!doctype html><meta charset="utf-8"><title>${project.name} v${r.version} sign-off</title><style>body{font:14px/1.5 system-ui;margin:40px;color:#222}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}</style><h1>${project.name} · v${r.version} ${r.name}</h1><p>Phase: ${r.phase} · Target ${formatDate(r.targetDate)} · Generated ${formatDateTime(new Date().toISOString())}</p><h2>Sign-offs</h2><table><tr><th>Gate</th><th>Role</th><th>By</th><th>When</th><th>Outcome</th><th>Note</th></tr>${rows}</table><h2>Scope</h2><p>${r.scope ? `Frozen ${formatDate(r.scope.frozenAt)} with ${r.scope.itemIds.length} items.` : "Not frozen."}</p><ul>${its}</ul>${r.notes ? `<h2>Release notes</h2><p>${r.notes.replace(/\n/g, "<br>")}</p>` : ""}`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.name} v${r.version} sign-off.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-2xl font-semibold tabular-nums">v{r.version}</h2>
          <input aria-label="Release name" defaultValue={r.name} onBlur={(e) => e.target.value.trim() && e.target.value !== r.name && actions.updateRelease(r.id, { name: e.target.value.trim() })} className="min-w-0 flex-1 bg-transparent text-lg text-muted outline-none focus:text-text" />
          <Button size="sm" variant="ghost" onClick={downloadRecord}><Download size={13} /> Sign-off record</Button>
          {manager && idx > 0 && reopen === null && <Button size="sm" variant="ghost" onClick={() => setReopen("")}><RotateCcw size={13} /> Reopen gate</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted">
          <label className="flex items-center gap-2">
            Target
            <DateInput label="Target date" value={r.targetDate} onChange={(v) => v && actions.updateRelease(r.id, { targetDate: v })} className="w-40" />
          </label>
          {late > 0 && <span className="text-tone-red">{late} days late</span>}
          <label className="flex items-center gap-2">
            Milestone
            <Select value={r.milestoneId ?? ""} onChange={(e) => actions.updateRelease(r.id, { milestoneId: e.target.value || null })} className="h-7 w-48 text-[13px]">
              <option value="">None</option>
              {state.milestones.filter((x) => x.projectId === project.id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
            </Select>
          </label>
        </div>

        {reopen !== null && (
          <form className="anim-enter flex flex-col gap-2 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); if (reopen.trim()) { actions.reopenGate(r.id, reopen); setReopen(null); } }}>
            <span className="text-[13px] font-medium">Reopen the {RELEASE_PHASES[idx - 1]} → {r.phase} gate</span>
            <p className="text-xs text-muted">v{r.version} goes back to {RELEASE_PHASES[idx - 1]} and that gate has to be approved again. The original approval stays in the record.</p>
            <div className="flex flex-wrap gap-2">
              <Input autoFocus aria-label="Reason for reopening" value={reopen} onChange={(e) => setReopen(e.target.value)} placeholder="Why it has to be approved again (required)" className="min-w-[240px] flex-1" />
              <Button onClick={() => setReopen(null)}>Cancel</Button>
              <Button type="submit" variant="danger" disabled={!reopen.trim()}>Reopen</Button>
            </div>
          </form>
        )}
        <ol className="grid grid-cols-7 gap-1.5" aria-label={`Release lifecycle, currently ${r.phase}`}>
          {RELEASE_PHASES.map((ph, i) => {
            const role = GATE_KEEPER[ph];
            return (
              <li key={ph} className="flex min-w-0 flex-col gap-1.5" aria-current={i === idx ? "step" : undefined}>
                <span className={cx("h-1.5 rounded-full transition-colors duration-500", i < idx ? "bg-fill-green" : i === idx ? "bg-accent" : "bg-tone-gray-bg")} />
                <span className={cx("truncate text-xs", i === idx ? "font-semibold" : "text-muted")}>{ph}</span>
                <span className="hidden truncate text-[11px] text-faint md:block" title={role ? `Gate-keeper: ${role}` : "Final phase"}>{role ?? "—"}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {next && (
        <section className="flex flex-col gap-4 rounded-lg bg-callout p-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h3 className="flex items-center gap-1 text-base font-semibold">Gate: {r.phase} → {next} <Hint term="gate" /></h3>
            <span className="flex items-center gap-1.5 text-[13px] text-muted">
              Gate-keeper: {keeper?.role}
              {keeperUser ? <><Avatar name={keeperUser.name} tone={keeperUser.tone} size={18} />{keeperUser.id === me.id ? "you" : keeperUser.name}</> : <Tag tone="red">Unassigned</Tag>}
            </span>
            <span className="flex-1" />
            {r.gate ? <Tag tone="purple">Requested {formatDate(r.gate.requestedAt, { year: false })} · {daysBetween(r.gate.requestedAt, todayISO())} days</Tag> : <Tag tone="gray">Not requested</Tag>}
          </div>

          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-bg">
            {checks.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className={cx("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", c.passed ? "bg-fill-green text-white" : "border border-dashed border-faint text-faint")}>
                    {c.passed ? <Check size={12} strokeWidth={3} className="anim-pop" /> : <CircleDashed size={12} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{c.label}</div>
                    <div className={cx("text-xs", c.passed ? "text-muted" : "text-tone-orange")}>{c.detail}</div>
                  </div>
                  <Tag tone={c.id === "uat-signoff" && c.kind === "auto" ? "orange" : c.kind === "auto" ? "gray" : "blue"}>{c.id === "uat-signoff" && c.kind === "auto" ? "Client approval" : c.kind === "auto" ? "Checked from data" : "Evidence"}</Tag>
                </div>
                {c.kind === "evidence" &&
                  (r.evidence[c.id] ? (
                    <div className="ml-8 flex items-center gap-2 text-[13px]">
                      <Link2 size={13} className="text-muted" />
                      <a href={r.evidence[c.id]!.url} target="_blank" rel="noreferrer" className="truncate text-link hover:underline">{r.evidence[c.id]!.url}</a>
                      <span className="text-xs text-muted">by {byId(state.users, r.evidence[c.id]!.by)?.name}</span>
                      <IconButton label="Remove evidence" className="size-6" onClick={() => actions.removeEvidence(r.id, c.id)}><X size={12} /></IconButton>
                    </div>
                  ) : (
                    <form
                      className="ml-8 flex flex-wrap gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const ev = evidence[c.id];
                        if (!ev?.url) return;
                        actions.attachEvidence(r.id, c.id, { url: ev.url, note: ev.note });
                        setEvidence({ ...evidence, [c.id]: { url: "", note: "" } });
                      }}
                    >
                      <Input type="url" aria-label="Evidence link" placeholder="Link to the signed document, report or ticket" value={evidence[c.id]?.url ?? ""} onChange={(e) => setEvidence({ ...evidence, [c.id]: { url: e.target.value, note: evidence[c.id]?.note ?? "" } })} className="min-w-[220px] flex-[2]" />
                      <Input aria-label="Note" placeholder="Note (optional)" value={evidence[c.id]?.note ?? ""} onChange={(e) => setEvidence({ ...evidence, [c.id]: { url: evidence[c.id]?.url ?? "", note: e.target.value } })} className="min-w-[140px] flex-1" />
                      <Button type="submit" disabled={!evidence[c.id]?.url}>Attach</Button>
                    </form>
                  ))}
              </li>
            ))}
          </ul>

          {!r.gate ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-[13px] text-muted">
                {failing.length ? `${failing.length} of ${checks.length} checks not met yet. You can still request approval; the gate-keeper can't approve until they pass.` : "All checks pass. Ask the gate-keeper to approve."}
              </p>
              <Button variant="primary" onClick={() => actions.requestGate(r.id)} disabled={!keeperUser}>Request approval</Button>
            </div>
          ) : isKeeper && block ? (
            <p className="flex items-start gap-2 rounded-md bg-tone-orange-bg px-3 py-2 text-[13px] text-tone-orange"><Lock size={13} className="mt-0.5 shrink-0" /> {block}. Ask a Project Manager to reassign the {keeper?.role} role if needed.</p>
          ) : isKeeper ? (
            <div className="flex flex-col gap-3">
              {backNote === null ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={approveNote} onChange={(e) => setApproveNote(e.target.value)} placeholder="Note for the record (optional)" aria-label="Approval note" className="min-w-[200px] flex-1" />
                  <Button onClick={() => setBackNote("")}>Send back</Button>
                  <ConfirmButton
                    variant="primary"
                    disabled={failing.length > 0}
                    aria-label={failing.length ? `Approve locked: ${failing.length} check${failing.length === 1 ? "" : "s"} not met` : `Approve ${r.phase} to ${next}`}
                    title={`Approve v${r.version} → ${next}?`}
                    body={<>v{r.version} moves from {r.phase} to {next}. Your approval is recorded as a decision with today&apos;s date{approveNote ? " and your note" : ""}. It can be superseded later, but not edited or removed.</>}
                    confirm={`Approve → ${next}`}
                    onConfirm={() => actions.approveGate(r.id, approveNote)}
                  >
                    {failing.length > 0 && <Lock size={13} />} Approve → {next}
                  </ConfirmButton>
                </div>
              ) : (
                <form className="anim-enter flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (backNote.trim()) { actions.sendBackGate(r.id, backNote.trim()); setBackNote(null); } }}>
                  <Input autoFocus value={backNote} onChange={(e) => setBackNote(e.target.value)} placeholder="What has to change before this can pass?" aria-label="Reason" className="min-w-[240px] flex-1" />
                  <Button onClick={() => setBackNote(null)}>Cancel</Button>
                  <Button type="submit" variant="danger" disabled={!backNote.trim()}>Send back</Button>
                </form>
              )}
              {failing.length > 0 && <p className="flex items-center gap-1.5 text-[13px] text-muted"><Lock size={13} /> Approval unlocks when every check passes. That&apos;s the rule, not a suggestion.</p>}
            </div>
          ) : (
            <p className="text-[13px] text-muted">Waiting on {keeperUser?.name ?? keeper?.role}. Only the {keeper?.role} can approve this gate.</p>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionTitle hint={<span className="inline-flex items-center gap-1">What the client agreed to <Hint term="scope" /></span>} right={r.scope ? (
            <ConfirmButton size="sm" title="Re-freeze the scope?" body={<>The agreed scope becomes today&apos;s {items.length} items. Changes since {formatDate(r.scope.frozenAt)} ({diff.added.length} added, {diff.removed.length} dropped) stop being flagged. Do this only once the client has agreed the new scope.</>} confirm="Re-freeze scope" onConfirm={() => actions.freezeScope(r.id)}>
              <Snowflake size={13} /> Re-freeze
            </ConfirmButton>
          ) : (
            <Button size="sm" onClick={() => actions.freezeScope(r.id)}><Snowflake size={13} /> Freeze scope</Button>
          )}>Scope</SectionTitle>
        {!r.scope ? (
          <p className="text-[13px] text-muted">Not frozen. Freeze the scope when the client agrees it, so any later change is visible here, not discovered at UAT.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-[13px] text-muted">Frozen {formatDate(r.scope.frozenAt)} by {byId(state.users, r.scope.by)?.name} with {r.scope.itemIds.length} items.</p>
            {diff.added.length === 0 && diff.removed.length === 0 ? (
              <p className="flex items-center gap-2 text-[13px] text-tone-green"><Check size={14} /> Delivering exactly what was agreed.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <ScopeList title="Added after the freeze" tone="orange" ids={diff.added} openItem={openItem} />
                <ScopeList title="Dropped since the freeze" tone="red" ids={diff.removed} openItem={openItem} />
              </div>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle hint={`${items.length} items · ${items.filter((i) => i.phase === "Ready for UAT").length} ready for UAT`}>Items in this release</SectionTitle>
        <ul className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="group flex items-center gap-3 border-b border-line py-2 text-sm last:border-b-0">
              <button type="button" onClick={() => openItem(i.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline">
                <StatusTag status={i.type} className="h-5 px-1.5 text-[11px]" />
                <span className="truncate">{i.title}</span>
                <span className="shrink-0 text-xs text-muted">{i.code}</span>
              </button>
              {i.status === "Blocked" && <Tag tone="red">Blocked</Tag>}
              <StatusTag status={i.phase} />
              <IconButton label={`Remove ${i.code} from release`} className="size-6 opacity-0 group-hover:opacity-100" onClick={() => actions.updateItem(i.id, { releaseId: null })}><X size={13} /></IconButton>
            </li>
          ))}
        </ul>
        {unplanned.length > 0 && (
          <Select aria-label="Add an item" value="" onChange={(e) => e.target.value && actions.updateItem(e.target.value, { releaseId: r.id })} className="w-auto max-w-full self-start text-[13px]">
            <option value="">+ Add an unplanned item…</option>
            {unplanned.map((i) => <option key={i.id} value={i.id}>{i.code} {i.title} ({i.phase})</option>)}
          </Select>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle
          right={
            <Button size="sm" variant="ghost" onClick={() => {
              const text = `${project.name} v${r.version} — ${r.name}\n\n${items.filter((i) => i.type !== "Bug").map((i) => `• ${i.title}`).join("\n")}${items.some((i) => i.type === "Bug") ? `\n\nFixed\n${items.filter((i) => i.type === "Bug").map((i) => `• ${i.title}`).join("\n")}` : ""}`;
              setNotes(text);
              actions.updateRelease(r.id, { notes: text });
            }}>
              <Sparkles size={13} /> Draft from items
            </Button>
          }
        >
          Release notes
        </SectionTitle>
        {idx <= releaseIdx("UAT") && (
          <Field label="Client UAT link" optional hint={projectUat ? `Leave empty to use the project's ${projectUat.name} environment (${projectUat.url}).` : "Where the client tests this release. Set a default for the project in Setup › Environments."}>
            {(id) => <Input id={id} type="url" value={uatUrl} onChange={(e) => setUatUrl(e.target.value)} onBlur={() => uatUrl.trim() !== (r.uatUrl ?? "") && actions.updateRelease(r.id, { uatUrl: uatUrl.trim() || undefined })} placeholder={projectUat?.url ?? "https://"} className="max-w-md" />}
          </Field>
        )}
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== r.notes && actions.updateRelease(r.id, { notes })} placeholder="What's in this release, for the people who'll use it" className="quiet-field -mx-2.5 min-h-[110px] resize-none [field-sizing:content]" />
      </section>

      {idx >= releaseIdx("Released") && (
        <section className="flex flex-col gap-3">
          <SectionTitle hint="One number, its source and the lesson">Post-release measurement</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Metric">{(id) => <Input id={id} value={m.metric} onChange={(e) => setM({ ...m, metric: e.target.value })} placeholder="e.g. VM requests self-served" />}</Field>
            <Field label="Value">{(id) => <Input id={id} value={m.value} onChange={(e) => setM({ ...m, value: e.target.value })} placeholder="e.g. 62%" />}</Field>
            <Field label="Source">{(id) => <Input id={id} value={m.source} onChange={(e) => setM({ ...m, source: e.target.value })} placeholder="Where the number comes from" />}</Field>
            <Field label="Lesson">{(id) => <Input id={id} value={m.lesson} onChange={(e) => setM({ ...m, lesson: e.target.value })} />}</Field>
          </div>
          <Button className="self-start" disabled={!m.metric || !m.value} onClick={() => actions.updateRelease(r.id, { measurement: m })}>Save measurement</Button>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionTitle>Sign-off history</SectionTitle>
        {r.signoffs.length === 0 ? (
          <p className="text-[13px] text-muted">No gates passed yet.</p>
        ) : (
          <ol className="relative flex flex-col gap-4 border-l border-line pl-5">
            {[...r.signoffs].reverse().map((s) => {
              const u = byId(state.users, s.userId);
              return (
                <li key={s.id} className="relative text-sm">
                  <span className={cx("absolute -left-[26px] top-1 size-2.5 rounded-full ring-4 ring-bg", s.outcome === "Approved" ? "bg-fill-green" : "bg-fill-orange")} />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{s.from} → {s.to}</span>
                    <StatusTag status={s.outcome} />
                  </div>
                  <div className="text-[13px] text-muted">{u?.name} as {s.role} · {formatDateTime(s.at)}</div>
                  {s.note && <div className="mt-1 text-[13px]">“{s.note}”</div>}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

function ScopeList({ title, tone, ids, openItem }: { title: string; tone: "orange" | "red"; ids: string[]; openItem: (id: string) => void }) {
  const { state } = useStore();
  return (
    <div className="rounded-lg border border-line p-3.5">
      <div className="mb-2 flex items-center justify-between text-[13px] font-medium">{title}<Tag tone={ids.length ? tone : "green"}>{ids.length}</Tag></div>
      {ids.length === 0 ? <p className="text-xs text-muted">None</p> : (
        <ul>
          {ids.map((id) => {
            const i = byId(state.items, id);
            return (
              <li key={id}>
                <button type="button" onClick={() => openItem(id)} className="w-full truncate rounded px-1.5 py-1 text-left text-[13px] hover:bg-hover">
                  {i ? `${i.code} ${i.title}` : "Deleted item"}
                  {i?.source === "Client request" && <span className="text-muted"> · client request</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function NewRelease({ open, onClose, project, onCreated }: { open: boolean; onClose: () => void; project: Project; onCreated: () => void }) {
  const { state, actions } = useStore();
  const [f, setF] = useState({ name: "", kind: "minor" as "minor" | "patch" | "major", targetDate: todayISO(), milestoneId: "" });
  useEffect(() => {
    if (open) setF({ name: "", kind: "minor", targetDate: todayISO(), milestoneId: "" });
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New release"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { actions.addRelease(project.id, { ...f, milestoneId: f.milestoneId || null }); onCreated(); }}>Create v{nextVersion(state, project.id, f.kind)}</Button></>}
    >
      <Field label="Version" hint="Numbered automatically from the last release">
        {(id) => (
          <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
            <option value="minor">v{nextVersion(state, project.id, "minor")} · minor (new features)</option>
            <option value="patch">v{nextVersion(state, project.id, "patch")} · patch (fixes)</option>
            <option value="major">v{nextVersion(state, project.id, "major")} · major (breaking change)</option>
          </Select>
        )}
      </Field>
      <Field label="Name">{(id) => <Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Governance" />}</Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Target date">{() => <DateInput label="Target date" value={f.targetDate} onChange={(v) => setF({ ...f, targetDate: v })} />}</Field>
        <Field label="Milestone" optional>
          {(id) => (
            <Select id={id} value={f.milestoneId} onChange={(e) => setF({ ...f, milestoneId: e.target.value })}>
              <option value="">None</option>
              {state.milestones.filter((m) => m.projectId === project.id).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </Select>
          )}
        </Field>
      </div>
    </Modal>
  );
}
