"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight, Sparkles, X, Zap } from "lucide-react";
import { Page, useShell } from "@/components/shell";
import { Avatar, Button, ConfirmButton, cx, EmptyState, Hint, IconButton, PriorityIcon, Progress, ProjectIcon, SectionTitle, Segmented, Select, StatusTag, Tabs, Tag, TypeIcon } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { briefingLines } from "@/lib/copilot";
import { formatDateTime, monthShort, parseISO, relative, todayISO } from "@/lib/dates";
import { byId, driftRadar, fmtKpi, kpiGapLabel, kpiOnTarget, kpiProgress, milestoneState, needsYou, rolesHeldBy, selfApprovalRoles, type NeedKind } from "@/lib/selectors";
import { ITEM_TYPES, RACI_ROLES, type ItemType } from "@/lib/types";

type Filter = "all" | NeedKind;

export default function HomePage() {
  const { state, actions } = useStore();
  const me = useMe();
  const { openCopilot } = useShell();
  const today = todayISO();
  const [filter, setFilter] = useState<Filter>("all");
  const [showAll, setShowAll] = useState(false);
  const [briefOpen, setBriefOpen] = useState(true);

  const needs = useMemo(() => needsYou(state, me.id, today), [state, me.id, today]);
  const count = (k: NeedKind) => needs.filter((n) => n.kind === k).length;
  const filtered = filter === "all" ? needs : needs.filter((n) => n.kind === filter);
  const visible = showAll ? filtered : filtered.slice(0, 7);
  const myProjects = state.projects.filter((p) => p.leadId === me.id || RACI_ROLES.some((r) => p.roles[r] === me.id));
  const sod = myProjects.map((p) => ({ p, held: rolesHeldBy(p, me.id), self: selfApprovalRoles(p) })).filter((x) => x.self.length && x.p.roles["Tech Lead"] === me.id);
  const drift = driftRadar(state, today).filter((d) => myProjects.some((p) => p.id === d.release.projectId)).slice(0, 4);
  const kpisOff = state.kpis.filter((k) => myProjects.some((p) => p.id === k.projectId) && !kpiOnTarget(k));
  const milestones = state.milestones.filter((m) => myProjects.some((p) => p.id === m.projectId) && !m.done).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  const brief = useMemo(() => briefingLines(state, me.id), [state, me.id]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const longDate = parseISO(today).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const tone = (k: NeedKind) => (k === "Approval" ? "purple" : k === "Demo" ? "blue" : k === "Blocked" ? "red" : "orange");

  return (
    <Page crumbs={[{ label: "Home" }]}>
      <div>
        <div className="mb-1.5 text-[13px] text-muted">{longDate}</div>
        <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em] sm:text-[34px]">{greeting}, {me.name.split(" ")[0]}</h1>
        <p className="mt-1.5 text-[15px] text-muted">
          {needs.length === 0 ? "You're clear. Nothing needs you right now." : `${needs.length} things need you: ${count("Approval")} ${count("Approval") === 1 ? "approval" : "approvals"}${count("Demo") ? `, ${count("Demo")} demo request${count("Demo") === 1 ? "" : "s"}` : ""}, ${count("Blocked")} blocked, ${count("Overdue")} overdue.`}
        </p>
      </div>

      <QuickCapture />

      <GettingStarted />

      <section className="rounded-lg bg-callout">
        <button type="button" onClick={() => setBriefOpen((o) => !o)} aria-expanded={briefOpen} className="flex w-full items-center gap-2 px-4 py-3 text-left">
          <Sparkles size={15} className="text-muted" />
          <span className="flex-1 text-sm font-semibold">Your briefing</span>
          <span className="hidden text-xs text-muted sm:inline">from live data · {formatDateTime(new Date().toISOString())}</span>
          <ChevronDown size={15} className={cx("text-muted transition-transform duration-200", !briefOpen && "-rotate-90")} />
        </button>
        <div className={cx("grid transition-[grid-template-rows] duration-200 ease-out", briefOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div className="overflow-hidden">
            <ul className="flex flex-col px-2 pb-2">
              {brief.map((l) => (
                <li key={l.label}>
                  <Link href={l.href} className="group flex items-start gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-hover sm:items-center">
                    <Tag tone={l.tone} className="w-[64px] justify-center">{l.label}</Tag>
                    <span className="min-w-0 flex-1 sm:truncate">{l.text}</span>
                    <ChevronRight size={14} className="text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex justify-end px-4 pb-3">
              <Button size="sm" variant="ghost" onClick={() => openCopilot(null)}>Ask Copilot a follow-up <ArrowRight size={13} /></Button>
            </div>
          </div>
        </div>
      </section>

      {sod.length > 0 && (
        <p className="-mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] text-muted">
          <AlertTriangle size={14} className="text-tone-orange" />
          You approve your own work on {sod.map(({ p }) => p.name).join(", ")}.
          <Hint term="sod" />
          <Link href={`/projects/${sod[0]!.p.id}?tab=people`} className="font-medium text-link hover:underline">Assign roles</Link>
        </p>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-x-4 border-b border-line">
          <h2 className="flex items-center gap-1 pb-2.5 text-lg font-semibold">Needs you <Hint text="Approvals waiting on your gate role, blocked items and overdue work, across every project you're part of. The red number in the sidebar is this list." /></h2>
          <Tabs<Filter>
            label="Filter"
            size="sm"
            className="border-b-0"
            value={filter}
            onChange={(v) => { setFilter(v); setShowAll(false); }}
            tabs={[{ id: "all", label: "All", count: needs.length }, { id: "Approval", label: "Approvals", count: count("Approval") }, ...(count("Demo") ? [{ id: "Demo" as const, label: "Demos", count: count("Demo") }] : []), { id: "Blocked", label: "Blocked", count: count("Blocked") }, { id: "Overdue", label: "Overdue", count: count("Overdue") }]}
          />
        </div>
        {filtered.length === 0 ? (
          <EmptyState icon={<CheckCircle2 size={22} />} title="All clear" body="Approvals, blocked items and overdue work from all your projects land here." />
        ) : (
          <ul className="stagger flex flex-col">
            {visible.map((n) => {
              const p = byId(state.projects, n.projectId);
              return (
                <li key={n.key} className="group flex flex-col items-stretch gap-2 border-b border-line py-3 last:border-b-0 sm:flex-row sm:items-center sm:gap-3 sm:py-2.5">
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                    <Tag tone={tone(n.kind)} className="w-[74px] shrink-0 justify-center">{n.kind}</Tag>
                    <Link href={n.href} className="min-w-0 flex-1">
                      <span className="block text-sm font-medium group-hover:underline">{n.title}</span>
                      <span className="flex items-center gap-1.5 text-xs text-muted">
                        {p && <ProjectIcon letter={p.letter} tone={p.tone} size={14} />}
                        <span className="min-w-0">{p?.name} · {n.subtitle}</span>
                      </span>
                    </Link>
                  </div>
                  <div className="flex items-center justify-between gap-3 pl-[86px] sm:justify-end sm:pl-0">
                    <span className={cx("text-[13px] tabular-nums sm:w-36 sm:text-right", n.kind === "Approval" ? "text-tone-red" : "text-muted")}>{n.since}</span>
                    {n.releaseId && n.ready ? (
                      <ConfirmButton size="sm" variant="primary" title={`Approve ${n.title}?`} body="Every readiness check has passed. Your approval is recorded as a decision with today's date and can be superseded later, but not edited." confirm="Approve" onConfirm={() => actions.approveGate(n.releaseId!)}>Approve</ConfirmButton>
                    ) : (
                      <Link href={n.href} className="press inline-flex h-7 items-center rounded-md border border-line px-2.5 text-xs font-medium hover:bg-hover">{n.kind === "Approval" || n.kind === "Demo" ? "Review" : "Open"}</Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {filtered.length > 7 && (
          <Button variant="ghost" className="self-start" onClick={() => setShowAll((s) => !s)}>{showAll ? "Show fewer" : `Show all ${filtered.length}`}</Button>
        )}
      </section>

      {drift.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionTitle hint={<span className="inline-flex items-center gap-1">Late releases and the reason <Hint term="drift" /></span>}>Drift radar</SectionTitle>
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {drift.map((d) => {
              const p = byId(state.projects, d.release.projectId)!;
              return (
                <li key={d.release.id}>
                  <Link href={`/projects/${p.id}?tab=releases&release=${d.release.id}`} className="lift flex flex-col gap-1.5 rounded-lg border border-line p-3.5 hover:border-faint">
                    <span className="flex items-center gap-2 text-sm">
                      <ProjectIcon letter={p.letter} tone={p.tone} size={18} />
                      <span className="font-medium">{p.name} v{d.release.version}</span>
                      <span className="flex-1" />
                      <Tag tone="red">{d.days} days late</Tag>
                    </span>
                    <span className="text-[13px] text-muted">Cause: {d.cause}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <section className="flex flex-col gap-3">
          <SectionTitle>KPIs off target</SectionTitle>
          {kpisOff.length === 0 ? <p className="text-sm text-muted">Every KPI in your projects is on target.</p> : (
            <ul className="flex flex-col gap-4 pt-1">
              {kpisOff.map((k) => {
                const prog = kpiProgress(k);
                const t = prog < 0.5 ? "red" : "orange";
                return (
                  <li key={k.id} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <Link href={`/projects/${k.projectId}?tab=strategy`} className="text-sm font-medium hover:underline">{k.name}</Link>
                      <Tag tone={t}>{kpiGapLabel(k)}</Tag>
                    </div>
                    <div className="text-[13px] text-muted">{fmtKpi(k.current, k.unit)} now · target {fmtKpi(k.target, k.unit)} · {k.direction} is better</div>
                    <Progress value={prog} tone={t} label={`${k.name} progress`} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="flex flex-col gap-3">
          <SectionTitle right={<Link href="/roadmap" className="text-[13px] text-link hover:underline">Roadmap</Link>}>Milestones</SectionTitle>
          {milestones.length === 0 ? <p className="text-sm text-muted">No open milestones.</p> : (
            <ul>
              {milestones.map((m) => {
                const md = parseISO(m.date);
                return (
                  <li key={m.id} className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0">
                    <div className="w-11 shrink-0 text-center">
                      <div className="text-[11px] font-semibold uppercase text-muted">{monthShort(md.getMonth())}</div>
                      <div className="text-lg font-semibold tabular-nums">{md.getDate()}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{m.title}</div>
                      <div className="text-[13px] text-muted">{byId(state.projects, m.projectId)?.name} · {relative(m.date, today)}</div>
                    </div>
                    <StatusTag status={milestoneState(m, today)} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="flex flex-col gap-3">
        <SectionTitle>Recent activity</SectionTitle>
        <ul className="flex flex-col">
          {state.activity.slice(0, 6).map((a) => {
            const u = byId(state.users, a.actorId);
            const p = byId(state.projects, a.projectId);
            return (
              <li key={a.id} className="flex items-start gap-3 py-2 text-sm">
                <Avatar name={u?.name ?? a.actorId.replace(/^client:/, "")} tone={u?.tone ?? "orange"} size={22} />
                <div className="min-w-0 flex-1"><span className="font-medium">{u?.name ?? `${a.actorId.replace(/^client:/, "")} (client)`}</span> {a.text}{p && <span className="text-muted"> · {p.name}</span>}</div>
                <time className="shrink-0 text-xs text-muted" dateTime={a.at}>{formatDateTime(a.at)}</time>
              </li>
            );
          })}
        </ul>
      </section>
    </Page>
  );
}

/** Say it once: capture a work item or a task without leaving Home. Shows what it will create before you press Add. */
function parseCapture(t: string): { title: string; type: ItemType; priority: string } {
  const type: ItemType = /bug|fix|broken|error|crash/i.test(t) ? "Bug" : /^as an? /i.test(t) ? "Story" : /chore|update|upgrade|rename/i.test(t) ? "Chore" : "Feature";
  const priority = /urgent|asap|critical|blocker/i.test(t) ? "Critical" : /important|soon/i.test(t) ? "High" : "Medium";
  const title = t.replace(/\b(urgent|asap|critical|important|soon)\b/gi, "").replace(/[,\s]+$/, "").replace(/\s+/g, " ").trim();
  return { title: title.charAt(0).toUpperCase() + title.slice(1), type, priority };
}

function QuickCapture() {
  const { state, actions } = useStore();
  const me = useMe();
  const [kind, setKind] = useState<"item" | "task">("item");
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState(state.projects[0]?.id ?? "");
  const [typeOverride, setTypeOverride] = useState<ItemType | null>(null);
  const parsed = text.trim() ? parseCapture(text.trim()) : null;
  const type = typeOverride ?? parsed?.type ?? "Feature";

  const save = () => {
    if (!parsed?.title) return;
    if (kind === "item") {
      actions.addItem({ projectId, title: parsed.title, type, priority: parsed.priority as never });
      actions.useAi(1);
    } else actions.addTask({ title: text.trim(), projectId, assigneeId: me.id, status: "Pending", priority: parsed.priority as never, due: todayISO() });
    setText("");
    setTypeOverride(null);
  };

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-line p-2.5 transition-colors focus-within:border-faint">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Zap size={16} className="ml-1 text-faint" />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "item" ? "Capture work — “add bulk import for transcripts, urgent”" : "A task for you — “chase NITC for security review”"} aria-label="Quick capture" className="h-9 min-w-[200px] flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
        <Segmented label="Capture as" value={kind} onChange={setKind} options={[{ id: "item", label: "Work item" }, { id: "task", label: "My task" }]} />
        <Select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-8 w-44 text-[13px]">
          {state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <Button type="submit" variant="primary" disabled={!parsed?.title} title={!parsed?.title ? "Type something to capture" : undefined}>Add</Button>
      </form>
      {parsed?.title && (
        <div className="anim-fade ml-7 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
          <span>Will add</span>
          {kind === "item" ? (
            <>
              <span className="inline-flex items-center gap-1 font-medium text-text"><TypeIcon type={type} /> {parsed.title}</span>
              <span>as a</span>
              <Select aria-label="Type" value={type} onChange={(e) => setTypeOverride(e.target.value as ItemType)} className="h-6 w-auto py-0 text-[13px]">
                {ITEM_TYPES.filter((t) => t !== "Epic").map((t) => <option key={t}>{t}</option>)}
              </Select>
              <PriorityIcon priority={parsed.priority} showLabel />
              <span>to {byId(state.projects, projectId)?.name} · Requirements</span>
            </>
          ) : (
            <span><span className="font-medium text-text">{text.trim()}</span> to your tasks, due today</span>
          )}
          <span className="ml-auto text-xs text-faint">Enter ↵</span>
        </div>
      )}
    </section>
  );
}

/** First-run checklist: the four steps that make the PMO chain work. Dismissible. */
const GS_KEY = "obelion-pmo:getting-started";
function GettingStarted() {
  const { state } = useStore();
  const { newProject } = useShell();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(GS_KEY) === "done");
    } catch {
      setHidden(false);
    }
  }, []);
  const first = state.projects[0];
  const steps = [
    { label: "Create a project", done: state.projects.length > 0, action: <button type="button" onClick={newProject} className="text-link hover:underline">New project</button> },
    { label: "Give each gate role to a different person", done: state.projects.some((p) => new Set(RACI_ROLES.map((r) => p.roles[r]).filter(Boolean)).size >= 3), href: first ? `/projects/${first.id}?tab=people` : "/projects" },
    { label: "Freeze the scope the client agreed", done: state.releases.some((r) => r.scope), href: first ? `/projects/${first.id}?tab=releases` : "/projects" },
    { label: "Request a gate with evidence", done: state.releases.some((r) => r.gate || r.signoffs.length), href: first ? `/projects/${first.id}?tab=releases` : "/projects" },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  if (hidden || doneCount === steps.length) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(GS_KEY, "done");
    } catch {
      /* ignore */
    }
    setHidden(true);
  };
  return (
    <section className="anim-enter flex flex-col gap-2 rounded-lg border border-line px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="text-sm font-semibold">Getting started</span>
        <span className="text-xs text-muted">{doneCount} of {steps.length} done</span>
        <Progress value={doneCount / steps.length} tone="green" className="w-24" label="Getting started progress" />
        <span className="flex-1" />
        <IconButton label="Dismiss getting started" onClick={dismiss} className="size-7"><X size={14} /></IconButton>
      </div>
      <ol className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {steps.map((st, i) => (
          <li key={st.label} className="flex items-center gap-2 text-[13px]">
            <span className={cx("flex size-[18px] shrink-0 items-center justify-center rounded-full border text-[10px]", st.done ? "border-tone-green bg-tone-green-bg text-tone-green" : "border-line text-muted")}>{st.done ? <Check size={11} strokeWidth={3} /> : i + 1}</span>
            {st.done ? <span className="text-muted line-through decoration-faint">{st.label}</span> : st.href ? <Link href={st.href} className="hover:underline">{st.label}</Link> : <span className="flex gap-2">{st.label} · {st.action}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
