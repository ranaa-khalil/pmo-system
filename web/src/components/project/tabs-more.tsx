"use client";

import { useEffect, useState } from "react";
import { Download, GitBranch, Plus, RefreshCw, Trash2, Unplug, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { formatDate, formatDateTime, relative, todayISO } from "@/lib/dates";
import { byId, canContribute, canManage, milestoneState, projectAccess, raidScore, selfApprovalRoles, workload, type Access } from "@/lib/selectors";
import { ITEM_PHASES, PROBABILITIES, RACI_DUTY, RACI_ROLES, RAID_TYPES, SEVERITIES, type Environment, type ItemPhase, type Project, type ProjectRole, type RaidEntry, type Stakeholder } from "@/lib/types";
import { Avatar, Button, Checkbox, Chip, ConfirmButton, cx, DateInput, EmptyState, Field, Hint, IconButton, InlineSelect, Input, Modal, SectionTitle, Select, StatusTag, Switch, Tag, Textarea } from "../ui";
import { downloadCsv } from "./backlog";

/* ── Roadmap (milestones) ─────────────────────── */

export function RoadmapTab({ project }: { project: Project }) {
  const { state, actions } = useStore();
  const today = todayISO();
  const list = state.milestones.filter((m) => m.projectId === project.id).sort((a, b) => a.date.localeCompare(b.date));
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-2">
        <form
          className="flex flex-1 flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            actions.addMilestone({ projectId: project.id, title: title.trim(), date });
            setTitle("");
          }}
        >
          <Field label="New milestone">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Governance live" className="w-64" />}</Field>
          <Field label="Date">{() => <DateInput label="Date" value={date} onChange={setDate} className="w-44" />}</Field>
          <Button type="submit" variant="primary" disabled={!title.trim()}><Plus size={14} /> Add</Button>
        </form>
        <Button variant="ghost" size="sm" onClick={() => downloadCsv(`${project.name} roadmap.csv`, [["Milestone", "Date", "State", "Releases"], ...list.map((m) => [m.title, m.date, milestoneState(m, today), state.releases.filter((r) => r.milestoneId === m.id).map((r) => `v${r.version}`).join(" ")])])}>
          <Download size={13} /> CSV
        </Button>
      </div>
      {list.length === 0 ? (
        <EmptyState title="No milestones yet" body="Milestones carry the plan: a KPI target with a date. They appear on the cross-project roadmap." />
      ) : (
        <ol className="relative flex flex-col border-l border-line pl-6">
          {list.map((m) => {
            const st = milestoneState(m, today);
            const rels = state.releases.filter((r) => r.milestoneId === m.id);
            return (
              <li key={m.id} className="group relative pb-6 last:pb-0">
                <span className={cx("absolute -left-[31px] top-1 size-3 rotate-45 ring-4 ring-bg", st === "Done" ? "bg-faint" : st === "Missed" ? "bg-fill-red" : st === "Due soon" ? "bg-fill-yellow" : "bg-fill-green")} />
                <div className="flex flex-wrap items-center gap-3">
                  <Checkbox checked={m.done} onChange={() => actions.updateMilestone(m.id, { done: !m.done })} label={`Mark ${m.title} done`} />
                  <span className={cx("text-[15px] font-medium", m.done && "text-muted line-through")}>{m.title}</span>
                  <StatusTag status={st} />
                  <span className="flex-1" />
                  <IconButton label={`Delete ${m.title}`} className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.deleteMilestone(m.id)}><Trash2 size={14} /></IconButton>
                </div>
                <div className="ml-[30px] mt-1 text-[13px] text-muted">
                  {formatDate(m.date)} · {relative(m.date, today)}
                  {rels.length > 0 && <> · releases {rels.map((r) => `v${r.version} (${r.phase})`).join(", ")}</>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p className="text-[13px] text-muted">A milestone past its date shows as Missed until you tick it done.</p>
    </div>
  );
}

/* ── RAID with heatmap ───────────────────────── */

export function RaidTab({ project }: { project: Project }) {
  const { state, actions } = useStore();
  const all = state.raid.filter((r) => r.projectId === project.id);
  const [type, setType] = useState<"all" | RaidEntry["type"]>("all");
  const [cell, setCell] = useState<{ s: string; p: string } | null>(null);
  const [hideClosed, setHideClosed] = useState(true);
  const [open, setOpen] = useState(false);
  const blank = (): Omit<RaidEntry, "id" | "status"> => ({ projectId: project.id, type: "Risk", title: "", severity: "Medium", probability: "Possible", ownerId: state.currentUserId, mitigation: "" });
  const [f, setF] = useState(blank);
  const [dec, setDec] = useState<{ id: string; question: string; ownerId: string | null; due: string } | null>(null);
  const shown = all.filter((r) => (type === "all" || r.type === type) && (!hideClosed || r.status !== "Closed") && (!cell || (r.severity === cell.s && r.probability === cell.p)));
  const openOnes = all.filter((r) => r.status !== "Closed");

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chip on={type === "all"} onClick={() => setType("all")}>All {all.length}</Chip>
            {RAID_TYPES.map((t) => <Chip key={t} on={type === t} onClick={() => setType(t)}>{t}s {all.filter((r) => r.type === t).length}</Chip>)}
            <label className="ml-2 flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} className="accent-[var(--accent)]" /> Hide closed</label>
            <Hint term="raid" />
            <span className="flex-1" />
            <Button onClick={() => { setF(blank()); setOpen(true); }}><Plus size={14} /> Log entry</Button>
          </div>
          {cell && <div className="text-[13px] text-muted">Showing {cell.s} severity × {cell.p} · <button type="button" className="text-link hover:underline" onClick={() => setCell(null)}>Clear</button></div>}
          {shown.length === 0 ? (
            all.length ? (
              <EmptyState title="Nothing matches these filters" body="Try another type, or show closed entries." action={<Button onClick={() => { setType("all"); setCell(null); setHideClosed(false); }}>Clear filters</Button>} />
            ) : (
              <EmptyState title="Nothing logged here" body="Log risks, assumptions, issues and dependencies so they show up in reviews and stakeholder reports." />
            )
          ) : (
            <ul className="stagger flex flex-col gap-2">
              {shown.map((r) => {
                const u = byId(state.users, r.ownerId);
                return (
                  <li key={r.id} className="rounded-lg border border-line p-3.5">
                    <div className="flex flex-wrap items-start gap-2">
                      <StatusTag status={r.type} />
                      <span className="min-w-[200px] flex-1 text-sm font-medium">{r.title}</span>
                      <InlineSelect aria-label="Status" value={r.status} onChange={(e) => actions.updateRaid(r.id, { status: e.target.value as RaidEntry["status"] })} className="text-[13px]">
                        <option>Open</option><option>Mitigating</option><option>Closed</option>
                      </InlineSelect>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span>Severity <StatusTag status={r.severity === "Critical" ? "Critical" : r.severity} className="h-5 px-1.5 text-[11px]" /></span>
                      <span>Probability: {r.probability}</span>
                      {u && <span className="flex items-center gap-1"><Avatar name={u.name} tone={u.tone} size={16} />{u.name}</span>}
                    </div>
                    {r.decision ? (
                      <div className={cx("mt-2 flex flex-wrap items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px]", r.status !== "Closed" && r.decision.due < todayISO() ? "bg-tone-red-bg" : "bg-callout")}>
                        <span className="font-medium">Decision needed:</span>
                        <span className="min-w-0 flex-1">{r.decision.question}</span>
                        <span className="text-xs text-muted">{byId(state.users, r.decision.ownerId)?.name ?? "Project lead"} · due {formatDate(r.decision.due)}{r.status !== "Closed" && r.decision.due < todayISO() ? " · overdue" : ""}</span>
                        <button type="button" className="text-xs text-link hover:underline" onClick={() => setDec({ id: r.id, question: r.decision!.question, ownerId: r.decision!.ownerId, due: r.decision!.due })}>Edit</button>
                        <button type="button" className="text-xs text-muted hover:underline" onClick={() => actions.updateRaid(r.id, { decision: null })}>Decided</button>
                      </div>
                    ) : (
                      r.status !== "Closed" && <button type="button" className="mt-1.5 text-xs text-link hover:underline" onClick={() => setDec({ id: r.id, question: "", ownerId: null, due: todayISO() })}>+ Needs a decision</button>
                    )}
                    <input
                      aria-label="Mitigation"
                      defaultValue={r.mitigation}
                      placeholder="Mitigation or resolution…"
                      onBlur={(e) => e.target.value !== r.mitigation && actions.updateRaid(r.id, { mitigation: e.target.value })}
                      className="mt-2 w-full rounded bg-transparent px-1 py-1 text-[13px] outline-none hover:bg-hover focus:bg-hover"
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold">Heatmap <span className="font-normal text-muted">· {openOnes.length} open</span></h3>
          <div className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] gap-1 text-[11px]">
            {[...SEVERITIES].reverse().map((s) => (
              <div key={s} className="contents">
                <div className="flex items-center text-muted">{s}</div>
                {PROBABILITIES.map((p) => {
                  const n = openOnes.filter((r) => r.severity === s && r.probability === p).length;
                  const score = raidScore(s, p);
                  const bg = !n ? "bg-hover" : score >= 12 ? "bg-tone-red-bg text-tone-red" : score >= 6 ? "bg-tone-orange-bg text-tone-orange" : "bg-tone-gray-bg text-tone-gray";
                  const on = cell?.s === s && cell?.p === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      aria-label={`${s} severity, ${p}: ${n}`}
                      onClick={() => setCell(on ? null : { s, p })}
                      className={cx("press flex aspect-square items-center justify-center rounded text-xs font-semibold", bg, on && "ring-2 ring-text ring-offset-1 ring-offset-bg")}
                    >
                      {n || ""}
                    </button>
                  );
                })}
              </div>
            ))}
            <div />
            {PROBABILITIES.map((p) => <div key={p} className="truncate text-center text-muted" title={p}>{p.split(" ")[0]}</div>)}
          </div>
          <p className="text-xs text-muted">Severity up, probability across. Click a cell to filter.</p>
        </div>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Log a RAID entry" footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={!f.title.trim()} onClick={() => { actions.addRaid({ ...f, title: f.title.trim() }); setOpen(false); }}>Log entry</Button></>}>
        <Field label="Title">{(id) => <Input id={id} autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Type">{(id) => <Select id={id} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as RaidEntry["type"] })}>{RAID_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Owner">{(id) => <Select id={id} value={f.ownerId ?? ""} onChange={(e) => setF({ ...f, ownerId: e.target.value || null })}>{state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
          <Field label="Severity">{(id) => <Select id={id} value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as RaidEntry["severity"] })}>{SEVERITIES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Probability">{(id) => <Select id={id} value={f.probability} onChange={(e) => setF({ ...f, probability: e.target.value as RaidEntry["probability"] })}>{PROBABILITIES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
        </div>
        <Field label="Mitigation" optional>{(id) => <Textarea id={id} value={f.mitigation} onChange={(e) => setF({ ...f, mitigation: e.target.value })} className="min-h-[60px]" />}</Field>
      </Modal>
      <Modal open={!!dec} onClose={() => setDec(null)} title="Decision needed" footer={<><Button onClick={() => setDec(null)}>Cancel</Button><Button variant="primary" disabled={!dec?.question.trim()} onClick={() => { if (dec) actions.updateRaid(dec.id, { decision: { question: dec.question.trim(), ownerId: dec.ownerId, due: dec.due } }); setDec(null); }}>Save</Button></>}>
        {dec && (
          <>
            <Field label="What needs deciding">{(id) => <Input id={id} autoFocus value={dec.question} onChange={(e) => setDec({ ...dec, question: e.target.value })} placeholder="e.g. Ship read-only, or wait for approval?" />}</Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Decision owner" hint="Defaults to the project lead">{(id) => <Select id={id} value={dec.ownerId ?? ""} onChange={(e) => setDec({ ...dec, ownerId: e.target.value || null })}><option value="">Project lead</option>{state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
              <Field label="Decide by">{(id) => <Input id={id} type="date" value={dec.due} onChange={(e) => e.target.value && setDec({ ...dec, due: e.target.value })} />}</Field>
            </div>
            <p className="text-[13px] text-muted">Overdue decisions show up in the Portfolio Exceptions report with their owner.</p>
          </>
        )}
      </Modal>
    </div>
  );
}

/* ── People: gate roles, team, external stakeholders ── */

export function PeopleTab({ project }: { project: Project }) {
  const { state, fullState, actions, toast } = useStore();
  const self = selfApprovalRoles(project);
  const myAccess = projectAccess(fullState, state.currentUserId, project);
  const manager = canManage(myAccess);
  const isAdmin = myAccess === "Company Admin";
  // Everyone who can open this project, with their role on it.
  const team = fullState.users
    .filter((u) => u.role !== "Client" && u.active)
    .map((u) => ({ u, a: projectAccess(fullState, u.id, project) }))
    .filter((x) => x.a && (x.a !== "Company Admin" || Object.values(project.roles).includes(x.u.id) || project.leadId === x.u.id)) as { u: (typeof fullState.users)[number]; a: Access }[];
  // Only people who can work on the project can hold a gate role.
  const eligible = team.filter((x) => canContribute(x.a)).map((x) => x.u);
  const candidates = fullState.users.filter((u) => u.active && u.role !== "Client" && u.role !== "Company Admin" && !projectAccess(fullState, u.id, project) && (isAdmin || u.role === "Team Member" || u.role === "Observer"));
  const [addId, setAddId] = useState("");
  const [addRole, setAddRole] = useState<ProjectRole>("Team Member");
  const setMember = (uid: string, r: ProjectRole | null) => { const e = actions.setProjectMember(project.id, uid, r); if (e) toast(e, { tone: "error" }); };
  const ext = state.stakeholders.filter((s) => s.projectId === project.id);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState<Omit<Stakeholder, "id" | "projectId">>({ name: "", company: "", role: "", raci: "Consulted", email: "" });

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <SectionTitle hint={<span className="inline-flex items-center gap-1">{RACI_ROLES.filter((r) => project.roles[r]).length} of {RACI_ROLES.length} assigned <Hint term="gate-keeper" /></span>}>Gate roles</SectionTitle>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {RACI_ROLES.map((r) => (
            <li key={r} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-[200px] flex-1">
                <div className="text-sm font-medium">{r}</div>
                <div className="text-xs text-muted">{RACI_DUTY[r]}</div>
              </div>
              {self.includes(r) && <Tag tone="orange">Self-approval</Tag>}
              {!project.roles[r] && <Tag tone="red">Needed for gates</Tag>}
              <Select aria-label={`${r} for ${project.name}`} disabled={!manager} value={project.roles[r] ?? ""} onChange={(e) => actions.assignRole(project.id, r, e.target.value || null)} className="h-8 w-52 text-[13px]">
                <option value="">Unassigned</option>
                {eligible.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                {project.roles[r] && !eligible.some((u) => u.id === project.roles[r]) && <option value={project.roles[r]!}>{byId(fullState.users, project.roles[r])?.name} (no access)</option>}
              </Select>
            </li>
          ))}
        </ul>
        <p className="text-[13px] text-muted">Each gate is approved by the person in its role, who must be on this project. No self-approval: whoever asked for an approval can&apos;t give it, and the Tech Lead can&apos;t approve the Testing, Pre-Release or Released gates of their own build.</p>
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle hint={isAdmin ? "Company Admins can open every project" : manager ? "You can add existing Team Members and Observers" : "Who can open this project"}>Who has access</SectionTitle>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {team.map(({ u, a }) => {
            const roles = RACI_ROLES.filter((r) => project.roles[r] === u.id);
            const viaPortfolio = !project.members[u.id] && a === "Project Manager";
            const editable = manager && a !== "Company Admin" && !viaPortfolio && u.id !== state.currentUserId && (isAdmin || u.role === "Team Member" || u.role === "Observer");
            const here = workload(state, u.id).items.filter((i) => i.projectId === project.id).length;
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <Avatar name={u.name} tone={u.tone} size={30} />
                <div className="min-w-[180px] flex-1">
                  <div className="text-sm font-medium">{u.name}{project.leadId === u.id && <span className="ml-1.5 text-xs font-normal text-muted">· lead</span>}</div>
                  <div className="truncate text-xs text-muted">{roles.length ? `Gate roles: ${roles.join(", ")}` : u.title}{here ? ` · ${here} item${here === 1 ? "" : "s"} here` : ""}</div>
                </div>
                {editable ? (
                  <>
                    <Select aria-label={`${u.name}'s role on ${project.name}`} value={project.members[u.id]} onChange={(e) => setMember(u.id, e.target.value as ProjectRole)} className="h-8 w-40 text-[13px]">
                      {(isAdmin && u.role === "Project Manager" ? ["Project Manager", "Team Member", "Observer"] : u.role === "Observer" ? ["Observer"] : ["Team Member", "Observer"]).map((r) => <option key={r}>{r}</option>)}
                    </Select>
                    <IconButton label={`Remove ${u.name} from ${project.name}`} onClick={() => setMember(u.id, null)}><X size={14} /></IconButton>
                  </>
                ) : (
                  <Tag tone={a === "Company Admin" ? "purple" : a === "Project Manager" ? "blue" : a === "Observer" ? "gray" : "green"}>{viaPortfolio ? "Project Manager · client portfolio" : a}</Tag>
                )}
              </li>
            );
          })}
        </ul>
        {manager && (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!addId) return; setMember(addId, addRole); setAddId(""); }}>
            <Select aria-label="Add a person" value={addId} onChange={(e) => { setAddId(e.target.value); const u = byId(fullState.users, e.target.value); setAddRole(u?.role === "Observer" ? "Observer" : "Team Member"); }} className="w-56">
              <option value="">{candidates.length ? "Add a person…" : "Everyone eligible is already here"}</option>
              {candidates.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.role}</option>)}
            </Select>
            {addId && (
              <Select aria-label="Role on this project" value={addRole} onChange={(e) => setAddRole(e.target.value as ProjectRole)} className="w-40">
                {(byId(fullState.users, addId)?.role === "Observer" ? ["Observer"] : isAdmin && byId(fullState.users, addId)?.role === "Project Manager" ? ["Project Manager", "Team Member", "Observer"] : ["Team Member", "Observer"]).map((r) => <option key={r}>{r}</option>)}
              </Select>
            )}
            <Button type="submit" disabled={!addId}><Plus size={13} /> Add</Button>
            {!isAdmin && <span className="text-xs text-muted">New people and clients are added by a Company Admin in Users.</span>}
          </form>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle hint="People outside the workspace" right={<Button size="sm" onClick={() => setAdding(true)}><Plus size={13} /> Stakeholder</Button>}>External stakeholders</SectionTitle>
        {ext.length === 0 && !adding ? (
          <p className="text-[13px] text-muted">None yet. Add the client sponsor and anyone who must be consulted or kept informed.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {ext.map((s) => (
              <li key={s.id} className="group flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-[160px] flex-1 font-medium">{s.name}<span className="ml-1.5 font-normal text-muted">{s.role} · {s.company}</span></span>
                <a href={`mailto:${s.email}`} className="text-[13px] text-link hover:underline">{s.email}</a>
                <Tag tone={s.raci === "Consulted" ? "blue" : "gray"}>{s.raci}</Tag>
                <IconButton label={`Remove ${s.name}`} className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.deleteStakeholder(s.id)}><X size={14} /></IconButton>
              </li>
            ))}
          </ul>
        )}
        {adding && (
          <form className="anim-enter grid grid-cols-1 gap-2 rounded-lg border border-line p-3 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); if (!f.name.trim()) return; actions.addStakeholder({ ...f, projectId: project.id }); setF({ name: "", company: "", role: "", raci: "Consulted", email: "" }); setAdding(false); }}>
            <Input aria-label="Name" autoFocus placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <Input aria-label="Company" placeholder="Company" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} />
            <Input aria-label="Role" placeholder="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
            <Input aria-label="Email" type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <div className="flex gap-2">
              <Select aria-label="RACI" value={f.raci} onChange={(e) => setF({ ...f, raci: e.target.value as Stakeholder["raci"] })}><option>Consulted</option><option>Informed</option></Select>
              <Button type="submit" variant="primary">Add</Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

/* ── Setup: details, GitHub, environments ────── */

export function SetupTab({ project }: { project: Project }) {
  const { state, actions } = useStore();
  const [f, setF] = useState(project);
  useEffect(() => {
    setF(project);
  }, [project]);
  const [env, setEnv] = useState<Omit<Environment, "id">>({ name: "", url: "", status: "Healthy" });
  const dirty = JSON.stringify({ ...f, environments: 0, resources: 0 }) !== JSON.stringify({ ...project, environments: 0, resources: 0 });
  const work = state.items.filter((i) => i.projectId === project.id && i.type !== "Epic");
  const synced = work.filter((i) => i.github).length;
  const exportIdx = project.github.exportPhase ? ITEM_PHASES.indexOf(project.github.exportPhase) : 99;
  const pending = work.filter((i) => !i.github && ITEM_PHASES.indexOf(i.phase) >= exportIdx).length;
  const gh = f.github;

  return (
    <div className="flex max-w-3xl flex-col gap-9">
      <ClientSharing project={project} />

      <section className="flex flex-col gap-4">
        <SectionTitle>Details</SectionTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Status">{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Project["status"] })}>{["Active", "On hold", "Completed"].map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
          <Field label="Client">{(id) => <Select id={id} value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}>{state.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <Field label="Lead">{(id) => <Select id={id} value={f.leadId} onChange={(e) => setF({ ...f, leadId: e.target.value })}>{state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
        </div>
        <Field label="Description">{(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className="min-h-[60px]" />}</Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Department" optional hint="Used to group projects into portfolios">{(id) => <Input id={id} list="opt-dept" value={f.department ?? ""} onChange={(e) => setF({ ...f, department: e.target.value })} />}</Field>
          <Field label="Programme" optional>{(id) => <Input id={id} list="opt-prog" value={f.programme ?? ""} onChange={(e) => setF({ ...f, programme: e.target.value })} />}</Field>
          <Field label="Project type" optional>{(id) => <Input id={id} list="opt-type" value={f.type ?? ""} onChange={(e) => setF({ ...f, type: e.target.value })} />}</Field>
          <Field label="Tags" optional hint="Comma separated">{(id) => <Input id={id} value={(f.tags ?? []).join(", ")} onChange={(e) => setF({ ...f, tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />}</Field>
        </div>
        <datalist id="opt-dept">{[...new Set(state.projects.map((p) => p.department).filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="opt-prog">{[...new Set(state.projects.map((p) => p.programme).filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="opt-type">{[...new Set(state.projects.map((p) => p.type).filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle
          hint="Engineers keep working in GitHub; this project stays the PMO layer"
          right={project.github.connected ? <Tag tone="green">Connected</Tag> : <Tag tone="gray">Not connected</Tag>}
        >
          GitHub
        </SectionTitle>
        {!state.integrations.github.connected && <p className="rounded-md bg-tone-yellow-bg px-3 py-2 text-[13px] text-tone-yellow">The workspace isn&apos;t connected to GitHub. An admin connects it once in Settings → Integrations.</p>}
        <div className="flex items-center gap-3 rounded-lg border border-line px-4 py-3">
          <GitBranch size={18} className="text-muted" />
          <div className="flex-1 text-sm">Sync this project with a repository</div>
          <Switch checked={gh.connected} onChange={(v) => setF({ ...f, github: { ...gh, connected: v } })} label="Connect repository" disabled={!state.integrations.github.connected} />
        </div>
        {gh.connected && (
          <div className="anim-enter flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Repository" hint="owner/name">{(id) => <Input id={id} value={gh.repo} placeholder={`${state.integrations.github.account}/repository`} onChange={(e) => setF({ ...f, github: { ...gh, repo: e.target.value.trim() } })} />}</Field>
              <Field label="Project board">{(id) => <Input id={id} value={gh.board} onChange={(e) => setF({ ...f, github: { ...gh, board: e.target.value } })} />}</Field>
              <Field label="Create issues when an item reaches" hint="Items before this phase stay in Obelion only">
                {(id) => (
                  <Select id={id} value={gh.exportPhase ?? ""} onChange={(e) => setF({ ...f, github: { ...gh, exportPhase: (e.target.value || null) as ItemPhase | null } })}>
                    <option value="">Only when exported manually</option>
                    {ITEM_PHASES.map((p) => <option key={p}>{p}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Item code prefix">{(id) => <Input id={id} value={gh.prefix} onChange={(e) => setF({ ...f, github: { ...gh, prefix: e.target.value.toUpperCase() } })} />}</Field>
              <Field label="Default labels" hint="Comma separated">{(id) => <Input id={id} value={gh.labels} onChange={(e) => setF({ ...f, github: { ...gh, labels: e.target.value } })} />}</Field>
              <label className="flex items-center gap-3 self-end pb-1.5 text-sm">
                <Switch checked={gh.includeAcceptance} onChange={(v) => setF({ ...f, github: { ...gh, includeAcceptance: v } })} label="Include acceptance criteria" />
                Put acceptance criteria in the issue body
              </label>
            </div>
            {project.github.connected && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg bg-callout px-4 py-3 text-[13px]">
                <span className="tabular-nums"><strong className="font-semibold">{synced}</strong> of {work.length} items linked to issues</span>
                <span className="tabular-nums text-muted">{pending} waiting to export</span>
                <span className="text-muted">Last sync {project.github.lastSync ? formatDateTime(project.github.lastSync) : "never"}</span>
                <span className="flex-1" />
                <Button size="sm" onClick={() => actions.syncGithub(project.id)}><RefreshCw size={13} /> Sync now</Button>
                <ConfirmButton size="sm" variant="ghost" danger title={`Disconnect ${project.github.repo}?`} body="Items keep their issue numbers, but nothing syncs and no new issues are created until you reconnect. The repository itself isn't touched." confirm="Disconnect" onConfirm={() => actions.updateProject(project.id, { github: { ...project.github, connected: false } })}><Unplug size={13} /> Disconnect</ConfirmButton>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="sticky bottom-4 z-10 flex gap-2">
        <Button variant="primary" disabled={!dirty || (gh.connected && !/^[\w.-]+\/[\w.-]+$/.test(gh.repo))} onClick={() => actions.updateProject(project.id, { name: f.name, status: f.status, clientId: f.clientId, leadId: f.leadId, description: f.description, github: f.github })}>Save changes</Button>
        <Button disabled={!dirty} onClick={() => setF(project)}>Discard</Button>
      </div>

      <section className="flex flex-col gap-4">
        <SectionTitle hint="Shown under Resources on the overview">Environments</SectionTitle>
        {project.environments.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {project.environments.map((e) => (
              <li key={e.id} className="group flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="w-28 font-medium">{e.name}</span>
                <a href={e.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-link hover:underline">{e.url}</a>
                <InlineSelect aria-label="Health" value={e.status} onChange={(ev) => actions.updateProject(project.id, { environments: project.environments.map((x) => (x.id === e.id ? { ...x, status: ev.target.value as Environment["status"] } : x)) }, true)}>
                  <option>Healthy</option><option>Degraded</option><option>Down</option>
                </InlineSelect>
                <IconButton label={`Remove ${e.name}`} className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.updateProject(project.id, { environments: project.environments.filter((x) => x.id !== e.id) }, true)}><Trash2 size={14} /></IconButton>
              </li>
            ))}
          </ul>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!env.name.trim()) return; actions.updateProject(project.id, { environments: [...project.environments, { ...env, id: `e-${Date.now()}` }] }, true); setEnv({ name: "", url: "", status: "Healthy" }); }}>
          <Field label="Name">{(id) => <Input id={id} value={env.name} onChange={(e) => setEnv({ ...env, name: e.target.value })} placeholder="Staging" className="w-36" />}</Field>
          <Field label="URL">{(id) => <Input id={id} type="url" value={env.url} onChange={(e) => setEnv({ ...env, url: e.target.value })} placeholder="https://" className="w-72" />}</Field>
          <Button type="submit" disabled={!env.name.trim()}><Plus size={14} /> Add</Button>
        </form>
        {project.environments.length > 0 && (
          <Field label="Client tests releases in" hint="Shown to the client as “Open UAT environment” when a release is waiting for their approval. A release can use its own link instead.">
            {(id) => (
              <Select id={id} value={project.uatEnvId ?? ""} onChange={(e) => actions.updateProject(project.id, { uatEnvId: e.target.value || undefined }, true)} className="w-72">
                <option value="">Not set</option>
                {project.environments.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.url}</option>)}
              </Select>
            )}
          </Field>
        )}
      </section>
    </div>
  );
}

/** What the client sees of this project in their portal. Default: nothing until published. */
function ClientSharing({ project }: { project: Project }) {
  const { state, fullState, actions } = useStore();
  const client = byId(state.clients, project.clientId);
  const clientUsers = fullState.users.filter((u) => u.role === "Client" && u.active && project.members[u.id] === "Client");
  const rels = state.releases.filter((r) => r.projectId === project.id).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const ms = state.milestones.filter((m) => m.projectId === project.id).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle hint={clientUsers.length ? `Seen by ${clientUsers.map((u) => u.name).join(", ")} in the client portal` : `No client user on this project yet${client ? ` · a Company Admin adds them in Users` : ""}`}>Shared with the client</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <ul className="divide-y divide-line rounded-lg border border-line">
          <li className="px-3 py-2 text-xs font-medium text-muted">Releases</li>
          {rels.map((r) => (
            <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate">v{r.version} {r.name} <span className="text-muted">· {r.phase}</span></span>
              {r.phase === "UAT" && !r.published && <span className="text-xs text-muted">shown for approval</span>}
              <Switch label={`Show v${r.version} to the client`} checked={!!r.published} onChange={(v) => actions.setPublished("release", r.id, v)} />
            </li>
          ))}
          {rels.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">No releases yet.</li>}
        </ul>
        <ul className="divide-y divide-line rounded-lg border border-line">
          <li className="px-3 py-2 text-xs font-medium text-muted">Milestones</li>
          {ms.map((m) => (
            <li key={m.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{m.title} <span className="text-muted">· {m.done ? "done" : m.date}</span></span>
              <Switch label={`Show ${m.title} to the client`} checked={!!m.published} onChange={(v) => actions.setPublished("milestone", m.id, v)} />
            </li>
          ))}
          {ms.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">No milestones yet.</li>}
        </ul>
      </div>
      <p className="text-xs text-muted">Unpublished items stay internal. A release waiting for the client&apos;s approval is always shown to them. Publishing and unpublishing are recorded in the activity log.</p>
    </section>
  );
}
