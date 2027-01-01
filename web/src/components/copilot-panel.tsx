"use client";

import { usePathname } from "next/navigation";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Sparkles, X } from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { ask, briefing, type Answer, type Proposal } from "@/lib/copilot";
import { byId } from "@/lib/selectors";
import { Button, Drawer, Select, Tag, cx } from "./ui";

type Msg = { id: string; role: "user" | "copilot"; text: string; answer?: Answer; status?: "pending" | "applied" | "rejected" };

/** Suggested questions change with where you are. */
function promptsFor(path: string, tab: string | null): string[] {
  if (path.startsWith("/projects/")) {
    if (tab === "releases") return ["Is the gate ready?", "What's blocking the release?", "What changed since scope was frozen?", "Brief me"];
    if (tab === "backlog" || tab === "board") return ["What's overdue?", "Blocked items", "Which items have no criteria?", "Brief me"];
    if (tab === "raid") return ["Biggest risks", "Blocked items", "Brief me"];
    if (tab === "strategy") return ["Which KPIs are off target?", "What isn't linked to a KPI?", "Brief me"];
    return ["Brief me on this project", "Is the gate ready?", "What's overdue?", "Recent decisions"];
  }
  if (path.startsWith("/decisions")) return ["Recent decisions", "Which decisions were superseded?", "Brief me"];
  if (path.startsWith("/tasks")) return ["What's overdue?", "Brief me"];
  if (path.startsWith("/work")) return ["Blocked items", "What's overdue?", "Brief me"];
  return ["Brief me", "Pending approvals", "What's overdue?", "Blocked items", "Recent decisions"];
}

export function CopilotPanel({ open, projectId, onClose, onScope }: { open: boolean; projectId: string | null; onClose: () => void; onScope: (id: string | null) => void }) {
  const { state, actions } = useStore();
  const me = useMe();
  const pathname = usePathname();
  const [tabParam, setTabParam] = useState<string | null>(null);
  useEffect(() => {
    if (open) setTabParam(new URLSearchParams(window.location.search).get("tab"));
  }, [open, pathname]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const ai = state.integrations.ai;
  const scope = byId(state.projects, projectId);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs, thinking]);

  const send = (q: string) => {
    if (!q.trim() || thinking) return;
    if (ai.used >= ai.limit) return;
    const id = String(Date.now());
    setMsgs((m) => [...m, { id, role: "user", text: q }]);
    setText("");
    setThinking(true);
    window.setTimeout(() => {
      const answer = /^brief/i.test(q.trim()) ? briefing(state, me.id, projectId) : ask(state, me.id, q, projectId);
      actions.useAi(1);
      setMsgs((m) => [...m, { id: id + "a", role: "copilot", text: answer.text, answer, status: answer.proposal ? "pending" : undefined }]);
      setThinking(false);
    }, 700);
  };

  const apply = (m: Msg, p: Proposal) => {
    if (p.kind === "phase") actions.updateItem(p.itemId, { phase: p.phase });
    if (p.kind === "items") p.items.forEach((it) => actions.addItem({ projectId: p.projectId, title: it.title, type: it.type, source: "Copilot" }));
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, status: "applied" } : x)));
  };
  const reject = (m: Msg) => setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, status: "rejected" } : x)));

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={440}
      label="PMO Copilot"
      title={
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-tone-purple" />
            <span className="font-semibold">PMO Copilot</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <label className="flex items-center gap-1.5">
              Scope
              <Select value={projectId ?? ""} onChange={(e) => onScope(e.target.value || null)} className="h-6 w-auto py-0 text-xs">
                <option value="">All my projects</option>
                {state.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
            <span title="AI calls used this month on your plan" className={cx("tabular-nums", ai.used / ai.limit > 0.8 && "text-tone-orange")}>
              {ai.used.toLocaleString()} / {ai.limit.toLocaleString()} AI calls
            </span>
          </div>
        </div>
      }
      footer={
        <form
          className="flex w-full items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            rows={Math.min(6, Math.max(1, text.split("\n").length))}
            placeholder="Ask, paste kickoff notes, or say “move Uptime status page to Testing”"
            aria-label="Message Copilot"
            className="max-h-40 min-h-9 flex-1 resize-none rounded-md border border-line bg-bg px-3 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
          />
          <Button type="submit" variant="primary" className="size-9 px-0" disabled={!text.trim() || thinking} aria-label="Send">
            <ArrowUp size={16} />
          </Button>
        </form>
      }
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {msgs.length === 0 && (
          <div className="anim-enter flex flex-col gap-3">
            <p className="text-sm leading-relaxed text-muted">
              I read your {scope ? scope.name : "projects"} and answer from them, with sources. I never change anything on my own: every change I suggest waits for you to confirm.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {promptsFor(pathname, tabParam).map((p) => (
                <button key={p} type="button" onClick={() => send(p)} className="press rounded-full border border-line px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-text">
                  {p}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setText("Kickoff notes:\n- Faculty admins can export usage as CSV\n- As a researcher I want GPU quotas\n- Fix broken invoice totals\n")}
                className="press rounded-full border border-dashed border-line px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-text"
              >
                Paste kickoff notes
              </button>
            </div>
          </div>
        )}
        {msgs.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="anim-enter ml-8 self-end whitespace-pre-wrap rounded-lg bg-active px-3.5 py-2 text-sm">
              {m.text}
            </div>
          ) : (
            <div key={m.id} className="anim-enter mr-4 flex flex-col gap-2.5">
              <div className="whitespace-pre-wrap px-0.5 text-sm leading-relaxed">{m.text}</div>
              {m.answer?.sources.length ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  Sources:
                  {m.answer.sources.map((s) => (
                    <Link key={s.href + s.label} href={s.href} onClick={onClose} className="rounded border border-line px-1.5 py-0.5 hover:bg-hover hover:text-text">
                      {s.label}
                    </Link>
                  ))}
                </div>
              ) : null}
              {m.answer?.proposal && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2.5">
                  <Tag tone="blue">Proposal</Tag>
                  <span className="min-w-0 flex-1 text-[13px]">{m.answer.proposal.label}</span>
                  {m.status === "pending" ? (
                    <>
                      <Button size="sm" onClick={() => reject(m)}>
                        <X size={13} /> Reject
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => apply(m, m.answer!.proposal!)}>
                        <Check size={13} /> Confirm
                      </Button>
                    </>
                  ) : (
                    <Tag tone={m.status === "applied" ? "green" : "gray"}>{m.status === "applied" ? "Applied" : "Rejected"}</Tag>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {thinking && (
          <div className="flex items-center gap-1.5 px-1 text-muted" aria-label="Copilot is thinking">
            {[0, 1, 2].map((i) => (
              <span key={i} className="anim-pulse size-1.5 rounded-full bg-faint" style={{ animationDelay: `${i * 160}ms` }} />
            ))}
          </div>
        )}
        {ai.used >= ai.limit && <p className="text-[13px] text-tone-red">You've used this month's AI calls. An admin can raise the limit in Settings → Integrations.</p>}
        <div ref={endRef} />
      </div>
    </Drawer>
  );
}
