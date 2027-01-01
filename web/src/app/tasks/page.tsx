"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Columns3, Download, List, Plus } from "lucide-react";
import { Page } from "@/components/shell";
import { downloadCsv } from "@/components/project/backlog";
import { Avatar, Button, Checkbox, Chip, cx, DateInput, EmptyState, Field, InlineSelect, Input, Modal, PageHeader, PriorityIcon, Segmented, Select, StatusTag } from "@/components/ui";
import { usePersistentState } from "@/lib/hooks";
import { useMe, useStore } from "@/lib/store";
import { daysBetween, formatDate, lateLabel, monthShort, parseISO, toISO, todayISO } from "@/lib/dates";
import { byId, isTaskOverdue } from "@/lib/selectors";
import { PRIORITIES, TASK_STATUSES, type Task, type TaskStatus } from "@/lib/types";

type View = "list" | "board" | "calendar";
type Filter = "open" | "today" | "soon" | "overdue" | "In progress" | "Done";

export default function TasksPage() {
  const { state } = useStore();
  const me = useMe();
  const today = todayISO();
  const [prefs, setPrefs] = usePersistentState<{ scope: "me" | "team"; view: View; filter: Filter }>("obelion-pmo:filters:tasks", { scope: "me", view: "list", filter: "open" });
  const { scope, view, filter } = prefs;
  const setScope = (v: "me" | "team") => setPrefs((x) => ({ ...x, scope: v }));
  const setView = (v: View) => setPrefs((x) => ({ ...x, view: v }));
  const setFilter = (v: Filter) => setPrefs((x) => ({ ...x, filter: v }));
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState<Partial<Task> | null>(null);

  const scoped = useMemo(() => state.tasks.filter((t) => scope === "team" || t.assigneeId === me.id).sort((a, b) => a.due.localeCompare(b.due)), [state.tasks, scope, me.id]);
  const soon = (t: Task) => t.status !== "Done" && t.due > today && daysBetween(today, t.due) <= 7;
  const counts: Record<Filter, number> = {
    open: scoped.filter((t) => t.status !== "Done").length,
    today: scoped.filter((t) => t.status !== "Done" && t.due === today).length,
    soon: scoped.filter(soon).length,
    overdue: scoped.filter((t) => isTaskOverdue(t, today)).length,
    "In progress": scoped.filter((t) => t.status === "In progress").length,
    Done: scoped.filter((t) => t.status === "Done").length,
  };
  const shown = scoped.filter((t) =>
    filter === "open" ? t.status !== "Done" : filter === "today" ? t.status !== "Done" && t.due === today : filter === "soon" ? soon(t) : filter === "overdue" ? isTaskOverdue(t, today) : t.status === filter,
  );
  const label: Record<Filter, string> = { open: "Open", today: "Due today", soon: "Due this week", overdue: "Overdue", "In progress": "In progress", Done: "Done" };

  return (
    <Page
      width="wide"
      skeleton={view === "board" ? "board" : "table"}
      crumbs={[{ label: "Tasks" }]}
      actions={<Button variant="primary" onClick={() => setCreating({})}><Plus size={14} /> New task</Button>}
    >
      <PageHeader
        title={scope === "me" ? "My tasks" : "Team tasks"}
        lead={
          <>
            {counts.open} open
            {counts.overdue > 0 && <span className="text-tone-red"> · {counts.overdue} overdue</span>} · {counts.today === 0 ? "nothing due today" : `${counts.today} due today`} · {counts.soon} this week
          </>
        }
        actions={<Segmented label="Whose tasks" value={scope} onChange={setScope} options={[{ id: "me", label: "Mine" }, { id: "team", label: "Team" }]} />}
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segmented<View> label="View" value={view} onChange={setView} options={[{ id: "list", label: <><List size={14} /> List</> }, { id: "board", label: <><Columns3 size={14} /> Board</> }, { id: "calendar", label: <><CalendarDays size={14} /> Calendar</> }]} />
          <div className="flex-1" />
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {(Object.keys(label) as Filter[]).map((k) => (
              <Chip key={k} on={filter === k} onClick={() => setFilter(k)}>{label[k]} {counts[k]}</Chip>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <span className="tabular-nums">Showing {shown.length} of {scoped.length}</span>
          <span className="text-faint">·</span>
          <span>{label[filter]}</span>
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => downloadCsv("tasks.csv", [["Task", "Project", "Assignee", "Status", "Priority", "Due"], ...shown.map((t) => [t.title, byId(state.projects, t.projectId)?.name, byId(state.users, t.assigneeId)?.name, t.status, t.priority, t.due])])}>
            <Download size={13} /> Export
          </Button>
        </div>
      </div>

      <div key={view} className="anim-enter">
        {view === "list" && <ListView tasks={shown} onEdit={setEditing} onAdd={() => setCreating({})} team={scope === "team"} />}
        {view === "board" && <BoardView tasks={shown} onEdit={setEditing} />}
        {view === "calendar" && <CalendarView tasks={shown} onEdit={setEditing} onAdd={(due) => setCreating({ due })} />}
      </div>

      <TaskModal open={!!editing} task={editing} onClose={() => setEditing(null)} />
      <TaskModal open={!!creating} defaults={creating ?? undefined} onClose={() => setCreating(null)} />
    </Page>
  );
}

function Due({ t }: { t: Task }) {
  const late = isTaskOverdue(t);
  return (
    <span className={cx("tabular-nums", late && "text-tone-red")}>
      {formatDate(t.due, { year: false })}
      {late && <span className="ml-1 text-xs text-muted">· {lateLabel(t.due)}</span>}
    </span>
  );
}

function ListView({ tasks, onEdit, onAdd, team }: { tasks: Task[]; onEdit: (t: Task) => void; onAdd: () => void; team: boolean }) {
  const { state, actions } = useStore();
  if (!tasks.length) return <EmptyState title="No tasks match this filter" body="Pick another filter above, or add a task." action={<Button onClick={onAdd}>New task</Button>} />;
  return (
    <ul className="stagger flex flex-col">
      {tasks.map((t) => {
        const p = byId(state.projects, t.projectId);
        const u = byId(state.users, t.assigneeId);
        const done = t.status === "Done";
        return (
          <li key={t.id} className="group flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2.5">
            <Checkbox checked={done} onChange={() => actions.updateTask(t.id, { status: done ? "Pending" : "Done" })} label={`Mark “${t.title}” done`} />
            <button type="button" onClick={() => onEdit(t)} className={cx("min-w-[200px] flex-1 text-left text-sm font-medium transition-colors hover:underline", done && "text-muted line-through")}>{t.title}</button>
            <PriorityIcon priority={t.priority} showLabel />
            {p ? <Link href={`/projects/${p.id}`} className="w-40 truncate text-[13px] text-muted hover:text-text">{p.name}</Link> : <span className="w-40 text-[13px] text-faint">No project</span>}
            {team && u && <span className="flex w-28 items-center gap-1.5 text-[13px]"><Avatar name={u.name} tone={u.tone} size={18} />{u.name.split(" ")[0]}</span>}
            <InlineSelect aria-label="Status" value={t.status} onChange={(e) => actions.updateTask(t.id, { status: e.target.value as TaskStatus })} className="w-28 text-[13px]">
              {TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}
            </InlineSelect>
            <span className="w-32 text-right text-[13px]"><Due t={t} /></span>
          </li>
        );
      })}
    </ul>
  );
}

function BoardView({ tasks, onEdit }: { tasks: Task[]; onEdit: (t: Task) => void }) {
  const { state, actions } = useStore();
  const [over, setOver] = useState<TaskStatus | null>(null);
  return (
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-3">
      {TASK_STATUSES.map((s) => {
        const col = tasks.filter((t) => t.status === s);
        return (
          <section
            key={s}
            aria-label={s}
            onDragOver={(e) => { e.preventDefault(); setOver(s); }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => { const id = e.dataTransfer.getData("text/plain"); if (id) actions.updateTask(id, { status: s }); setOver(null); }}
            className={cx("flex min-h-40 flex-col gap-2 rounded-lg p-1.5 transition-colors", over === s ? "bg-active" : "bg-side")}
          >
            <div className="flex items-center gap-2 px-1.5 py-1"><StatusTag status={s} /><span className="text-xs tabular-nums text-muted">{col.length}</span></div>
            {col.map((t) => (
              <article key={t.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)} onClick={() => onEdit(t)} className="lift flex cursor-pointer flex-col gap-1.5 rounded-lg border border-line bg-bg p-3 hover:border-faint">
                <div className="text-sm font-medium">{t.title}</div>
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="flex-1 truncate">{byId(state.projects, t.projectId)?.name ?? "No project"}</span>
                  <PriorityIcon priority={t.priority} />
                </div>
                <div className="text-xs"><Due t={t} /></div>
              </article>
            ))}
            {col.length === 0 && <div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-faint">Drop tasks here</div>}
          </section>
        );
      })}
    </div>
  );
}

function CalendarView({ tasks, onEdit, onAdd }: { tasks: Task[]; onEdit: (t: Task) => void; onAdd: (due: string) => void }) {
  const today = todayISO();
  const t0 = parseISO(today);
  const [month, setMonth] = useState({ y: t0.getFullYear(), m: t0.getMonth() });
  const first = new Date(month.y, month.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(month.y, month.m + 1, 0).getDate();
  const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
  const days = Array.from({ length: cells }, (_, i) => new Date(month.y, month.m, 1 - offset + i));
  const shift = (d: number) => setMonth(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const earlier = tasks.filter((t) => t.due < toISO(days[0]!)).length;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h2>
        <Button aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={14} /></Button>
        <Button onClick={() => setMonth({ y: t0.getFullYear(), m: t0.getMonth() })}>Today</Button>
        <Button aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={14} /></Button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[700px] grid-cols-7 overflow-hidden rounded-lg border-l border-t border-line">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-r border-line px-2 py-1.5 text-xs text-muted">{d}</div>)}
          {days.map((d) => {
            const iso = toISO(d);
            const inMonth = d.getMonth() === month.m;
            const dayTasks = tasks.filter((t) => t.due === iso);
            return (
              <div key={iso} className={cx("group flex min-h-24 flex-col gap-1 border-b border-r border-line p-1.5", !inMonth && "bg-side/60")}>
                <div className="flex items-center justify-between">
                  <span className={cx("rounded-full px-1.5 py-px text-xs tabular-nums", iso === today ? "bg-fill-red font-semibold text-white" : inMonth ? "text-muted" : "text-faint")}>{d.getDate() === 1 ? `${monthShort(d.getMonth())} 1` : d.getDate()}</span>
                  <button type="button" aria-label={`Add task on ${formatDate(iso)}`} onClick={() => onAdd(iso)} className="rounded p-0.5 text-faint opacity-0 hover:bg-hover hover:text-text focus:opacity-100 group-hover:opacity-100"><Plus size={13} /></button>
                </div>
                {dayTasks.map((t) => (
                  <button key={t.id} type="button" onClick={() => onEdit(t)} className={cx("press truncate rounded px-1.5 py-0.5 text-left text-xs", t.status === "Done" ? "bg-tone-green-bg text-tone-green line-through" : isTaskOverdue(t) ? "bg-tone-red-bg text-tone-red" : "bg-tone-blue-bg text-tone-blue")}>{t.title}</button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <p className="text-[13px] text-muted">Weeks start on Monday. Overdue tasks stay on their due date in red.{earlier > 0 && ` ${earlier} more ${earlier === 1 ? "is" : "are"} due before this month.`}</p>
    </div>
  );
}

function TaskModal({ open, onClose, task, defaults }: { open: boolean; onClose: () => void; task?: Task | null; defaults?: Partial<Task> }) {
  const { state, actions } = useStore();
  const me = useMe();
  const blank = (): Omit<Task, "id"> => ({ title: "", projectId: state.projects[0]?.id ?? null, assigneeId: me.id, status: "Pending", priority: "Medium", due: todayISO(), ...defaults });
  const [f, setF] = useState<Omit<Task, "id">>(blank);
  useEffect(() => {
    if (open) setF(task ? { ...task } : blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task]);
  const save = () => {
    if (!f.title.trim()) return;
    if (task) actions.updateTask(task.id, { ...f, title: f.title.trim() });
    else actions.addTask({ ...f, title: f.title.trim() });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={task ? "Edit task" : "New task"}
      footer={
        <>
          {task && <Button variant="danger" className="mr-auto" onClick={() => { actions.deleteTask(task.id); onClose(); }}>Delete</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!f.title.trim()}>{task ? "Save" : "Create task"}</Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Title">{(id) => <Input id={id} autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="What needs doing?" />}</Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Project">{(id) => <Select id={id} value={f.projectId ?? ""} onChange={(e) => setF({ ...f, projectId: e.target.value || null })}><option value="">No project</option>{state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
          <Field label="Assignee">{(id) => <Select id={id} value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>{state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
          <Field label="Priority">{(id) => <Select id={id} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Task["priority"] })}>{PRIORITIES.map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
          <Field label="Due date">{() => <DateInput label="Due date" value={f.due} onChange={(v) => setF({ ...f, due: v })} />}</Field>
          <Field label="Status">{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TaskStatus })}>{TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
