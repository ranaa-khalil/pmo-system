"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarCheck, Check, CheckCircle2, ChevronRight, ExternalLink, FlaskConical, Menu, MessageSquare, Send, Presentation, ClipboardCheck, FileText, Gavel, ListChecks, LogOut, MessageSquarePlus, Rocket, ShieldCheck, X } from "lucide-react";
import { useStore } from "@/lib/store";
import type { SentReport } from "@/lib/report-types";
import { SentReportView } from "@/components/reports/sent-view";
import { formatDate, formatDateTime } from "@/lib/dates";
import { byId, clientProjectIds, isItemDone, isShipped, isValidated } from "@/lib/selectors";
import { RELEASE_PHASES, type BacklogItem, type Client, type PortalShare, type Release } from "@/lib/types";
import { Avatar, Button, Drawer, Field, Input, Logo, Modal, ProjectIcon, StatusTag, Tag, Textarea, cx } from "@/components/ui";
import { DEMO_TONE, fmtSlot, nextSlot } from "@/lib/demo";

export default function PortalPage() {
  return (
    <Suspense fallback={null}>
      <Portal />
    </Suspense>
  );
}

/**
 * The client's own view. Default visibility is nothing: a client sees only the projects
 * they're assigned to, and only what the team published to them.
 */
function Portal() {
  const { fullState, session, actions } = useStore();
  const search = useSearchParams();
  const router = useRouter();
  const previewId = search.get("as");
  const me = fullState.users.find((u) => u.id === session);
  const isClient = me?.role === "Client";
  // Staff preview shows exactly what the client's users see.
  const client = byId(fullState.clients, isClient ? me?.clientId : previewId);
  const viewer = isClient ? me : fullState.users.find((u) => u.role === "Client" && u.active && u.clientId === client?.id);
  const pids = useMemo(() => (viewer ? clientProjectIds(fullState, viewer.id) : new Set<string>()), [fullState, viewer]);
  useEffect(() => {
    if (client && isClient) actions.portalSeen(client.id);
  }, [client?.id, isClient]); // eslint-disable-line react-hooks/exhaustive-deps
  const signOut = () => {
    if (isClient) {
      actions.signOut();
      router.replace("/login");
    } else router.replace(`/clients/${client?.id ?? ""}`);
  };
  if (!session) return null;
  if (!client) return <NoAccess title="This client account doesn't exist" body="Check the link, or go back to Clients." />;
  if (!client.portal.enabled) return <NoAccess title="The portal is switched off for this account" body="Your project team can switch it back on." onSignOut={isClient ? signOut : undefined} />;
  return <PortalHome client={client} viewerName={viewer?.name ?? client.contactName ?? client.name} viewerId={viewer?.id ?? null} projectIds={pids} onSignOut={signOut} preview={!isClient} />;
}

function NoAccess({ title, body, onSignOut }: { title: string; body: string; onSignOut?: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-side px-6 text-center">
      <Logo height={28} />
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="max-w-sm text-sm text-muted">{body}</p>
      {onSignOut && <Button onClick={onSignOut}><LogOut size={13} /> Sign out</Button>}
    </div>
  );
}

/* ── Signed in ──────────────────────────────────────────────────── */

type Section = "overview" | "approvals" | "validate" | "reports" | "demos" | "requests" | "history";

