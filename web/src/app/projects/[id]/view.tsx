"use client";

import { useRouteId } from "@/lib/route-id";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { CircleGauge, Columns3, Eye, Gavel, Presentation, LayoutList, List, ListTodo, Plus, Rocket, Settings2, ShieldAlert, Target, UsersRound, Waypoints, Map as MapIcon, Landmark } from "lucide-react";
import { Page } from "@/components/shell";
import { Avatar, Button, Chip, cx, EmptyState, Kbd, ProjectIcon, Segmented, Select, StatusTag, Tabs, Tag, type TabDef } from "@/components/ui";
import { ItemDrawer } from "@/components/item-drawer";
import { Kanban } from "@/components/kanban";
import { DecisionLog } from "@/components/decision-log";
import { OverviewTab } from "@/components/project/overview";
import { StrategyTab } from "@/components/project/strategy";
import { BacklogTab } from "@/components/project/backlog";
import { ReleasesTab } from "@/components/project/releases";
import { PeopleTab, RaidTab, RoadmapTab, SetupTab } from "@/components/project/tabs-more";
import { DemosTab } from "@/components/project/demos";
import { useMe, useStore } from "@/lib/store";
import { formatDate } from "@/lib/dates";
import { byId, canContribute, canManage, customRoleOf, healthTone, nextRelease, projectAccess, projectAreaLevel, projectStats, releaseDaysLate } from "@/lib/selectors";
import { ITEM_PHASES, PERM_AREAS, RACI_ROLES, type ItemPhase, type PermArea, type PermLevel } from "@/lib/types";

const TABS = ["overview", "plan", "work", "releases", "governance", "team"] as const;
type TabId = (typeof TABS)[number];
/** Older links (?tab=backlog etc.) still land in the right place. */
const LEGACY: Record<string, [TabId, string]> = {
  strategy: ["plan", "strategy"], roadmap: ["plan", "roadmap"],
  backlog: ["work", "list"], board: ["work", "board"],
  raid: ["governance", "raid"], decisions: ["governance", "decisions"],
  people: ["team", "people"], setup: ["team", "setup"],
};
const VIEWS: Record<string, string[]> = { plan: ["strategy", "roadmap"], work: ["list", "board"], releases: ["list", "demos"], governance: ["raid", "decisions"], team: ["people", "setup"] };

