"use client";

import { useState, type ReactNode } from "react";
import { GitBranch, Link2, MessageSquare } from "lucide-react";
import { useStore } from "@/lib/store";
import { byId, isItemOverdue } from "@/lib/selectors";
import type { BacklogItem } from "@/lib/types";
import { ReqIndicators } from "./req-indicators";
import { Avatar, PriorityIcon, ProjectIcon, ScrollFade, SignalTag, Tip, TypeIcon, cx } from "./ui";

export interface Lane {
  id: string;
  label: ReactNode;
  items: BacklogItem[];
  tone?: "red";
}

/** Drag cards between lanes; dropping calls onMove with the lane id. */
export function Kanban({ lanes, onMove, onOpen, showProject }: { lanes: Lane[]; onMove: (itemId: string, laneId: string) => void; onOpen: (id: string) => void; showProject?: boolean }) {
  const { state } = useStore();
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  return (
    <ScrollFade className="-mx-1 pb-2">
      <div className="grid auto-cols-[minmax(228px,1fr)] grid-flow-col items-start gap-2.5 px-1">
        {lanes.map((lane) => (
          <section
            key={lane.id}
            aria-label={typeof lane.label === "string" ? lane.label : lane.id}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(lane.id);
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData("text/plain");
              if (id) onMove(id, lane.id);
              setOver(null);
              setDragging(null);
            }}
            className={cx("flex min-w-0 flex-col gap-1.5 rounded-lg p-1 transition-colors duration-150", over === lane.id && "bg-hover")}
          >
            <div className="flex items-center gap-2 px-1 py-1">
              <div className="min-w-0 flex-1 truncate text-[13px] font-medium text-muted">{lane.label}</div>
              <span className="text-xs tabular-nums text-muted">{lane.items.length}</span>
            </div>
            {lane.items.map((it) => {
              const p = byId(state.projects, it.projectId);
              const owner = byId(state.users, it.ownerId);
              const late = isItemOverdue(state, it);
              const rel = byId(state.releases, it.releaseId);
              return (
                <article
                  key={it.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", it.id);
                    e.dataTransfer.effectAllowed = "move";
                    setDragging(it.id);
                  }}
                  onDragEnd={() => setDragging(null)}
                  onClick={() => onOpen(it.id)}
                  onKeyDown={(e) => e.key === "Enter" && onOpen(it.id)}
                  tabIndex={0}
                  className={cx(
                    "group flex cursor-pointer flex-col gap-2 rounded-md border border-line bg-bg p-2.5 text-left shadow-[0_1px_2px_rgba(15,15,15,0.04)] transition-colors hover:bg-side active:cursor-grabbing",
                    dragging === it.id && "rotate-[1.5deg] opacity-60",
                  )}
                >
                  <div className="flex items-start gap-1.5 text-sm font-medium leading-snug">
                    <span className="mt-[3px]"><TypeIcon type={it.type} size={13} /></span>
                    <span className="min-w-0 flex-1">{it.title}</span>
                  </div>
                  {(it.status === "Blocked" || late) && (
                    <div><SignalTag blocked={it.status === "Blocked"} overdue={late} /></div>
                  )}
                  <div className="flex items-center gap-2 whitespace-nowrap text-xs text-muted">
                    {showProject && p && (
                      <Tip text={p.name}>
                        <ProjectIcon letter={p.letter} tone={p.tone} size={16} />
                      </Tip>
                    )}
                    <span className="tabular-nums" title={rel ? `${it.code} · release v${rel.version}` : it.code}>{it.code}</span>
                    {rel && !showProject && <span>· v{rel.version}</span>}
                    {(it.phase === "Requirements" || it.phase === "Design") && <ReqIndicators item={it} />}
                    <span className="flex-1" />
                    {it.github && <span className="flex items-center gap-0.5" title={`GitHub issue #${it.github.number} · ${it.github.state}`}><GitBranch size={11} />{it.github.number}</span>}
                    {it.dependsOn.length > 0 && <span title={`Depends on ${it.dependsOn.length} item${it.dependsOn.length > 1 ? "s" : ""}`}><Link2 size={11} aria-label="Has dependencies" /></span>}
                    {it.comments.length > 0 && <span className="flex items-center gap-0.5" title={`${it.comments.length} comments`}><MessageSquare size={11} />{it.comments.length}</span>}
                    <PriorityIcon priority={it.priority} />
                    {owner && <Avatar name={owner.name} tone={owner.tone} size={20} />}
                  </div>
                </article>
              );
            })}
            {lane.items.length === 0 && <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-faint">Drop items here</div>}
          </section>
        ))}
      </div>
    </ScrollFade>
  );
}
