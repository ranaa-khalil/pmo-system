"use client";

import Link from "next/link";
import { useState } from "react";
import { FolderKanban, Plus, Search } from "lucide-react";
import { Page, useShell } from "@/components/shell";
import { Avatar, Button, Chip, EmptyState, Input, PageHeader, ProjectIcon, Progress, Select, StatusTag, Tag } from "@/components/ui";
import { useStore } from "@/lib/store";
import { formatDate } from "@/lib/dates";
import { byId, healthTone, nextRelease, projectStats, releaseDaysLate } from "@/lib/selectors";
import { RACI_ROLES } from "@/lib/types";

export default function ProjectsPage() {
  const { state } = useStore();
  const { newProject, canCreateProject } = useShell();
  const [status, setStatus] = useState<"all" | "Active" | "On hold" | "Completed">("all");
  const [client, setClient] = useState("all");
  const [q, setQ] = useState("");
  const shown = state.projects.filter((p) => (status === "all" || p.status === status) && (client === "all" || p.clientId === client) && (!q || p.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <Page crumbs={[{ label: "All projects" }]} width="wide" actions={canCreateProject ? <Button variant="primary" onClick={newProject}><Plus size={14} /> New project</Button> : undefined}>
      <PageHeader title="Projects" lead={`${state.projects.filter((p) => p.status === "Active").length} active across ${new Set(state.projects.map((p) => p.clientId)).size} clients`} />
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "Active", "On hold", "Completed"] as const).map((s) => (
          <Chip key={s} on={status === s} onClick={() => setStatus(s)}>{s === "all" ? "All" : s} {s === "all" ? state.projects.length : state.projects.filter((p) => p.status === s).length}</Chip>
        ))}
        <Select aria-label="Client" value={client} onChange={(e) => setClient(e.target.value)} className="w-auto">
          <option value="all">All clients</option>
          {state.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <label className="relative">
          <span className="sr-only">Search projects</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-44 pl-8" />
        </label>
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<FolderKanban size={22} />} title="No projects match" body="Change the filters, or start a new project." action={<Button variant="primary" onClick={newProject}>New project</Button>} />
      ) : (
        <div className="stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => {
            const st = projectStats(state, p.id);
            const rel = nextRelease(state, p.id);
            const late = rel ? releaseDaysLate(rel) : 0;
            const people = Array.from(new Set(RACI_ROLES.map((r) => p.roles[r]).filter(Boolean))) as string[];
            return (
              <Link key={p.id} href={`/projects/${p.id}`} className="lift flex flex-col gap-3 rounded-lg border border-line p-4 hover:border-faint">
                <div className="flex items-center gap-3">
                  <ProjectIcon letter={p.letter} tone={p.tone} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{p.name}</div>
                    <div className="truncate text-xs text-muted">{byId(state.clients, p.clientId)?.name}</div>
                  </div>
                  <StatusTag status={p.status} />
                </div>
                <p className="line-clamp-2 min-h-[2.5em] text-[13px] text-muted">{p.description || "No description yet."}</p>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span className="tabular-nums">{st.done} of {st.total} items shipped</span>
                    <Tag tone={healthTone(st.health)} className="h-5 px-1.5 text-[11px]">Health {st.health}%</Tag>
                  </div>
                  <Progress value={st.total ? st.done / st.total : 0} tone="green" label={`${p.name} progress`} />
                </div>
                <div className="flex items-center gap-2 border-t border-line pt-3 text-xs text-muted">
                  {rel ? (
                    <span className="min-w-0 flex-1 truncate">
                      v{rel.version} · {rel.phase} · {formatDate(rel.targetDate, { year: false })}
                      {late > 0 && <span className="text-tone-red"> · {late}d late</span>}
                    </span>
                  ) : (
                    <span className="flex-1">No release planned</span>
                  )}
                  {st.overdue.length > 0 && <Tag tone="orange" className="h-5 px-1.5 text-[11px]">{st.overdue.length} overdue</Tag>}
                  <span className="flex -space-x-1.5">
                    {people.slice(0, 4).map((uid) => {
                      const u = byId(state.users, uid)!;
                      return <Avatar key={uid} name={u.name} tone={u.tone} size={20} ring />;
                    })}
                  </span>
                </div>
              </Link>
            );
          })}
          {canCreateProject && (
          <button type="button" onClick={newProject} className="press flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line text-sm text-muted hover:bg-hover hover:text-text">
            <Plus size={18} />
            New project
          </button>
          )}
        </div>
      )}
    </Page>
  );
}
