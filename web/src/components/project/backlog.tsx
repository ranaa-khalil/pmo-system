"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, Download, GitBranch, Plus, Search, SearchX, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { byId, isItemOverdue, isReady, isValidated, itemStage } from "@/lib/selectors";
import { ReqIndicators, REQ_LEGEND } from "../req-indicators";
import { ITEM_PHASES, ITEM_STATUSES, ITEM_TYPES, PRIORITIES, type BacklogItem, type ItemPhase, type ItemType, type Priority, type Project } from "@/lib/types";
import { useListKeys, usePersistentState } from "@/lib/hooks";
import { Avatar, Button, Checkbox, Chip, EmptyState, IconButton, Input, PriorityIcon, Segmented, Select, SignalTag, Tip, TypeIcon, cx } from "../ui";

type Filters = { phase: ItemPhase | "all"; type: ItemType | "all"; status: string; owner: string; q: string };
const EMPTY: Filters = { phase: "all", type: "all", status: "all", owner: "all", q: "" };

export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function BacklogTab({ project, openItem, initial }: { project: Project; openItem: (id: string) => void; initial?: Partial<Filters> }) {
  const { state, actions } = useStore();
  const hasInitial = !!initial && Object.keys(initial).length > 0;
  const [f, setF] = usePersistentState<Filters>(`obelion-pmo:filters:backlog:${project.id}`, { ...EMPTY, ...initial }, { skipRestore: hasInitial });
  const [group, setGroup] = usePersistentState<"none" | "epic">(`obelion-pmo:group:backlog`, "epic");
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = useCallback((id: string) => setSelected((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id])), []);
  const [quick, setQuick] = useState("");
  const [quickType, setQuickType] = useState<ItemType>("Feature");
  const viewsKey = `obelion-pmo:views:${project.id}`;
  const [views, setViews] = useState<{ name: string; f: Filters }[]>([]);
  useEffect(() => {
    try {
      setViews(JSON.parse(localStorage.getItem(viewsKey) || "[]"));
    } catch {
      /* ignore */
    }
  }, [viewsKey]);
  const saveViews = (v: typeof views) => {
    setViews(v);
    try {
      localStorage.setItem(viewsKey, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  };

  const all = useMemo(() => state.items.filter((i) => i.projectId === project.id), [state.items, project.id]);
  const work = all.filter((i) => i.type !== "Epic");
  const epics = all.filter((i) => i.type === "Epic");
  const match = (i: BacklogItem) =>
    (f.phase === "all" || i.phase === f.phase) &&
    (f.type === "all" || i.type === f.type) &&
    (f.owner === "all" || i.ownerId === f.owner) &&
    (f.status === "all" || (f.status === "overdue" ? isItemOverdue(state, i) : f.status === "nokpi" ? !i.kpiId && !(i.epicId && byId(state.items, i.epicId)?.kpiId) : f.status === "noac" ? i.acceptance.length === 0 : f.status === "notready" ? !isReady(i) : f.status === "reqnv" ? !isValidated(i.reqValidation) : f.status === "acnv" ? !isValidated(i.acValidation) : i.status === f.status)) &&
    (!f.q || `${i.code} ${i.title}`.toLowerCase().includes(f.q.toLowerCase()));
  const shown = work.filter(match);
  const active = JSON.stringify(f) !== JSON.stringify(EMPTY);

  const ordered = group === "epic" ? [...epics.flatMap((e) => shown.filter((i) => i.epicId === e.id)), ...shown.filter((i) => !i.epicId)] : shown;
  const indexOf = (id: string) => ordered.findIndex((x) => x.id === id);
  const { cursor } = useListKeys(ordered, openItem, toggle);
  const groups: { id: string; title: string; items: BacklogItem[] }[] =
    group === "epic"
      ? [...epics.map((e) => ({ id: e.id, title: e.title, items: shown.filter((i) => i.epicId === e.id) })), { id: "none", title: "No epic", items: shown.filter((i) => !i.epicId) }].filter((g) => g.items.length)
      : [{ id: "all", title: "", items: shown }];

  const exportCsv = () =>
    downloadCsv(`${project.name} backlog.csv`, [
      ["Code", "Type", "Title", "Phase", "Status", "Priority", "Release", "Owner", "Epic", "KPI", "Acceptance criteria", "GitHub"],
      ...shown.map((i) => [i.code, i.type, i.title, i.phase, i.status, i.priority, byId(state.releases, i.releaseId)?.version, byId(state.users, i.ownerId)?.name, byId(state.items, i.epicId)?.title, byId(state.kpis, i.kpiId)?.name, i.acceptance.join(" | "), i.github ? `#${i.github.number}` : ""]),
    ]);

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex items-center gap-2 rounded-lg border border-dashed border-line px-2 py-1.5 transition-colors focus-within:border-solid focus-within:border-faint"
        onSubmit={(e) => {
          e.preventDefault();
          if (!quick.trim()) return;
          const id = actions.addItem({ projectId: project.id, title: quick.trim(), type: quickType, phase: f.phase === "all" ? "Requirements" : f.phase });
          setQuick("");
          void id;
        }}
      >
        <Plus size={15} className="ml-1 text-faint" />
        <input value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Quick add: type a title and press Enter" aria-label="New item title" className="h-8 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
        <Select aria-label="New item type" value={quickType} onChange={(e) => setQuickType(e.target.value as ItemType)} className="h-7 w-auto border-transparent text-[13px]">
          {ITEM_TYPES.map((t) => <option key={t}>{t}</option>)}
        </Select>
      </form>
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        <Chip on={f.phase === "all"} onClick={() => setF({ ...f, phase: "all" })}>All {work.length}</Chip>
        {ITEM_PHASES.map((p) => (
          <Chip key={p} on={f.phase === p} onClick={() => setF({ ...f, phase: p })}>
            {p} {work.filter((i) => i.phase === p).length}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative">
          <span className="sr-only">Search backlog</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search items" className="w-48 pl-8" />
        </label>
        <Select aria-label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Filters["type"] })} className="w-auto">
          <option value="all">Any type</option>
          {ITEM_TYPES.filter((t) => t !== "Epic").map((t) => <option key={t}>{t}</option>)}
        </Select>
        <Select aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className="w-auto">
          <option value="all">Any status</option>
          {ITEM_STATUSES.map((s) => <option key={s}>{s}</option>)}
          <option value="overdue">Overdue</option>
          <option value="nokpi">Not linked to a KPI</option>
          <option value="noac">No acceptance criteria</option>
          <option value="notready">Requirement not ready</option>
          <option value="reqnv">Requirement not validated</option>
          <option value="acnv">Criteria not validated</option>
        </Select>
        <Select aria-label="Owner" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} className="w-auto">
          <option value="all">Anyone</option>
          {state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
        <Segmented label="Group" value={group} onChange={setGroup} options={[{ id: "epic", label: "By epic" }, { id: "none", label: "Flat" }]} />
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={exportCsv}><Download size={13} /> CSV</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
        <span className="tabular-nums">Showing {shown.length} of {work.length}</span>
        <span className="hidden text-xs text-faint md:inline">· ↑↓ to move, Enter to open, x to select</span>
        <span className="ml-auto hidden items-center gap-3 text-xs text-faint md:flex">{REQ_LEGEND.map((l) => <span key={l.label} className="inline-flex items-center gap-1">{l.icon}{l.label}</span>)}</span>
        {active && (
          <>
            <button type="button" className="text-link hover:underline" onClick={() => setF(EMPTY)}>Clear filters</button>
            <button
              type="button"
              className="flex items-center gap-1 hover:text-text"
              onClick={() => {
                const name = window.prompt("Name this view", "My view");
                if (name) saveViews([...views.filter((v) => v.name !== name), { name, f }]);
              }}
            >
              <Bookmark size={12} /> Save view
            </button>
          </>
        )}
        {views.map((v) => (
          <span key={v.name} className="inline-flex items-center rounded-full border border-line pl-2.5 text-xs">
            <button type="button" onClick={() => setF(v.f)} className="hover:text-text">{v.name}</button>
            <IconButton label={`Delete view ${v.name}`} className="size-5" onClick={() => saveViews(views.filter((x) => x.name !== v.name))}><X size={11} /></IconButton>
          </span>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={work.length ? <SearchX size={22} /> : undefined}
          title={work.length ? "No items match these filters" : "The backlog is empty"}
          body={work.length ? `Nothing in ${project.name} matches${f.q ? ` “${f.q}”` : ""} with the filters you've set.` : "Add the first item below, or paste kickoff notes into Copilot to draft several at once."}
          action={work.length ? <Button onClick={() => setF(EMPTY)}>Clear filters</Button> : undefined}
        />
      ) : (
        <div className="flex flex-col gap-5">
          {selected.length > 0 && (
            <div className="anim-enter sticky top-14 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg px-3 py-2 shadow-pop">
              <span className="text-[13px] font-medium">{selected.length} selected</span>
              <span className="h-4 w-px bg-line" />
              <Select aria-label="Move selected to phase" value="" onChange={(e) => { if (e.target.value) { actions.bulkUpdateItems(selected, { phase: e.target.value as ItemPhase }); setSelected([]); } }} className="h-7 w-auto text-[13px]">
                <option value="">Phase…</option>
                {ITEM_PHASES.map((p) => <option key={p}>{p}</option>)}
              </Select>
              <Select aria-label="Assign selected" value="" onChange={(e) => { if (e.target.value) { actions.bulkUpdateItems(selected, { ownerId: e.target.value === "none" ? null : e.target.value }); setSelected([]); } }} className="h-7 w-auto text-[13px]">
                <option value="">Owner…</option>
                <option value="none">Nobody</option>
                {state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
              <Select aria-label="Move selected to release" value="" onChange={(e) => { if (e.target.value) { actions.bulkUpdateItems(selected, { releaseId: e.target.value === "none" ? null : e.target.value }); setSelected([]); } }} className="h-7 w-auto text-[13px]">
                <option value="">Release…</option>
                <option value="none">Unplanned</option>
                {state.releases.filter((r) => r.projectId === project.id).map((r) => <option key={r.id} value={r.id}>v{r.version} · {r.name}</option>)}
              </Select>
              <Select aria-label="Set priority" value="" onChange={(e) => { if (e.target.value) { actions.bulkUpdateItems(selected, { priority: e.target.value as Priority }); setSelected([]); } }} className="h-7 w-auto text-[13px]">
                <option value="">Priority…</option>
                {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
              </Select>
              <span className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
            </div>
          )}
          {groups.map((g) => (
            <div key={g.id} className="flex flex-col">
              {g.title && (
                <button type="button" onClick={() => g.id !== "none" && openItem(g.id)} className="mb-1 flex items-center gap-2 self-start rounded px-1 text-left text-[13px] font-semibold hover:bg-hover">
                  <TypeIcon type="Epic" />
                  {g.title}
                  <span className="font-normal text-muted">{g.items.length}</span>
                </button>
              )}
              <div className="overflow-x-auto">
                <table className="data-table min-w-[820px]">
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: 36 }}>
                        <Checkbox
                          label="Select all in group"
                          checked={g.items.every((i) => selected.includes(i.id))}
                          onChange={() => {
                            const ids = g.items.map((i) => i.id);
                            const all = ids.every((id) => selected.includes(id));
                            setSelected((x) => (all ? x.filter((y) => !ids.includes(y)) : [...new Set([...x, ...ids])]));
                          }}
                        />
                      </th>
                      <th scope="col" style={{ width: "40%" }}>Item</th>
                      <th scope="col" style={{ width: "16%" }}>Phase</th>
                      <th scope="col" style={{ width: "10%" }}>Priority</th>
                      <th scope="col" style={{ width: "11%" }}>Release</th>
                      <th scope="col" style={{ width: "11%" }}>Owner</th>
                      <th scope="col" style={{ width: "12%" }}>GitHub</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((i) => {
                      const owner = byId(state.users, i.ownerId);
                      const rel = byId(state.releases, i.releaseId);
                      return (
                        <tr key={i.id} data-row-index={indexOf(i.id)} className={cx("row-link", cursor === indexOf(i.id) && "row-focus", selected.includes(i.id) && "bg-hover")} onClick={() => openItem(i.id)}>
                          <td onClick={(e) => e.stopPropagation()}>
                            <Checkbox label={`Select ${i.code}`} checked={selected.includes(i.id)} onChange={() => toggle(i.id)} />
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <TypeIcon type={i.type} />
                              <span className="font-medium">{i.title}</span>
                              <SignalTag blocked={i.status === "Blocked"} overdue={isItemOverdue(state, i)} />
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-[22px] text-xs text-muted">
                              <span className="tabular-nums">{i.code}</span>
                              <ReqIndicators item={i} className="mx-1" />
                              {i.acceptance.length === 0 && <span title="No acceptance criteria">· no criteria</span>}
                              {i.source === "Client request" && <span>· client request</span>}
                            </div>
                          </td>
                          <td className="text-[13px]">{itemStage(state, i)}</td>
                          <td><PriorityIcon priority={i.priority} showLabel /></td>
                          <td className="text-[13px]">{rel ? `v${rel.version}` : <span className="text-muted">—</span>}</td>
                          <td>{owner ? <Tip text={owner.name}><span className="flex items-center gap-1.5 text-[13px]"><Avatar name={owner.name} tone={owner.tone} size={20} />{owner.name.split(" ")[0]}</span></Tip> : <span className="text-muted">—</span>}</td>
                          <td className="text-[13px]">
                            {i.github ? (
                              <span className={cx("inline-flex items-center gap-1", i.github.state === "closed" ? "text-tone-green" : "text-muted")}><GitBranch size={12} />#{i.github.number} {i.github.state}</span>
                            ) : (
                              <span className="text-faint">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
}
