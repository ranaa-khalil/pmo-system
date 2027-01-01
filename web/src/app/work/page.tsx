"use client";

import { AreaGate } from "@/components/area-gate";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { Columns3, List, Search } from "lucide-react";
import { Page } from "@/components/shell";
import { Kanban, type Lane } from "@/components/kanban";
import { ItemDrawer } from "@/components/item-drawer";
import { Avatar, Chip, EmptyState, Input, PageHeader, PriorityIcon, ProjectIcon, Segmented, Select, SignalTag, TypeIcon, cx } from "@/components/ui";
import { useListKeys, usePersistentState } from "@/lib/hooks";
import { useMe, useStore } from "@/lib/store";
import { byId, isItemOverdue, itemStage } from "@/lib/selectors";
import { ITEM_PHASES, ITEM_TYPES, type BacklogItem, type ItemPhase, type ItemType } from "@/lib/types";

type GroupBy = "phase" | "owner" | "type" | "project";

function WorkView() {
  const { state, actions } = useStore();
  const me = useMe();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [prefs, setPrefs] = usePersistentState<{ view: "board" | "list"; groupBy: GroupBy; quick: "all" | "mine" | "blocked" | "overdue"; project: string }>("obelion-pmo:filters:work", { view: "board", groupBy: "phase", quick: "all", project: "all" });
  const { view, groupBy, quick, project } = prefs;
  const setView = (v: typeof view) => setPrefs((x) => ({ ...x, view: v }));
  const setGroupBy = (v: GroupBy) => setPrefs((x) => ({ ...x, groupBy: v }));
  const setQuick = (v: typeof quick) => setPrefs((x) => ({ ...x, quick: v }));
  const setProject = (v: string) => setPrefs((x) => ({ ...x, project: v }));
  const [q, setQ] = useState("");
  const openItem = (id: string | null) => router.replace(id ? `${pathname}?item=${id}` : pathname, { scroll: false });

  const items = useMemo(
    () =>
      state.items.filter(
        (i) =>
          i.type !== "Epic" &&
          (project === "all" || i.projectId === project) &&
          (quick === "all" || (quick === "mine" ? i.ownerId === me.id : quick === "blocked" ? i.status === "Blocked" : isItemOverdue(state, i))) &&
          (!q || `${i.code} ${i.title}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [state, project, quick, q, me.id],
  );

  const lanes: Lane[] =
    groupBy === "phase"
      ? [...ITEM_PHASES.map((p) => ({ id: p, label: p, items: items.filter((i) => i.phase === p && i.status !== "Blocked") })), { id: "Blocked", label: "Blocked", tone: "red" as const, items: items.filter((i) => i.status === "Blocked") }]
      : groupBy === "owner"
        ? [...state.users.map((u) => ({ id: u.id, label: (<span className="flex items-center gap-2"><Avatar name={u.name} tone={u.tone} size={18} />{u.name}</span>) as React.ReactNode, items: items.filter((i) => i.ownerId === u.id) })), { id: "none", label: "Unassigned", items: items.filter((i) => !i.ownerId) }].filter((l) => l.items.length || l.id !== "none")
        : groupBy === "type"
          ? ITEM_TYPES.filter((t) => t !== "Epic").map((t) => ({ id: t, label: t, items: items.filter((i) => i.type === t) }))
          : state.projects.map((p) => ({ id: p.id, label: (<span className="flex items-center gap-2"><ProjectIcon letter={p.letter} tone={p.tone} />{p.name}</span>) as React.ReactNode, items: items.filter((i) => i.projectId === p.id) }));

  const { cursor } = useListKeys(view === "list" ? items : [], openItem as (id: string) => void);
  const onMove = (id: string, lane: string) => {
    const it = byId(state.items, id);
    if (!it) return;
    if (groupBy === "phase") {
      if (lane === "Blocked") it.status !== "Blocked" && actions.updateItem(id, { status: "Blocked" });
      else actions.updateItem(id, { phase: lane as ItemPhase, ...(it.status === "Blocked" ? { status: "In progress" as const } : {}) });
    } else if (groupBy === "owner") actions.updateItem(id, { ownerId: lane === "none" ? null : lane });
    else if (groupBy === "type") actions.updateItem(id, { type: lane as ItemType });
    // grouped by project: items stay in their own project, so a drop does nothing
  };

  return (
    <Page crumbs={[{ label: "Work board" }]} width="full" skeleton="board">
      <PageHeader title="Work board" lead={`Everything in flight across ${state.projects.length} projects. To plan one project, open its Backlog.`} />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="View" value={view} onChange={setView} options={[{ id: "board", label: <><Columns3 size={14} /> Board</> }, { id: "list", label: <><List size={14} /> List</> }]} />
        {view === "board" && (
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Group by
            <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} className="h-8 w-auto text-[13px]">
              <option value="phase">Phase</option><option value="owner">Owner</option><option value="type">Type</option><option value="project">Project</option>
            </Select>
          </label>
        )}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        {(["all", "mine", "blocked", "overdue"] as const).map((k) => (
          <Chip key={k} on={quick === k} onClick={() => setQuick(k)}>{k === "all" ? "All" : k[0]!.toUpperCase() + k.slice(1)}</Chip>
        ))}
        <Select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className="w-auto">
          <option value="all">All projects</option>
          {state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <label className="relative">
          <span className="sr-only">Search work</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search work" className="w-44 pl-8" />
        </label>
        <span className="flex-1 text-right text-[13px] tabular-nums text-muted">{items.length} items</span>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No work matches these filters"
          body={q ? `Nothing matches “${q}”.` : "Try another project or quick filter."}
          action={<button type="button" className="text-[13px] text-link hover:underline" onClick={() => { setPrefs({ view, groupBy, quick: "all", project: "all" }); setQ(""); }}>Clear filters</button>}
        />
      ) : view === "board" ? (
        <Kanban lanes={lanes} onMove={onMove} onOpen={openItem} showProject={groupBy !== "project"} />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[860px]">
            <thead>
              <tr>
                <th scope="col" style={{ width: "38%" }}>Item</th>
                <th scope="col" style={{ width: "18%" }}>Project</th>
                <th scope="col" style={{ width: "16%" }}>Phase</th>
                <th scope="col" style={{ width: "10%" }}>Priority</th>
                <th scope="col" style={{ width: "18%" }}>Owner</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i: BacklogItem, idx: number) => {
                const p = byId(state.projects, i.projectId)!;
                const o = byId(state.users, i.ownerId);
                return (
                  <tr key={i.id} data-row-index={idx} className={cx("row-link", cursor === idx && "row-focus")} onClick={() => openItem(i.id)}>
                    <td>
                      <div className="flex items-center gap-2"><TypeIcon type={i.type} /><span className="font-medium">{i.title}</span><SignalTag blocked={i.status === "Blocked"} overdue={isItemOverdue(state, i)} /></div>
                      <div className="mt-0.5 pl-[22px] text-xs text-muted">{i.code}</div>
                    </td>
                    <td><Link href={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-1.5 text-[13px] hover:underline"><ProjectIcon letter={p.letter} tone={p.tone} />{p.name}</Link></td>
                    <td className="text-[13px]">{itemStage(state, i)}</td>
                    <td><PriorityIcon priority={i.priority} showLabel /></td>
                    <td>{o ? <span className="flex items-center gap-1.5 text-[13px]"><Avatar name={o.name} tone={o.tone} size={20} />{o.name}</span> : <span className="text-muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ItemDrawer itemId={search.get("item")} onClose={() => openItem(null)} />
    </Page>
  );
}

export default function WorkPage() {
  return (
    <AreaGate area="work" title="Work board">
      <Suspense>
        <WorkView />
      </Suspense>
    </AreaGate>
  );
}