function ProjectView() {
  const { id } = useRouteId();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { state, fullState, actions } = useStore();
  const project = byId(state.projects, id);
  const access = project ? projectAccess(fullState, state.currentUserId, project) : null;
  const lvl = (a: PermArea): PermLevel => (project ? projectAreaLevel(fullState, state.currentUserId, project, a) : "none");
  const readOnly = !canContribute(access) || lvl("work") !== "edit";
  const manager = canManage(access);
  const myCustom = customRoleOf(fullState, byId(fullState.users, state.currentUserId));
  const hidden = (t: string) => (t === "plan" && lvl("plan") === "none") || (t === "work" && lvl("work") === "none") || (t === "releases" && lvl("releases") === "none") || (t === "governance" && lvl("risks") === "none" && lvl("decisions") === "none");

  const setQuery = useCallback(
    (patch: Record<string, string | null>) => {
      const p = new URLSearchParams(search.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) p.delete(k);
        else p.set(k, v);
      }
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [search, pathname, router],
  );

  if (!project) {
    return (
      <Page crumbs={[{ label: "Projects", href: "/projects" }, { label: "Not found" }]}>
        <EmptyState title="Project not found" body="It may have been removed, or the link is wrong." action={<Link href="/projects" className="text-link hover:underline">All projects</Link>} />
      </Page>
    );
  }

  const raw = search.get("tab") ?? "";
  const legacy = LEGACY[raw];
  const tab0: TabId = legacy ? legacy[0] : (TABS as readonly string[]).includes(raw) ? (raw as TabId) : "overview";
  const tab: TabId = hidden(tab0) ? "overview" : tab0;
  const viewRaw = legacy ? legacy[1] : search.get("view") ?? "";
  const views = (VIEWS[tab] ?? []).filter((v) => !(tab === "governance" && ((v === "raid" && lvl("risks") === "none") || (v === "decisions" && lvl("decisions") === "none"))));
  const view = views.length ? (views.includes(viewRaw) ? viewRaw : views[0]!) : "";
  const area: PermArea | null = tab === "plan" ? "plan" : tab === "work" ? "work" : tab === "releases" ? "releases" : tab === "governance" ? (view === "raid" ? "risks" : "decisions") : null;
  const locked = area ? lvl(area) !== "edit" : readOnly;
  const go = (t: string, extra?: string) => {
    const L = LEGACY[t];
    const patch: Record<string, string | null> = { tab: L ? L[0] : t === "overview" ? null : t, view: L ? L[1] : null, release: null, status: null };
    if (extra) {
      const [k, v] = extra.split("=");
      patch[k!] = v!;
    }
    setQuery(patch);
  };
  const openItem = (itemId: string) => setQuery({ item: itemId });

  const st = projectStats(state, project.id);
  const rel = nextRelease(state, project.id);
  const client = byId(state.clients, project.clientId);
  const lead = byId(state.users, project.leadId);
  const items = state.items.filter((i) => i.projectId === project.id);
  const count = (fn: (x: { projectId: string }) => boolean, list: { projectId: string }[]) => list.filter(fn).length;

  const tabs0: TabDef<TabId>[] = [
    { id: "overview", label: "Overview", icon: <CircleGauge size={15} /> },
    { id: "plan", label: "Plan", icon: <Target size={15} /> },
    { id: "work", label: "Work", icon: <ListTodo size={15} />, count: items.filter((i) => i.type !== "Epic").length },
    { id: "releases", label: "Releases", icon: <Rocket size={15} />, count: count((r) => r.projectId === project.id, state.releases) },
    { id: "governance", label: "Governance", icon: <Landmark size={15} />, count: st.openRaid.length + state.decisions.filter((d) => d.projectId === project.id && !d.supersededBy).length },
    { id: "team", label: "Team & setup", icon: <UsersRound size={15} /> },
  ];
  const tabs = tabs0.filter((t) => !hidden(t.id));
  const sub0: Record<string, { id: string; label: React.ReactNode }[]> = {
    plan: [{ id: "strategy", label: <><Target size={14} /> Strategy</> }, { id: "roadmap", label: <><Waypoints size={14} /> Roadmap</> }],
    work: [{ id: "list", label: <><List size={14} /> List</> }, { id: "board", label: <><Columns3 size={14} /> Board</> }],
    releases: [{ id: "list", label: <><Rocket size={14} /> Releases</> }, { id: "demos", label: <><Presentation size={14} /> Demos{state.demos.filter((d) => d.projectId === project.id && d.status === "Requested").length ? ` · ${state.demos.filter((d) => d.projectId === project.id && d.status === "Requested").length} waiting` : ""}</> }],
    governance: [{ id: "raid", label: <><ShieldAlert size={14} /> Risks · RAID {st.openRaid.length}</> }, { id: "decisions", label: <><Gavel size={14} /> Decisions {state.decisions.filter((d) => d.projectId === project.id && !d.supersededBy).length}</> }],
    team: [{ id: "people", label: <><UsersRound size={14} /> Users & roles</> }, { id: "setup", label: <><Settings2 size={14} /> Setup</> }],
  };
  const sub: typeof sub0 = Object.fromEntries(Object.entries(sub0).map(([k, v]) => [k, k === tab ? v.filter((o) => views.includes(o.id)) : v]));
  const newItem = () => {
    const nid = actions.addItem({ projectId: project.id, title: "Untitled item" });
    openItem(nid);
  };

  return (
    <Page
      crumbs={[{ label: "Projects", href: "/projects" }, { label: project.name }]}
      width="wide"
      skeleton="project"
      projectId={project.id}
    >
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <ProjectIcon letter={project.letter} tone={project.tone} size={44} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em]">{project.name}</h1>
            <p className="mt-0.5 truncate text-[14px] text-muted">{project.description}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
          <StatusTag status={project.status} />
          {client && <Link href={`/clients/${client.id}`} className="text-muted hover:text-text">{client.name}</Link>}
          {lead && <span className="flex items-center gap-1.5 text-muted" title="Project lead"><Avatar name={lead.name} tone={lead.tone} size={20} />{lead.name}</span>}
          {rel && (
            <button type="button" onClick={() => go("releases", `release=${rel.id}`)} className="text-muted hover:text-text">
              Next: v{rel.version} · {rel.phase} · {formatDate(rel.targetDate)}
              {releaseDaysLate(rel) > 0 && <span className="text-tone-red"> · {releaseDaysLate(rel)}d late</span>}
            </button>
          )}
        </div>
      </header>

      {myCustom && access === myCustom.base && (project.members[state.currentUserId] ?? myCustom.base) === myCustom.base ? (
        locked && (
          <p className="-mb-2 flex items-center gap-2 rounded-md bg-callout px-3 py-2 text-[13px]">
            <Eye size={14} /> View only here. As {myCustom.name} you can edit: {(["work", "plan", "releases", "risks", "decisions"] as PermArea[]).filter((a) => lvl(a) === "edit").map((a) => PERM_AREAS.find((x) => x.id === a)!.label.toLowerCase()).join(", ") || "nothing on this project"}.
          </p>
        )
      ) : readOnly && (
        <p className="-mb-2 flex items-center gap-2 rounded-md bg-callout px-3 py-2 text-[13px]">
          <Eye size={14} /> View only. You&apos;re an Observer on this project, so you can read everything here but not change it.
        </p>
      )}
      <Tabs<TabId> label="Project sections" value={tab} onChange={(t) => go(t)} tabs={tabs} className="-mb-3" />

      {sub[tab] && (
        <div className={cx("z-10 -mt-2 flex flex-wrap items-center gap-3", tab === "work" && "sticky top-12 -mx-1 bg-bg/90 px-1 py-2 backdrop-blur-md")}>
          {sub[tab]!.length > 1 && <Segmented label="View" value={view} onChange={(v) => setQuery({ view: v === VIEWS[tab]![0] ? null : v, tab, status: null })} options={sub[tab]!} />}
          <span className="flex-1" />
          {tab === "work" && !readOnly && (
            <Button variant="primary" onClick={newItem} title="New item (N)">
              <Plus size={14} /> New item <Kbd>N</Kbd>
            </Button>
          )}
        </div>
      )}

      {/* Observers read; only the project's manager changes setup. The same rule is enforced again in the store. */}
      <fieldset key={tab + view} disabled={locked || (tab === "team" && view === "setup" && !manager)} className="anim-enter m-0 min-w-0 border-0 p-0">
        {tab === "overview" && <OverviewTab project={project} go={go} />}
        {tab === "plan" && view === "strategy" && <StrategyTab project={project} openItem={openItem} />}
        {tab === "plan" && view === "roadmap" && <RoadmapTab project={project} />}
        {tab === "work" && view === "list" && <BacklogTab key={search.get("status") ?? ""} project={project} openItem={openItem} initial={search.get("status") ? { status: search.get("status")! } : undefined} />}
        {tab === "work" && view === "board" && <BoardTab projectId={project.id} openItem={openItem} />}
        {tab === "releases" && view === "demos" && <DemosTab project={project} focusId={search.get("demo")} />}
        {tab === "releases" && view === "list" && <ReleasesTab project={project} selected={search.get("release")} onSelect={(r) => setQuery({ release: r })} openItem={openItem} />}
        {tab === "governance" && view === "raid" && <RaidTab project={project} />}
        {tab === "governance" && view === "decisions" && <DecisionLog projectId={project.id} focusId={search.get("decision")} />}
        {tab === "team" && view === "people" && <PeopleTab project={project} />}
        {tab === "team" && view === "setup" && <SetupTab project={project} />}
      </fieldset>
      <NewItemKey enabled={tab === "work" && !readOnly} onNew={newItem} />

      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
        <ItemDrawer itemId={search.get("item")} onClose={() => setQuery({ item: null })} />
      </fieldset>
    </Page>
  );
}

