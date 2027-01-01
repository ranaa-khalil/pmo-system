"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, ArrowRight, BookOpen, ExternalLink, FileText, PenTool, FolderOpen, GitBranch, Globe, Link2, Plus, X } from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { formatDate, formatDateTime } from "@/lib/dates";
import { byId, gateChecks, gateKeeper, nextRelease, nextReleasePhase, projectStats, releaseDaysLate, selfApprovalRoles, needsYou } from "@/lib/selectors";
import { RACI_ROLES, RELEASE_PHASES, type Project, type Resource } from "@/lib/types";
import { Avatar, Button, Callout, Hint, IconButton, Input, SectionTitle, Select, StatCard, StatusTag, Tag, cx } from "../ui";

const RES_ICON: Record<Resource["kind"], React.ReactNode> = {
  Brief: <BookOpen size={15} />,
  Docs: <FileText size={15} />,
  Figma: <PenTool size={15} />,
  Drive: <FolderOpen size={15} />,
  Other: <Link2 size={15} />,
};

export function OverviewTab({ project, go }: { project: Project; go: (tab: string, extra?: string) => void }) {
  const { state, actions } = useStore();
  const me = useMe();
  const st = projectStats(state, project.id);
  const rel = nextRelease(state, project.id);
  const self = selfApprovalRoles(project);
  const mine = needsYou(state, me.id).filter((n) => n.projectId === project.id);
  const activity = state.activity.filter((a) => a.projectId === project.id).slice(0, 5);
  const [adding, setAdding] = useState(false);
  const [res, setRes] = useState<{ kind: Resource["kind"]; label: string; url: string }>({ kind: "Docs", label: "", url: "" });

  return (
    <div className="flex flex-col gap-8">
      <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label={<span className="inline-flex items-center gap-0.5">Health <Hint term="health" side="bottom" /></span>} value={`${st.health}%`} tone={st.health < 50 ? "red" : st.health >= 80 ? "green" : undefined} caption={st.health >= 80 ? "On track" : st.health >= 50 ? "Needs attention" : "At risk"} />
        <StatCard label="Items shipped" value={st.done} unit={`of ${st.total}`} caption={`${st.donePct}% · in a released version`} onClick={() => go("backlog")} />
        <StatCard label="Overdue" value={st.overdue.length} tone={st.overdue.length ? "red" : undefined} caption="Release target passed" onClick={() => go("backlog", "status=overdue")} />
        <StatCard label="Blocked" value={st.blocked.length} caption={st.blocked[0]?.title ?? "Nothing blocked"} onClick={() => go("backlog", "status=Blocked")} />
        <StatCard label="KPIs on target" value={st.kpisOnTarget} unit={`of ${st.kpis.length}`} caption={st.objectivesNoKpi ? `${st.objectivesNoKpi} goals unmeasured` : "Every goal measured"} onClick={() => go("strategy")} />
        <StatCard label={<span title="Risks, assumptions, issues and dependencies">Open RAID</span>} value={st.openRaid.length} caption={st.openRaid.filter((r) => r.severity === "High" || r.severity === "Critical").length + " high or critical"} onClick={() => go("raid")} />
      </div>

      {self.length > 0 && (
        <Callout icon={<AlertTriangle size={18} />} action={<Button size="sm" onClick={() => go("people")}>Fix roles</Button>}>
          <strong className="font-semibold">{byId(state.users, project.roles["Tech Lead"])?.name} would approve their own work</strong> as Tech Lead and {self.join(" and ")}. Give {self.length > 1 ? "those roles" : "that role"} to someone else.
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="flex flex-col gap-3">
          <SectionTitle right={<button type="button" onClick={() => go("releases")} className="text-[13px] text-link hover:underline">All releases</button>}>Next release</SectionTitle>
          {rel ? (
            <button type="button" onClick={() => go("releases", `release=${rel.id}`)} className="lift flex flex-col gap-3 rounded-lg border border-line p-4 text-left hover:border-faint">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-base font-semibold">v{rel.version}</span>
                <span className="text-muted">{rel.name}</span>
                <StatusTag status={rel.phase} />
                <span className="flex-1" />
                <span className="text-[13px] text-muted">
                  Target {formatDate(rel.targetDate)}
                  {releaseDaysLate(rel) > 0 && <span className="text-tone-red"> · {releaseDaysLate(rel)} days late</span>}
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {RELEASE_PHASES.map((ph, i) => (
                  <span key={ph} title={ph} className={cx("h-1.5 rounded-full", i < RELEASE_PHASES.indexOf(rel.phase) ? "bg-fill-green" : i === RELEASE_PHASES.indexOf(rel.phase) ? "bg-accent" : "bg-tone-gray-bg")} />
                ))}
              </div>
              {rel.gate ? (
                (() => {
                  const checks = gateChecks(state, rel);
                  const ok = checks.filter((c) => c.passed).length;
                  const k = gateKeeper(state, rel);
                  return (
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <Tag tone="purple">Gate</Tag>
                      <span className="flex-1 text-muted">
                        {rel.phase} → {nextReleasePhase(rel.phase)} waits on {k?.role} ({byId(state.users, k?.userId)?.name ?? "unassigned"}) · {ok} of {checks.length} checks met
                      </span>
                      <ArrowRight size={14} className="text-faint" />
                    </div>
                  );
                })()
              ) : (
                <span className="text-[13px] text-muted">No approval requested yet.</span>
              )}
            </button>
          ) : (
            <p className="text-sm text-muted">No release planned. <button type="button" className="text-link hover:underline" onClick={() => go("releases")}>Plan one</button></p>
          )}

          {mine.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              <h3 className="text-[13px] font-semibold">Needs you here <span className="font-normal text-muted">{mine.length}</span></h3>
              <ul className="flex flex-col">
                {mine.slice(0, 4).map((n) => (
                  <li key={n.key}>
                    <Link href={n.href} className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-hover">
                      <Tag tone={n.kind === "Approval" ? "purple" : n.kind === "Blocked" ? "red" : "orange"}>{n.kind}</Tag>
                      <span className="min-w-0 flex-1 truncate">{n.title}</span>
                      <span className="shrink-0 text-xs text-muted">{n.since}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              {mine.length > 4 && <Link href="/" className="text-[13px] text-link hover:underline">+{mine.length - 4} more on Home</Link>}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle right={<IconButton label="Add resource" className="size-7" onClick={() => setAdding((a) => !a)}><Plus size={15} /></IconButton>}>Resources</SectionTitle>
          <ul className="flex flex-col">
            <li>
              {project.github.connected ? (
                <a href={`https://github.com/${project.github.repo}`} target="_blank" rel="noreferrer" className="group flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-hover">
                  <GitBranch size={15} className="text-muted" />
                  <span className="flex-1 truncate">{project.github.repo}</span>
                  <span className="text-xs text-muted">{project.github.lastSync ? `synced ${formatDateTime(project.github.lastSync)}` : ""}</span>
                </a>
              ) : (
                <button type="button" onClick={() => go("setup")} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm text-muted hover:bg-hover hover:text-text">
                  <GitBranch size={15} /> Connect a GitHub repository
                </button>
              )}
            </li>
            {project.resources.map((r) => (
              <li key={r.id} className="group flex items-center rounded-md hover:bg-hover">
                <a href={r.url} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-sm">
                  <span className="text-muted">{RES_ICON[r.kind]}</span>
                  <span className="flex-1 truncate">{r.label}</span>
                  <ExternalLink size={12} className="text-faint opacity-0 group-hover:opacity-100" />
                </a>
                <IconButton label={`Remove ${r.label}`} className="mr-1 size-6 opacity-0 group-hover:opacity-100" onClick={() => actions.updateProject(project.id, { resources: project.resources.filter((x) => x.id !== r.id) }, true)}>
                  <X size={13} />
                </IconButton>
              </li>
            ))}
            {project.environments.map((e) => (
              <li key={e.id}>
                <a href={e.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-hover">
                  <Globe size={15} className="text-muted" />
                  <span className="flex-1 truncate">{e.name}</span>
                  <StatusTag status={e.status} />
                </a>
              </li>
            ))}
            {project.resources.length === 0 && !adding && (
              <li className="px-2 py-2 text-[13px] text-muted">
                No brief, requirements or designs linked yet.{" "}
                <button type="button" className="text-link hover:underline" onClick={() => setAdding(true)}>Add a link</button>
              </li>
            )}
          </ul>
          {adding && (
            <form
              className="anim-enter flex flex-col gap-2 rounded-lg border border-line p-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!res.url.trim()) return;
                actions.updateProject(project.id, { resources: [...project.resources, { id: `rs-${Date.now()}`, kind: res.kind, label: res.label.trim() || res.kind, url: res.url.trim() }] }, true);
                setRes({ kind: "Docs", label: "", url: "" });
                setAdding(false);
              }}
            >
              <div className="flex gap-2">
                <Select aria-label="Kind" value={res.kind} onChange={(e) => setRes({ ...res, kind: e.target.value as Resource["kind"] })} className="w-28">
                  {(["Brief", "Docs", "Figma", "Drive", "Other"] as const).map((k) => <option key={k}>{k}</option>)}
                </Select>
                <Input aria-label="Label" value={res.label} onChange={(e) => setRes({ ...res, label: e.target.value })} placeholder="Label" />
              </div>
              <Input aria-label="URL" type="url" autoFocus value={res.url} onChange={(e) => setRes({ ...res, url: e.target.value })} placeholder="https://" />
              <div className="flex justify-end gap-2">
                <Button size="sm" onClick={() => setAdding(false)}>Cancel</Button>
                <Button size="sm" type="submit" variant="primary" disabled={!res.url.trim()}>Add</Button>
              </div>
            </form>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          <SectionTitle right={<button type="button" onClick={() => go("people")} className="text-[13px] text-link hover:underline">Manage</button>}>Gate owners</SectionTitle>
          <ul className="flex flex-col">
            {RACI_ROLES.map((r) => {
              const u = byId(state.users, project.roles[r]);
              return (
                <li key={r} className="flex items-center gap-3 border-b border-line py-2 text-sm last:border-b-0">
                  <span className="w-36 shrink-0 text-muted">{r}</span>
                  {u ? (
                    <span className="flex min-w-0 flex-1 items-center gap-2"><Avatar name={u.name} tone={u.tone} size={20} /><span className="truncate">{u.name}</span></span>
                  ) : (
                    <span className="flex-1 text-muted">Unassigned</span>
                  )}
                  {self.includes(r) && <Tag tone="orange">Self-approval</Tag>}
                </li>
              );
            })}
          </ul>
        </section>
        <section className="flex flex-col gap-3">
          <SectionTitle>Recent activity</SectionTitle>
          {activity.length === 0 ? (
            <p className="text-sm text-muted">No activity yet.</p>
          ) : (
            <ul className="flex flex-col">
              {activity.map((a) => {
                const u = byId(state.users, a.actorId);
                return (
                  <li key={a.id} className="flex items-start gap-3 py-2 text-sm">
                    <Avatar name={u?.name ?? a.actorId.replace(/^client:/, "")} tone={u?.tone ?? "orange"} size={22} />
                    <span className="min-w-0 flex-1"><span className="font-medium">{u?.name ?? `${a.actorId.replace(/^client:/, "")} (client)`}</span> {a.text}</span>
                    <time className="shrink-0 text-xs text-muted" dateTime={a.at}>{formatDateTime(a.at)}</time>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
