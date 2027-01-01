"use client";

import { useState } from "react";
import { CalendarCheck, CalendarClock, Check, Presentation, X } from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { byId, canManage, projectAccess } from "@/lib/selectors";
import type { DemoRequest, Project } from "@/lib/types";
import { DEMO_TONE, fmtSlot, nextSlot } from "@/lib/demo";
import { relative } from "@/lib/dates";
import { Avatar, Button, Chip, cx, EmptyState, Input, Tag } from "../ui";

type Filter = "open" | "scheduled" | "closed";

/** Demo requests from the client: the project manager confirms a time or proposes another. */
export function DemosTab({ project, focusId }: { project: Project; focusId: string | null }) {
  const { state, fullState } = useStore();
  const me = useMe();
  const manager = canManage(projectAccess(fullState, me.id, project));
  const all = state.demos.filter((d) => d.projectId === project.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const groups: Record<Filter, DemoRequest[]> = {
    open: all.filter((d) => d.status === "Requested" || d.status === "New time proposed"),
    scheduled: all.filter((d) => d.status === "Scheduled").sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? "")),
    closed: all.filter((d) => d.status === "Done" || d.status === "Cancelled"),
  };
  const focused = focusId ? all.find((d) => d.id === focusId) : null;
  const [filter, setFilter] = useState<Filter>(focused ? (focused.status === "Scheduled" ? "scheduled" : focused.status === "Done" || focused.status === "Cancelled" ? "closed" : "open") : groups.open.length ? "open" : "scheduled");
  const list = groups[filter];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip on={filter === "open"} onClick={() => setFilter("open")}>Waiting {groups.open.length}</Chip>
        <Chip on={filter === "scheduled"} onClick={() => setFilter("scheduled")}>Scheduled {groups.scheduled.length}</Chip>
        <Chip on={filter === "closed"} onClick={() => setFilter("closed")}>Held or cancelled {groups.closed.length}</Chip>
        <span className="flex-1" />
        <span className="text-[13px] text-muted">{manager ? "Clients request demos from their portal. Confirm one of their times or propose another." : "Only the project's manager can confirm or reschedule demos."}</span>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={<Presentation size={22} />} title={filter === "open" ? "No demo requests waiting" : filter === "scheduled" ? "Nothing scheduled" : "None yet"} body="When the client asks for a demo in their portal, it appears here." />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((d) => <DemoRow key={d.id} d={d} manager={manager} focused={d.id === focusId} />)}
        </ul>
      )}
    </div>
  );
}

function DemoRow({ d, manager, focused }: { d: DemoRequest; manager: boolean; focused: boolean }) {
  const { fullState: state, actions } = useStore();
  const client = byId(state.users, d.requestedBy);
  const rel = byId(state.releases, d.releaseId);
  const items = d.itemIds.map((id) => byId(state.items, id)).filter(Boolean);
  const [link, setLink] = useState(d.link);
  const [propose, setPropose] = useState<{ at: string; note: string } | null>(null);
  const [err, setErr] = useState("");
  const past = d.scheduledAt ? new Date(d.scheduledAt) < new Date() : false;
  const run = (e: string | null) => (e ? setErr(e) : (setErr(""), setPropose(null)));
  return (
    <li className={cx("flex flex-col gap-3 rounded-lg border p-4", focused ? "border-text" : "border-line")}>
      <div className="flex flex-wrap items-center gap-2">
        {client && <Avatar name={client.name} tone={client.tone} size={24} />}
        <span className="font-medium">{client?.name ?? "Client"}</span>
        <span className="text-[13px] text-muted">asked {relative(d.createdAt.slice(0, 10))}</span>
        <Tag tone={DEMO_TONE[d.status]}>{d.status}</Tag>
        <span className="flex-1" />
        <span className="text-[13px] text-muted">{d.durationMin} min · {d.format}</span>
      </div>
      <div>
        <p className="text-sm">{d.scope}</p>
        {(rel || items.length > 0) && (
          <p className="mt-1 text-[13px] text-muted">
            {rel ? `Release v${rel.version} ${rel.name}` : ""}
            {items.length ? `${rel ? " · " : ""}${items.map((i) => i!.title).join(", ")}` : ""}
          </p>
        )}
      </div>

      {d.status === "Requested" && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Times that suit the client</span>
          <ul className="flex flex-col gap-1.5">
            {d.slots.map((s) => {
              const gone = new Date(s) <= new Date();
              return (
                <li key={s} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <CalendarClock size={14} className="text-muted" />
                  <span className={cx("min-w-[160px]", gone && "text-faint line-through")}>{fmtSlot(s)}</span>
                  {manager && !gone && (
                    <Button size="sm" variant="primary" onClick={() => run(actions.scheduleDemo(d.id, s, link))}>
                      <Check size={13} /> Confirm this time
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {manager && d.format === "Online" && <Input aria-label="Meeting link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Meeting link (optional), sent with the confirmation" className="max-w-md" />}
        </div>
      )}
      {d.status === "New time proposed" && d.proposedAt && <p className="text-[13px] text-muted">You proposed {fmtSlot(d.proposedAt)}. Waiting for {client?.name.split(" ")[0] ?? "the client"} to accept or suggest other times.</p>}
      {d.status === "Scheduled" && d.scheduledAt && (
        <p className="flex flex-wrap items-center gap-2 rounded-md bg-tone-green-bg px-3 py-2 text-[13px] text-tone-green">
          <CalendarCheck size={14} /> {fmtSlot(d.scheduledAt)}
          {d.link && <> · <a href={d.link} target="_blank" rel="noreferrer" className="underline">{d.link}</a></>}
        </p>
      )}

      {manager && (d.status === "Requested" || d.status === "New time proposed" || d.status === "Scheduled") && (
        <div className="flex flex-wrap items-center gap-2">
          {propose === null ? (
            <>
              <Button size="sm" onClick={() => setPropose({ at: nextSlot(3), note: "" })}>
                <CalendarClock size={13} /> {d.status === "Scheduled" ? "Reschedule" : "Propose another time"}
              </Button>
              {d.status === "Scheduled" && past && (
                <Button size="sm" variant="primary" onClick={() => actions.completeDemo(d.id)}>
                  <Check size={13} /> Mark as held
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => actions.cancelDemo(d.id)}>
                <X size={13} /> Cancel
              </Button>
            </>
          ) : (
            <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); run(actions.proposeDemoTime(d.id, propose.at, propose.note)); }}>
              <Input type="datetime-local" aria-label="New time" value={propose.at} onChange={(e) => setPropose({ ...propose, at: e.target.value })} className="w-56" />
              <Input aria-label="Reason" autoFocus value={propose.note} onChange={(e) => setPropose({ ...propose, note: e.target.value })} placeholder="Why, in a line (the client sees it)" className="min-w-[220px] flex-1" />
              <Button size="sm" type="submit" variant="primary">Send to client</Button>
              <Button size="sm" onClick={() => setPropose(null)}>Cancel</Button>
            </form>
          )}
        </div>
      )}
      {err && <p className="text-[13px] text-tone-red">{err}</p>}

      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted">History · {d.history.length}</summary>
        <ol className="mt-2 flex flex-col gap-1 border-l border-line pl-3">
          {d.history.map((h, i) => (
            <li key={i}>
              <span className="text-muted">{new Date(h.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {byId(state.users, h.by)?.name ?? "Someone"}:</span> {h.text}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}