function BoardTab({ projectId, openItem }: { projectId: string; openItem: (id: string) => void }) {
  const { state, actions } = useStore();
  const me = useMe();
  const [release, setRelease] = useState("all");
  const [mine, setMine] = useState(false);
  const items = state.items.filter((i) => i.projectId === projectId && i.type !== "Epic" && (release === "all" || (release === "none" ? !i.releaseId : i.releaseId === release)) && (!mine || i.ownerId === me.id));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Release" value={release} onChange={(e) => setRelease(e.target.value)} className="w-auto">
          <option value="all">All releases</option>
          <option value="none">Unplanned</option>
          {state.releases.filter((r) => r.projectId === projectId).map((r) => <option key={r.id} value={r.id}>v{r.version} {r.name}</option>)}
        </Select>
        <Chip on={mine} onClick={() => setMine((m) => !m)}>Mine</Chip>
        <span className="flex-1 text-right text-[13px] text-muted">Drag a card to change its phase. Items reaching the GitHub export phase become issues.</span>
      </div>
      <Kanban
        lanes={ITEM_PHASES.map((p) => ({ id: p, label: p, items: items.filter((i) => i.phase === p) }))}
        onMove={(itemId, lane) => {
          const it = byId(state.items, itemId);
          if (it && it.phase !== lane) actions.updateItem(itemId, { phase: lane as ItemPhase });
        }}
        onOpen={openItem}
      />
    </div>
  );
}

/** Press N anywhere on the Work tab to add an item. */
function NewItemKey({ enabled, onNew }: { enabled: boolean; onNew: () => void }) {
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open], [role=dialog]")) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        onNew();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [enabled, onNew]);
  return null;
}

export default function ProjectPage() {
  return (
    <Suspense>
      <ProjectView />
    </Suspense>
  );
}
