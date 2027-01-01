"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarClock, CircleAlert, Mail, Pause, Pencil, Play, Send, Trash2 } from "lucide-react";
import { Button, ConfirmButton, Tag } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { Schedule } from "@/lib/report-types";
import { cadenceLabel } from "@/lib/reporting";
import { AudienceTag, ScheduleDialog, scopeLabel, viewHref } from "./common";
import { formatDateTime } from "@/lib/dates";

export function ScheduleRow({ s, showOwner }: { s: Schedule; showOwner?: boolean }) {
  const { state, actions, toast } = useStore();
  const rep = useReporting();
  const [edit, setEdit] = useState(false);
  const t = rep.templates.find((x) => x.id === s.templateId) ?? rep.templates.find((x) => x.replaces === s.templateId);
  const owner = state.users.find((u) => u.id === s.ownerId);
  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3">
      <CalendarClock size={16} className="mt-0.5 text-faint" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {t ? (
            <Link href={viewHref(t.id, s.scope)} className="font-medium hover:underline">
              {t.name}
            </Link>
          ) : (
            <span className="font-medium text-muted">Template removed</span>
          )}
          <span className="text-muted">· {scopeLabel(state, s.scope)}</span>
          {!s.personal && <AudienceTag a={s.audience} />}
          {s.paused && <Tag tone="orange">Paused</Tag>}
          {s.lastStatus === "failed" && (
            <Tag tone="red">
              <CircleAlert size={11} /> Last run failed
            </Tag>
          )}
        </div>
        <p className="mt-0.5 text-[13px] text-muted">
          {cadenceLabel(s)}
          {s.paused ? "" : ` · next ${formatDateTime(s.nextRunAt)}`}
          {s.lastRunAt ? ` · last ${formatDateTime(s.lastRunAt)}` : " · not run yet"}
        </p>
        {!s.personal && (
          <p className="text-[13px] text-muted">
            <Mail size={12} className="mr-1 inline" />
            {s.recipients.map((r) => (r.kind === "user" ? state.users.find((u) => u.id === r.id)?.name ?? r.id : r.id)).join(", ")}
            {showOwner && owner ? ` · owner ${owner.name}` : ""}
          </p>
        )}
      </div>
      <div className="flex gap-1">
        {!s.personal && rep.can("send") && (
          <Button size="sm" variant="ghost" onClick={() => (actions.runSchedules(rep.system, s.id) ? toast("Sent now · saved to Sent reports", { tone: "success" }) : toast("Couldn't run it · the owner has been notified", { tone: "error" }))}>
            <Send size={13} /> Run now
          </Button>
        )}
        {t && (
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)} aria-label="Edit schedule">
            <Pencil size={13} />
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => actions.pauseSchedule(s.id, !s.paused)} aria-label={s.paused ? "Resume" : "Pause"}>
          {s.paused ? <Play size={13} /> : <Pause size={13} />}
        </Button>
        <ConfirmButton size="sm" variant="ghost" danger title={s.personal ? "Unsubscribe?" : "Delete this schedule?"} body={s.personal ? "You'll stop getting this report by email." : "Reports already sent stay in the archive."} confirm={s.personal ? "Unsubscribe" : "Delete"} onConfirm={() => actions.deleteSchedule(s.id)} aria-label="Delete">
          <Trash2 size={13} />
        </ConfirmButton>
      </div>
      {edit && t && <ScheduleDialog open onClose={() => setEdit(false)} t={t} scope={s.scope} audience={s.audience} existing={s} />}
    </li>
  );
}