function PortalHome({ client, viewerName, viewerId, projectIds, onSignOut, preview }: { client: Client; viewerName: string; viewerId: string | null; projectIds: Set<string>; onSignOut: () => void; preview: boolean }) {
  const { fullState: state } = useStore();
  const share = client.portal.share ?? { progress: true, uat: true, requirements: true, reports: true, decisions: false, requests: true };
  const projects = state.projects.filter((p) => projectIds.has(p.id));
  const pids = projectIds;
  // The release gate is the client's one approval, so a release waiting for it is always shown.
  const uat = state.releases.filter((r) => pids.has(r.projectId) && r.phase === "UAT");
  const toValidate = state.items.filter((i) => pids.has(i.projectId) && i.type !== "Epic" && !isShipped(byId(state.releases, i.releaseId)) && (!i.reqValidation?.client || (i.acceptance.length > 0 && !i.acValidation?.client)) && i.description);
  // Only reports sent to a client audience, about this client's assigned projects.
  const reports = state.sentReports
    .filter((r) => r.audience === "Client" && !r.correctedBy && (r.frozen ? r.frozen.projects.length > 0 && r.frozen.projects.every((p) => pids.has(p.id)) : r.scope.kind === "project" && pids.has(r.scope.id)))
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const waiting = uat.filter((r) => !r.evidence["uat-signoff"]).length;

  const sections = ([
    ["overview", "Home", share.progress, 0],
    ["approvals", "Release approval", share.uat, waiting],
    ["validate", "To validate", share.requirements, toValidate.length],
    ["reports", "Reports", share.reports, 0],
    ["demos", "Demos", share.demos ?? true, state.demos.filter((d) => pids.has(d.projectId) && d.status === "New time proposed" && d.requestedBy === viewerId).length],
    ["requests", "Requests", share.requests, 0],
    ["history", "Your history", true, 0],
  ] as const).filter((s) => s[2]);
  const [sec, setSec] = useState<Section>(sections[0]?.[0] ?? "overview");

  const [menu, setMenu] = useState(false);
  const ICONS: Record<Section, React.ReactNode> = { overview: <Rocket size={16} />, approvals: <CheckCircle2 size={16} />, validate: <ClipboardCheck size={16} />, reports: <FileText size={16} />, demos: <Presentation size={16} />, requests: <MessageSquarePlus size={16} />, history: <Gavel size={16} /> };
  const [proj, setProj] = useState<string | null>(null);
  const go = (v: Section) => { setSec(v); setProj(null); setMenu(false); };
  const openProject = (id: string) => { setProj(id); setMenu(false); window.scrollTo?.(0, 0); };
  const projOpen = proj ? byId(state.projects, proj) : undefined;
  const current = sections.find((x) => x[0] === sec);

  const nav = (
    <nav aria-label="Portal" className="flex flex-col gap-0.5">
      {sections.map(([id, label, , n]) => (
        <button
          key={id}
          type="button"
          aria-current={sec === id && !proj ? "page" : undefined}
          onClick={() => go(id as Section)}
          className={cx("press flex min-h-[32px] items-center gap-2.5 rounded-md px-2.5 text-left text-sm", sec === id && !proj ? "bg-active font-medium text-text" : "text-muted hover:bg-hover hover:text-text")}
        >
          <span className="flex w-4 shrink-0 justify-center">{ICONS[id as Section]}</span>
          <span className="flex-1">{label}</span>
          {n ? <span className="rounded-full bg-fill-orange px-1.5 text-[11px] font-semibold text-white">{n}</span> : null}
        </button>
      ))}
    </nav>
  );
  const side = (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className="flex items-center gap-2 px-1.5 pt-1">
        <Logo height={22} />
      </div>
      <span className="mx-1.5 self-start rounded-full bg-tone-orange-bg px-2 py-0.5 text-xs font-medium text-tone-orange">Client portal · {client.name}</span>
      {nav}
      {projects.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 text-xs font-medium text-faint">Projects</span>
          {projects.map((p) => (
            <button key={p.id} type="button" aria-current={proj === p.id ? "page" : undefined} onClick={() => openProject(p.id)} className={cx("press flex min-h-[32px] items-center gap-2.5 rounded-md px-2.5 text-left text-sm", proj === p.id ? "bg-active font-medium text-text" : "text-muted hover:bg-hover hover:text-text")}>
              <ProjectIcon letter={p.letter} tone={p.tone} size={16} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mt-auto flex flex-col gap-2 border-t border-line pt-3">
        <div className="flex items-center gap-2.5 px-1.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-tone-orange-bg text-xs font-semibold text-tone-orange">{viewerName.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span>
          <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[13px] font-medium">{viewerName}</span><span className="block truncate text-xs text-muted">{client.name}</span></span>
        </div>
        <Button size="sm" variant="ghost" onClick={onSignOut} className="justify-start">{preview ? <><ArrowLeft size={13} /> Back to the app</> : <><LogOut size={13} /> Sign out</>}</Button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-bg">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-line bg-side lg:block">{side}</aside>
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-[var(--overlay)]" onClick={() => setMenu(false)} />
          <aside className="anim-fade absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-line bg-side shadow-pop">{side}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {preview && <div className="bg-tone-orange-bg px-4 py-1.5 text-center text-[13px] text-tone-orange">Preview · this is exactly what {viewerName} sees. Nothing you do here is sent.</div>}
        <header className="sticky top-0 z-10 flex h-12 items-center gap-2 bg-bg/85 px-3 backdrop-blur-md sm:px-4 lg:hidden">
          <button type="button" aria-label="Open menu" onClick={() => setMenu(true)} className="flex size-8 items-center justify-center rounded-md hover:bg-hover"><Menu size={18} /></button>
          <span className="text-sm font-medium">{projOpen ? projOpen.name : current?.[1]}</span>
        </header>
        <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 pb-24 pt-6 sm:px-10 sm:pt-10">
          {projOpen ? (
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => go(sec)} className="flex items-center gap-1 self-start text-[13px] text-muted hover:text-text"><ArrowLeft size={13} /> Back</button>
              <div className="flex items-center gap-3">
                <ProjectIcon letter={projOpen.letter} tone={projOpen.tone} size={32} />
                <h1 className="text-[28px] font-bold tracking-tight">{projOpen.name}</h1>
              </div>
              {projOpen.description && <p className="text-[15px] text-muted">{projOpen.description}</p>}
            </div>
          ) : sec === "overview" ? (
            <div>
              <h1 className="text-[28px] font-bold tracking-tight">Hello, {viewerName.split(" ")[0]}</h1>
              <p className="mt-1 text-[15px] text-muted">{projects.length} {projects.length === 1 ? "project" : "projects"} with {state.workspace.name}{waiting ? ` · ${waiting} release${waiting === 1 ? "" : "s"} waiting for your approval` : ""}{toValidate.length ? ` · ${toValidate.length} requirement${toValidate.length === 1 ? "" : "s"} to validate` : ""}</p>
            </div>
          ) : (
            <h1 className="text-[28px] font-bold tracking-tight">{current?.[1]}</h1>
          )}
          {!projOpen && sec === "overview" && (waiting > 0 || toValidate.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {waiting > 0 && share.uat && <button type="button" onClick={() => go("approvals")} className="press flex items-center gap-3 rounded-lg border border-line p-4 text-left hover:bg-hover"><CheckCircle2 size={18} className="text-tone-orange" /><span className="flex-1"><span className="block text-sm font-medium">{waiting} release{waiting === 1 ? "" : "s"} to approve</span><span className="block text-xs text-muted">Test, then approve or ask for changes</span></span></button>}
              {toValidate.length > 0 && share.requirements && <button type="button" onClick={() => go("validate")} className="press flex items-center gap-3 rounded-lg border border-line p-4 text-left hover:bg-hover"><ClipboardCheck size={18} className="text-tone-blue" /><span className="flex-1"><span className="block text-sm font-medium">{toValidate.length} requirement{toValidate.length === 1 ? "" : "s"} to validate</span><span className="block text-xs text-muted">Confirm they say what you need</span></span></button>}
            </div>
          )}
          {projects.length === 0 ? (
            <Empty icon={<ShieldCheck size={22} />} title="No projects shared with you yet" body="Your project team will add you to your projects. You'll see them here as soon as they do." />
          ) : projOpen ? (
            <div key={projOpen.id} className="anim-enter">
              <ProjectDetail pid={projOpen.id} reports={reports} share={share} onGo={go} viewerName={viewerName} viewerId={viewerId} preview={preview} />
            </div>
          ) : (
            <div key={sec} className="anim-enter">
              {sec === "overview" && <Overview projectIds={projects.map((p) => p.id)} onGo={go} onOpen={openProject} />}
              {sec === "approvals" && <SignOffs client={client} releases={uat} viewerName={viewerName} viewerId={viewerId} preview={preview} onOpen={openProject} />}
              {sec === "validate" && <Validate client={client} items={toValidate} viewerName={viewerName} preview={preview} />}
              {sec === "reports" && <Reports reports={reports} projectIds={projects.map((p) => p.id)} onOpen={openProject} />}
              {sec === "demos" && <Demos projectIds={projects.map((p) => p.id)} viewerId={viewerId} preview={preview} />}
              {sec === "requests" && <Requests client={client} projectIds={projects.map((p) => p.id)} viewerName={viewerName} viewerId={viewerId} preview={preview} onOpen={openProject} />}
              {sec === "history" && <History projectIds={pids} viewerId={viewerId} viewerName={viewerName} />}
            </div>
          )}
          <p className="flex items-center gap-1.5 text-xs text-faint"><ShieldCheck size={13} /> You see only what your project team published to you. Internal risks, costs and team details are never shown here.</p>
        </main>
      </div>
    </div>
  );
}

function Overview({ projectIds, onGo, onOpen }: { projectIds: string[]; onGo: (s: Section) => void; onOpen: (pid: string) => void }) {
  return (
    <div className="flex flex-col gap-4">
      {projectIds.map((pid) => <ProjectCard key={pid} pid={pid} onGo={onGo} onOpen={onOpen} />)}
    </div>
  );
}

function ProjectCard({ pid, onGo, onOpen }: { pid: string; onGo: (s: Section) => void; onOpen?: (pid: string) => void }) {
  const { fullState: state } = useStore();
  {
        const p = byId(state.projects, pid)!;
        // Published only: drafts and internal releases stay hidden.
        const rels = state.releases.filter((r) => r.projectId === pid && (r.published || r.phase === "UAT") && r.phase !== "Post-Release").sort((a, b) => a.targetDate.localeCompare(b.targetDate));
        const ms = state.milestones.filter((m) => m.projectId === pid && m.published).sort((a, b) => a.date.localeCompare(b.date));
        return (
          <section className="rounded-xl border border-line p-5">
            {onOpen ? (
              <div className="flex items-center gap-3">
                <ProjectIcon letter={p.letter} tone={p.tone} size={28} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold">{p.name}</h2>
                  <p className="truncate text-[13px] text-muted">{p.description}</p>
                </div>
                <Button size="sm" onClick={() => onOpen(pid)}>View project <ChevronRight size={13} /></Button>
              </div>
            ) : (
              <h2 className="text-base font-semibold">Progress</h2>
            )}
            {ms.length > 0 && (
              <ol className="mt-4 flex flex-wrap gap-2" aria-label="Milestones">
                {ms.map((m) => (
                  <li key={m.id} className={cx("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px]", m.done ? "border-transparent bg-tone-green-bg text-tone-green" : "border-line")}>
                    {m.done ? <CheckCircle2 size={13} /> : <span className="size-2 rounded-full bg-faint" />}
                    {m.title} <span className="text-xs text-muted">· {formatDate(m.done ? m.doneAt ?? m.date : m.date)}</span>
                  </li>
                ))}
              </ol>
            )}
            <ul className="mt-4 flex flex-col gap-4">
              {rels.length === 0 && <li className="text-[13px] text-muted">Nothing published yet.</li>}
              {rels.map((r) => {
                const items = state.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
                const done = items.filter((i) => isItemDone(state, i) || i.phase === "Ready for UAT").length;
                const step = RELEASE_PHASES.indexOf(r.phase);
                return (
                  <li key={r.id} className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Rocket size={14} className="text-muted" />
                      <span className="font-medium">v{r.version} {r.name}</span>
                      <StatusTag status={r.phase} />
                      <span className="flex-1" />
                      <span className="text-[13px] text-muted">Target {formatDate(r.targetDate)}</span>
                      {r.phase === "UAT" && !r.evidence["uat-signoff"] && <button type="button" onClick={() => onGo("approvals")} className="text-[13px] font-medium text-link hover:underline">Review and approve →</button>}
                    </div>
                    <ol className="grid grid-cols-7 gap-1" aria-label={`Phase ${step + 1} of ${RELEASE_PHASES.length}`}>
                      {RELEASE_PHASES.map((ph, i) => (
                        <li key={ph} title={ph} className="flex flex-col gap-1">
                          <span className={cx("h-1.5 rounded-full", i < step ? "bg-fill-green" : i === step ? "bg-accent" : "bg-tone-gray-bg")} />
                          <span className={cx("hidden truncate text-[11px] sm:block", i === step ? "font-medium text-text" : "text-faint")}>{ph}</span>
                        </li>
                      ))}
                    </ol>
                    <span className="text-xs text-muted">{items.length ? `${done} of ${items.length} items delivered or ready for you to test` : "Scope being planned"}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
  }
}

function Demos({ projectIds, viewerId, preview }: { projectIds: string[]; viewerId: string | null; preview: boolean }) {
  const { fullState: state, actions } = useStore();
  const [open, setOpen] = useState(false);
  const mine = state.demos.filter((d) => projectIds.includes(d.projectId) && d.requestedBy === viewerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const upcoming = mine.filter((d) => d.status !== "Done" && d.status !== "Cancelled");
  const past = mine.filter((d) => d.status === "Done" || d.status === "Cancelled");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-[13px] text-muted">Ask the team to show you something: a release, a few features, or the whole product. Pick times that suit you; the project manager confirms one or proposes another.</p>
        <Button variant="primary" onClick={() => setOpen(true)} disabled={preview}><Presentation size={14} /> Request a demo</Button>
      </div>
      {upcoming.length === 0 && past.length === 0 && <Empty icon={<Presentation size={22} />} title="No demos yet" body="Request one and it shows up here with its status." />}
      {upcoming.length > 0 && <ul className="flex flex-col gap-3">{upcoming.map((d) => <DemoCard key={d.id} d={d} preview={preview} />)}</ul>}
      {past.length > 0 && (
        <details className="rounded-xl border border-line">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Past and cancelled · {past.length}</summary>
          <ul className="flex flex-col gap-3 border-t border-line p-3">{past.map((d) => <DemoCard key={d.id} d={d} preview={preview} />)}</ul>
        </details>
      )}
      {open && <DemoRequestForm projectIds={projectIds} onClose={() => setOpen(false)} onSubmit={(f) => actions.requestDemo(f)} />}
    </div>
  );
}

function DemoCard({ d, preview }: { d: import("@/lib/types").DemoRequest; preview: boolean }) {
  const { fullState: state, actions } = useStore();
  const p = byId(state.projects, d.projectId)!;
  const r = byId(state.releases, d.releaseId);
  const [other, setOther] = useState<string[] | null>(null);
  const [err, setErr] = useState("");
  const last = d.history[d.history.length - 1];
  return (
    <li className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <ProjectIcon letter={p.letter} tone={p.tone} size={20} />
        <span className="font-semibold">{p.name}{r ? ` · v${r.version} ${r.name}` : ""}</span>
        <Tag tone={DEMO_TONE[d.status]}>{d.status === "Requested" ? "Waiting for confirmation" : d.status}</Tag>
        <span className="flex-1" />
        <span className="text-[13px] text-muted">{d.durationMin} min · {d.format}</span>
      </div>
      <p className="mt-2 text-sm">{d.scope}</p>
      {d.status === "Scheduled" && d.scheduledAt && (
        <p className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-tone-green-bg px-3 py-2 text-[13px] text-tone-green">
          <CalendarCheck size={14} /> {fmtSlot(d.scheduledAt)}{d.link ? <> · <a href={d.link} target="_blank" rel="noreferrer" className="underline">Join link</a></> : d.format === "On site" ? " · on site" : ""}
        </p>
      )}
      {d.status === "Requested" && <p className="mt-3 text-[13px] text-muted">You suggested: {d.slots.map(fmtSlot).join(" · ")}</p>}
      {d.status === "New time proposed" && d.proposedAt && (
        <div className="mt-3 flex flex-col gap-2 rounded-md bg-tone-blue-bg px-3 py-2.5 text-[13px]">
          <span><b>{state.users.find((u) => u.id === last?.by)?.name ?? "The project manager"}</b> proposed <b>{fmtSlot(d.proposedAt)}</b>{last?.text.includes(":") ? ` · “${last.text.split(": ").slice(1).join(": ")}”` : ""}</span>
          {other === null ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" disabled={preview} onClick={() => actions.answerDemo(d.id, true)}><Check size={13} /> Accept this time</Button>
              <Button size="sm" disabled={preview} onClick={() => setOther(["", ""])}>Suggest other times</Button>
            </div>
          ) : (
            <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); const x = actions.answerDemo(d.id, false, other); if (x) setErr(x); else setOther(null); }}>
              <div className="flex flex-wrap gap-2">{other.map((v, i) => <Input key={i} type="datetime-local" aria-label={`Option ${i + 1}`} value={v} onChange={(e) => setOther(other.map((o, k) => (k === i ? e.target.value : o)))} className="w-56" />)}</div>
              {err && <p className="text-xs text-tone-red">{err}</p>}
              <div className="flex gap-2"><Button size="sm" type="submit" variant="primary">Send times</Button><Button size="sm" onClick={() => setOther(null)}>Cancel</Button></div>
            </form>
          )}
        </div>
      )}
      {(d.status === "Requested" || d.status === "New time proposed" || d.status === "Scheduled") && (
        <button type="button" disabled={preview} onClick={() => actions.cancelDemo(d.id)} className="mt-3 text-[13px] text-muted hover:text-tone-red hover:underline">Cancel this demo</button>
      )}
    </li>
  );
}

/** Client: what to see, which times suit, how long, online or on site. */
function DemoRequestForm({ projectIds, onClose, onSubmit }: { projectIds: string[]; onClose: () => void; onSubmit: (f: Parameters<ReturnType<typeof useStore>["actions"]["requestDemo"]>[0]) => string | null }) {
  const { fullState: state } = useStore();
  const [f, setF] = useState({ projectId: projectIds[0] ?? "", releaseId: "", itemIds: [] as string[], scope: "", slots: [nextSlot(2), "", ""], durationMin: 60, format: "Online" as "Online" | "On site" });
  const [err, setErr] = useState("");
  const rels = state.releases.filter((r) => r.projectId === f.projectId && (r.published || r.phase === "UAT") && r.phase !== "Post-Release");
  const items = f.releaseId ? state.items.filter((i) => i.releaseId === f.releaseId && i.type !== "Epic") : [];
  const set = (p: Partial<typeof f>) => (setF((o) => ({ ...o, ...p })), setErr(""));
  const send = () => {
    const e = onSubmit({ projectId: f.projectId, releaseId: f.releaseId || null, itemIds: f.itemIds, scope: f.scope, slots: f.slots, durationMin: f.durationMin, format: f.format });
    if (e) setErr(e);
    else onClose();
  };
  return (
    <Modal open onClose={onClose} title="Request a demo" wide footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={send}>Send request</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Project">{(id) => <select id={id} value={f.projectId} onChange={(e) => set({ projectId: e.target.value, releaseId: "", itemIds: [] })} className="h-9 rounded-md border border-line bg-bg px-2.5 text-sm">{projectIds.map((p) => <option key={p} value={p}>{byId(state.projects, p)?.name}</option>)}</select>}</Field>
        <Field label="Release" optional>{(id) => <select id={id} value={f.releaseId} onChange={(e) => set({ releaseId: e.target.value, itemIds: [] })} className="h-9 rounded-md border border-line bg-bg px-2.5 text-sm"><option value="">Not a specific release</option>{rels.map((r) => <option key={r.id} value={r.id}>v{r.version} {r.name}</option>)}</select>}</Field>
      </div>
      {items.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">Features to cover <span className="font-normal text-muted">optional</span></span>
          <div className="flex flex-wrap gap-1.5">
            {items.map((i) => { const on = f.itemIds.includes(i.id); return <button key={i.id} type="button" aria-pressed={on} onClick={() => set({ itemIds: on ? f.itemIds.filter((x) => x !== i.id) : [...f.itemIds, i.id] })} className={cx("h-7 rounded-full border px-2.5 text-[13px]", on ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>{i.title}</button>; })}
          </div>
        </div>
      )}
      <Field label="What would you like to see?">{(id) => <Textarea id={id} autoFocus value={f.scope} onChange={(e) => set({ scope: e.target.value })} placeholder="e.g. The approval flow end to end, for our finance team" />}</Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Times that suit you <span className="font-normal text-muted">up to three</span></span>
        <div className="flex flex-wrap gap-2">{f.slots.map((v, i) => <Input key={i} type="datetime-local" aria-label={`Preferred time ${i + 1}`} value={v} onChange={(e) => set({ slots: f.slots.map((o, k) => (k === i ? e.target.value : o)) })} className="w-56" />)}</div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Length">{(id) => <select id={id} value={f.durationMin} onChange={(e) => set({ durationMin: Number(e.target.value) })} className="h-9 rounded-md border border-line bg-bg px-2.5 text-sm">{[30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>}</Field>
        <Field label="Where">{(id) => <select id={id} value={f.format} onChange={(e) => set({ format: e.target.value as "Online" | "On site" })} className="h-9 rounded-md border border-line bg-bg px-2.5 text-sm"><option>Online</option><option>On site</option></select>}</Field>
      </div>
      {err && <p className="text-[13px] text-tone-red">{err}</p>}
    </Modal>
  );
}

function History({ projectIds, viewerId, viewerName }: { projectIds: Set<string>; viewerId: string | null; viewerName: string }) {
  const { fullState: state } = useStore();
  const mine = state.decisions
    .filter((d) => d.projectId && projectIds.has(d.projectId) && d.source === "Client" && (d.decidedBy === viewerId || d.decidedBy === `client:${viewerName}`))
    .sort((a, b) => b.date.localeCompare(a.date));
  const requests = state.items.filter((i) => projectIds.has(i.projectId) && i.source === "Client request").length;
  if (!mine.length) return <Empty icon={<Gavel size={22} />} title="No approvals yet" body={`Your release approvals and change requests will be listed here.${requests ? ` You've raised ${requests} request${requests === 1 ? "" : "s"}; see Requests.` : ""}`} />;
  return (
    <ul className="flex flex-col gap-2">
      {mine.map((d) => (
        <li key={d.id} className="rounded-xl border border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2"><span className="flex-1 text-sm font-medium">{d.title}</span><span className="text-[13px] text-muted">{formatDate(d.date)} · {byId(state.projects, d.projectId)?.name}</span></div>
          {d.rationale && <p className="mt-1 text-[13px] text-muted">{d.rationale}</p>}
        </li>
      ))}
    </ul>
  );
}

function SignOffs({ client, releases, viewerName, viewerId, preview, onOpen }: { client: Client; releases: Release[]; viewerName: string; viewerId: string | null; preview: boolean; onOpen: (pid: string) => void }) {
  const { fullState: state, actions } = useStore();
  const [comment, setComment] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState<string | null>(null);
  if (!releases.length) return <Empty icon={<CheckCircle2 size={22} />} title="Nothing to approve" body="When a release is ready for your acceptance testing, it shows up here for your approval." />;
  return (
    <ul className="flex flex-col gap-4">
      {releases.map((r) => {
        const p = byId(state.projects, r.projectId)!;
        const items = state.items.filter((i) => i.releaseId === r.id && i.type !== "Epic");
        const signed = r.evidence["uat-signoff"];
        return (
          <li key={r.id} className="rounded-xl border border-line p-5">
            <div className="flex flex-wrap items-center gap-2">
              <ProjectIcon letter={p.letter} tone={p.tone} size={20} />
              <h2 className="font-semibold">v{r.version} {r.name}</h2>
              <button type="button" onClick={() => onOpen(p.id)} className="text-[13px] text-link hover:underline">{p.name} →</button>
              <span className="flex-1" />
              <span className="text-[13px] text-muted">UAT ends {formatDate(r.targetDate)}</span>
            </div>
            <p className="mt-2 text-[13px] text-muted">Test the release in the UAT environment, then approve it or ask for changes. Your approval is needed before it can go live, together with the project manager&apos;s.</p>
            <ReleaseDetails r={r} items={items} />
            {signed ? (
              <p className="mt-4 flex items-center gap-2 rounded-md bg-tone-green-bg px-3 py-2 text-[13px] text-tone-green"><CheckCircle2 size={14} /> {signed.note}</p>
            ) : (
              <div className="mt-4 flex flex-col gap-2">
                <Textarea aria-label="Comment" value={comment[r.id] ?? ""} onChange={(e) => setComment({ ...comment, [r.id]: e.target.value })} placeholder={rejecting === r.id ? "What needs to change before you can accept? (required)" : "Comment (optional)"} className="min-h-[64px]" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => { if (preview) return; actions.clientSignoffUat(r.id, true, comment[r.id] ?? "", viewerName, viewerId); setRejecting(null); }} disabled={preview}><Check size={14} /> Approve release</Button>
                  <Button disabled={preview || (rejecting === r.id && !(comment[r.id] ?? "").trim())} onClick={() => { if (rejecting !== r.id) return setRejecting(r.id); if (preview) return; actions.clientSignoffUat(r.id, false, comment[r.id]!.trim(), viewerName, viewerId); setRejecting(null); setComment({ ...comment, [r.id]: "" }); }}><X size={14} /> {rejecting === r.id ? "Send back with comment" : "Request changes"}</Button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Validate({ client, items, viewerName, preview }: { client: Client; items: BacklogItem[]; viewerName: string; preview: boolean }) {
  const { fullState: state, actions } = useStore();
  const [open, setOpen] = useState<string | null>(items[0]?.id ?? null);
  const name = viewerName || client.name;
  if (!items.length) return <Empty icon={<ClipboardCheck size={22} />} title="All caught up" body="Every requirement shared with you has been validated." />;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted">Confirm each requirement says what you need, and that its acceptance criteria are how you&apos;ll judge it done. Your project&apos;s Product Owner validates too; an item counts as validated once you both have.</p>
      <ul className="flex flex-col gap-2">
        {items.map((i) => {
          const p = byId(state.projects, i.projectId)!;
          const isOpen = open === i.id;
          return (
            <li key={i.id} className="rounded-xl border border-line">
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : i.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <ProjectIcon letter={p.letter} tone={p.tone} size={18} />
                <span className="text-[13px] tabular-nums text-muted">{i.code}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{i.title}</span>
                <Pill ok={!!i.reqValidation?.client} label="Requirement" />
                <Pill ok={!!i.acValidation?.client} label="Criteria" />
              </button>
              {isOpen && (
                <div className="anim-fade flex flex-col gap-4 border-t border-line px-4 py-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted">Requirement</div>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{i.description}</p>
                    <ValidateButton on={!!i.reqValidation?.client} po={!!i.reqValidation?.po} onToggle={(on) => !preview && actions.validateItem(i.id, "req", "client", on, name)} label="requirement" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted"><ListChecks size={13} /> Acceptance criteria</div>
                    {i.acceptance.length ? (
                      <ul className="mt-1.5 flex flex-col gap-1">{i.acceptance.map((a, k) => <li key={k} className="flex gap-2 text-sm"><span className="text-faint">{k + 1}.</span>{a}</li>)}</ul>
                    ) : <p className="mt-1 text-[13px] text-faint">Not written yet. The team will add them.</p>}
                    {i.acceptance.length > 0 && <ValidateButton on={!!i.acValidation?.client} po={!!i.acValidation?.po} onToggle={(on) => !preview && actions.validateItem(i.id, "ac", "client", on, name)} label="criteria" />}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ValidateButton({ on, po, onToggle, label }: { on: boolean; po: boolean; onToggle: (on: boolean) => void; label: string }) {
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-3">
      {on ? (
        <><Tag tone="green"><Check size={12} /> You validated</Tag><button type="button" onClick={() => onToggle(false)} className="text-[13px] text-muted hover:text-text hover:underline">Undo</button></>
      ) : (
        <Button size="sm" variant="primary" onClick={() => onToggle(true)}><ClipboardCheck size={13} /> Validate {label}</Button>
      )}
      <span className="text-xs text-muted">Product Owner: {po ? "validated" : "not yet"}</span>
    </div>
  );
}

function Pill({ ok, label }: { ok: boolean; label: string }) {
  return <span className={cx("hidden items-center gap-1 rounded-full px-2 py-0.5 text-xs sm:flex", ok ? "bg-tone-green-bg text-tone-green" : "bg-tone-gray-bg text-muted")}>{ok && <Check size={11} />}{label}</span>;
}

/** Which of the client's projects a report is about. */
function reportProject(r: SentReport): string | null {
  if (r.frozen) return r.frozen.projects.length === 1 ? r.frozen.projects[0].id : null;
  return r.scope.kind === "project" ? r.scope.id : null;
}

function Reports({ reports, projectIds, onOpen }: { reports: SentReport[]; projectIds: string[]; onOpen?: (pid: string) => void }) {
  const { fullState: state } = useStore();
  const [view, setView] = useState<SentReport | null>(null);
  if (!reports.length) return <Empty icon={<FileText size={22} />} title="No reports yet" body="Status reports your project team sends you will be kept here." />;
  const groups = [...projectIds.map((pid) => ({ pid, list: reports.filter((r) => reportProject(r) === pid) })), { pid: null as string | null, list: reports.filter((r) => !reportProject(r)) }].filter((g) => g.list.length);
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => {
        const p = g.pid ? byId(state.projects, g.pid) : undefined;
        return (
          <section key={g.pid ?? "all"} className="flex flex-col gap-2" aria-label={p ? `${p.name} reports` : "Reports across your projects"}>
            {groups.length > 1 || onOpen ? (
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                {p ? <ProjectIcon letter={p.letter} tone={p.tone} size={18} /> : <FileText size={15} className="text-muted" />}
                {p ? p.name : "Across your projects"} <span className="font-normal text-muted">{g.list.length}</span>
                {p && onOpen && <button type="button" onClick={() => onOpen(p.id)} className="ml-auto text-[13px] font-normal text-link hover:underline">View project →</button>}
              </h2>
            ) : null}
            <ul className="divide-y divide-line rounded-xl border border-line">
              {g.list.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <FileText size={16} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{r.frozen ? r.templateName : r.narrative}{r.version > 1 && <Tag className="ml-2">Corrected version</Tag>}</div>
                    <div className="text-[13px] text-muted">{[p?.name ?? r.scopeLabel, r.frozen ? r.period.label.split(" · ").pop() : "", `sent ${formatDate(r.sentAt.slice(0, 10))}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <Button size="sm" onClick={() => setView(r)}>View report</Button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <Drawer open={!!view} onClose={() => setView(null)} width={760} title={view && <div><div className="font-semibold">{view.frozen ? `${view.templateName} · ${view.scopeLabel}` : view.narrative}</div><div className="text-[13px] text-muted">{view.frozen ? `${view.period.label} · ` : ""}sent {formatDate(view.sentAt.slice(0, 10))}</div></div>} label="Report">
        {view && (
          <div className="px-5 py-5">
            {view.message && <p className="mb-4 rounded-md bg-callout px-3 py-2 text-sm">{view.message}</p>}
            <SentReportView r={view} drill={false} />
          </div>
        )}
      </Drawer>
    </div>
  );
}

function ReleaseDetails({ r, items }: { r: Release; items: BacklogItem[] }) {
  const { fullState: state } = useStore();
  const p = byId(state.projects, r.projectId)!;
  const env = p.environments.find((e) => e.id === p.uatEnvId);
  const uatUrl = r.uatUrl || env?.url;
  const qa = r.evidence["test-report"];
  const qaSign = r.signoffs.filter((x) => x.to === "UAT" && x.outcome === "Approved").pop();
  const features = items.filter((i) => i.type !== "Bug");
  const fixes = items.filter((i) => i.type === "Bug");
  return (
    <div className="mt-4 flex flex-col gap-4 rounded-lg border border-line bg-side/40 p-4">
      <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
        <div><dt className="text-xs text-muted">Version</dt><dd className="font-medium">v{r.version}</dd></div>
        <div><dt className="text-xs text-muted">Environment</dt><dd className="font-medium">{env?.name ?? (r.uatUrl ? "UAT" : "Not set")}</dd></div>
        <div><dt className="text-xs text-muted">Items</dt><dd className="font-medium">{features.length} new{fixes.length ? ` · ${fixes.length} fixes` : ""}</dd></div>
        <div><dt className="text-xs text-muted">Go-live target</dt><dd className="font-medium">{formatDate(r.targetDate)}</dd></div>
      </dl>
      {uatUrl ? (
        <a href={uatUrl} target="_blank" rel="noreferrer" className="press flex items-center gap-2 self-start rounded-md bg-text px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90"><ExternalLink size={13} /> Open UAT environment</a>
      ) : (
        <p className="text-[13px] text-muted">The UAT link hasn&apos;t been shared yet. Your project team will add it.</p>
      )}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Release notes</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{r.notes.trim() || <span className="text-muted">Not written yet.</span>}</p>
      </div>
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">What&apos;s included</h3>
        <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
          {items.map((i) => <li key={i.id} className="flex items-center gap-2 truncate text-[13px]"><Check size={13} className="shrink-0 text-tone-green" /><span className="text-muted">{i.code}</span> {i.title}{i.type === "Bug" && <Tag className="ml-1">Fix</Tag>}</li>)}
          {items.length === 0 && <li className="text-[13px] text-muted">No items listed.</li>}
        </ul>
      </div>
      <div>
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted"><FlaskConical size={13} /> Quality assurance</h3>
        {qa || qaSign ? (
          <div className="mt-1.5 flex flex-col gap-1.5 text-[13px]">
            {qa && <div className="flex flex-wrap items-center gap-2"><CheckCircle2 size={14} className="text-tone-green" /><span>{qa.note || "System test report"}</span>{qa.url && <a href={qa.url} target="_blank" rel="noreferrer" className="text-link hover:underline">QA report <ExternalLink size={11} className="inline" /></a>}</div>}
            {qaSign && <div className="flex items-center gap-2 text-muted"><Check size={14} className="text-tone-green" /> Passed testing on {formatDate(qaSign.at.slice(0, 10))}{qaSign.note ? `: ${qaSign.note}` : ""}</div>}
          </div>
        ) : (
          <p className="mt-1 text-[13px] text-muted">No QA results shared yet.</p>
        )}
      </div>
    </div>
  );
}

function ProjectDetail({ pid, reports, share, onGo, viewerName, viewerId, preview }: { pid: string; reports: SentReport[]; share: PortalShare; onGo: (s: Section) => void; viewerName: string; viewerId: string | null; preview: boolean }) {
  const { fullState: state } = useStore();
  const p = byId(state.projects, pid)!;
  const client = byId(state.clients, p.clientId)!;
  const mine = reports.filter((r) => reportProject(r) === pid);
  const uat = state.releases.filter((r) => r.projectId === pid && r.phase === "UAT" && !r.evidence["uat-signoff"]);
  return (
    <div className="flex flex-col gap-8">
      {share.uat && uat.length > 0 && (
        <button type="button" onClick={() => onGo("approvals")} className="press flex items-center gap-3 rounded-lg border border-line p-4 text-left hover:bg-hover"><CheckCircle2 size={18} className="text-tone-orange" /><span className="flex-1"><span className="block text-sm font-medium">{uat.map((r) => `v${r.version} ${r.name}`).join(", ")} waiting for your approval</span><span className="block text-xs text-muted">Review the release details and test it</span></span><ChevronRight size={16} className="text-muted" /></button>
      )}
      {share.progress && <ProjectCard pid={pid} onGo={onGo} />}
      {share.reports && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Reports</h2>
          {mine.length ? <Reports reports={mine} projectIds={[pid]} /> : <p className="text-[13px] text-muted">No reports for this project yet.</p>}
        </section>
      )}
      {share.requests && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Requests</h2>
          <RequestList projectIds={[pid]} viewerName={viewerName} viewerId={viewerId} preview={preview} client={client} />
        </section>
      )}
    </div>
  );
}

function Requests({ client, projectIds, viewerName, viewerId, preview, onOpen }: { client: Client; projectIds: string[]; viewerName: string; viewerId: string | null; preview: boolean; onOpen: (pid: string) => void }) {
  const { actions } = useStore();
  const [pid, setPid] = useState(projectIds[0] ?? "");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const { fullState: state } = useStore();
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <form className="flex flex-col gap-4 self-start rounded-xl border border-line p-5" onSubmit={(e) => { e.preventDefault(); if (!title.trim() || preview) return; actions.clientRequest(pid, title.trim(), desc.trim(), viewerName); setTitle(""); setDesc(""); }}>
        <h2 className="flex items-center gap-2 font-semibold"><MessageSquarePlus size={16} /> Raise a request</h2>
        <Field label="Project">{(id) => <select id={id} value={pid} onChange={(e) => setPid(e.target.value)} className="h-9 rounded-md border border-line bg-bg px-2.5 text-sm">{projectIds.map((p) => <option key={p} value={p}>{byId(state.projects, p)?.name}</option>)}</select>}</Field>
        <Field label="What do you need?">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="One line, e.g. Export usage to Excel" />}</Field>
        <Field label="Details" optional>{(id) => <Textarea id={id} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Who needs it, and why" />}</Field>
        <Button type="submit" variant="primary" disabled={!title.trim() || preview} className="self-start">Send request</Button>
        <p className="text-xs text-muted">It goes straight to the project team. Open it any time to follow its progress and talk to the team.</p>
      </form>
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Your requests</h2>
        <RequestList projectIds={projectIds} viewerName={viewerName} viewerId={viewerId} preview={preview} client={client} onOpen={onOpen} />
      </div>
    </div>
  );
}

function RequestList({ projectIds, viewerName, viewerId, preview, client, onOpen }: { projectIds: string[]; viewerName: string; viewerId: string | null; preview: boolean; client: Client; onOpen?: (pid: string) => void }) {
  const { fullState: state } = useStore();
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = state.items.filter((i) => projectIds.includes(i.projectId) && i.source === "Client request").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const it = openId ? byId(state.items, openId) : undefined;
  if (!mine.length) return <p className="text-[13px] text-muted">No requests yet.</p>;
  return (
    <>
      <ul className="flex flex-col gap-1.5">
        {mine.map((i) => {
          const msgs = i.comments.filter((c) => c.toClient).length;
          return (
            <li key={i.id}>
              <button type="button" onClick={() => setOpenId(i.id)} className="press flex w-full items-center gap-2 rounded-md border border-line px-3 py-2.5 text-left text-[13px] hover:bg-hover">
                <span className="tabular-nums text-muted">{i.code}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{i.title}</span>
                {msgs > 0 && <span className="flex items-center gap-1 text-xs text-muted"><MessageSquare size={12} />{msgs}</span>}
                <StatusTag status={i.phase} />
                <ChevronRight size={14} className="text-faint" />
              </button>
            </li>
          );
        })}
      </ul>
      <Drawer open={!!it} onClose={() => setOpenId(null)} title={it && <div><div className="text-xs text-muted">{it.code} · {byId(state.projects, it.projectId)?.name}</div><div className="font-semibold">{it.title}</div></div>} label="Request">
        {it && <RequestDetail it={it} viewerName={viewerName} viewerId={viewerId} preview={preview} client={client} onOpen={onOpen ? (pid) => { setOpenId(null); onOpen(pid); } : undefined} />}
      </Drawer>
    </>
  );
}

function RequestDetail({ it, viewerName, viewerId, preview, client, onOpen }: { it: BacklogItem; viewerName: string; viewerId: string | null; preview: boolean; client: Client; onOpen?: (pid: string) => void }) {
  const { fullState: state, actions } = useStore();
  const [msg, setMsg] = useState("");
  const p = byId(state.projects, it.projectId)!;
  const rel = byId(state.releases, it.releaseId);
  const thread = it.comments.filter((c) => c.toClient);
  const steps = ["Received", "Being defined", "In development", "Ready to test", "Delivered"];
  const step = isItemDone(state, it) ? 4 : it.phase === "Ready for UAT" ? 3 : ["Development", "Testing"].includes(it.phase) ? 2 : it.phase === "Requirements" && !it.description ? 0 : 1;
  return (
    <div className="flex flex-col gap-6 px-5 py-5">
      <dl className="grid grid-cols-2 gap-3 text-[13px]">
        <div><dt className="text-xs text-muted">Status</dt><dd className="mt-0.5"><StatusTag status={it.phase} /></dd></div>
        <div><dt className="text-xs text-muted">Submitted</dt><dd className="mt-0.5 font-medium">{formatDate(it.createdAt.slice(0, 10))}</dd></div>
        <div><dt className="text-xs text-muted">Project</dt><dd className="mt-0.5 font-medium">{onOpen ? <button type="button" onClick={() => onOpen(p.id)} className="text-link hover:underline">{p.name} →</button> : p.name}</dd></div>
        <div><dt className="text-xs text-muted">Planned for</dt><dd className="mt-0.5 font-medium">{rel && (rel.published || rel.phase === "UAT") ? `v${rel.version} ${rel.name}` : "Not scheduled yet"}</dd></div>
      </dl>
      <ol className="flex flex-col gap-0" aria-label="Progress">
        {steps.map((l, k) => (
          <li key={l} className="flex items-center gap-2.5 py-1 text-[13px]">
            <span className={cx("flex size-4 items-center justify-center rounded-full", k < step ? "bg-fill-green text-white" : k === step ? "bg-accent" : "border border-line")}>{k < step && <Check size={10} />}</span>
            <span className={k === step ? "font-medium" : k < step ? "" : "text-muted"}>{l}</span>
          </li>
        ))}
      </ol>
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Description</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{it.description || <span className="text-muted">No details were added.</span>}</p>
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Conversation</h3>
        {thread.length === 0 && <p className="text-[13px] text-muted">No messages yet. Add more detail or ask a question below.</p>}
        {thread.map((c) => {
          const u = byId(state.users, c.userId);
          const fromClient = u?.role === "Client";
          return (
            <div key={c.id} className="flex gap-2.5 text-sm">
              <Avatar name={u?.name ?? "?"} tone={u?.tone} size={24} />
              <div className="min-w-0 flex-1">
                <div className="text-xs text-muted"><span className="font-medium text-text">{u?.name ?? "Project team"}</span>{!fromClient && ` · ${state.workspace.name}`} · {formatDateTime(c.at)}</div>
                <div className="mt-0.5 whitespace-pre-wrap">{c.text}</div>
              </div>
            </div>
          );
        })}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!msg.trim() || preview || !viewerId) return; actions.clientMessage(it.id, msg.trim(), viewerId, viewerName); setMsg(""); }}>
          <Input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={`Message the ${client.name ? "project team" : "team"}`} aria-label="Message the project team" />
          <Button type="submit" variant="primary" disabled={!msg.trim() || preview}><Send size={13} /> Send</Button>
        </form>
      </div>
    </div>
  );
}

function Empty({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-6 py-14 text-center">
      <span className="text-faint">{icon}</span>
      <div className="font-medium">{title}</div>
      <p className="max-w-sm text-[13px] text-muted">{body}</p>
    </div>
  );
}
