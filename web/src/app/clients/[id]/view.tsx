"use client";

import { useRouteId } from "@/lib/route-id";

import { AreaGate } from "@/components/area-gate";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, ExternalLink, Eye, Mail, Plus, ShieldCheck } from "lucide-react";
import { Page, useShell } from "@/components/shell";
import { Button, EmptyState, Field, Input, PageHeader, ProjectIcon, SectionTitle, Select, StatusTag, Switch, Tag, cx } from "@/components/ui";
import type { Client, PortalShare } from "@/lib/types";
import { useMe, useStore } from "@/lib/store";
import { daysBetween, formatDate, todayISO } from "@/lib/dates";
import { byId, healthTone, can, nextRelease, projectStats } from "@/lib/selectors";

export default function ClientPage() {
  return (
    <AreaGate area="clients" title="Clients">
      <ClientView />
    </AreaGate>
  );
}

function ClientView() {
  const { id } = useRouteId();
  const { state, actions } = useStore();
  const { newProject } = useShell();
  const me = useMe();
  const canEdit = can(state, me.id, "clients");
  const client = byId(state.clients, id);
  const [f, setF] = useState(client);
  useEffect(() => {
    setF(client);
  }, [client]);

  if (!client || !f) {
    return (
      <Page crumbs={[{ label: "Clients", href: "/clients" }, { label: "Not found" }]}>
        <EmptyState title="Client not found" action={<Link href="/clients" className="text-link hover:underline">All clients</Link>} />
      </Page>
    );
  }
  const projects = state.projects.filter((p) => p.clientId === client.id);
  const dirty = JSON.stringify({ ...f, portal: 0 }) !== JSON.stringify({ ...client, portal: 0 });
  const today = todayISO();

  return (
    <Page crumbs={[{ label: "Clients", href: "/clients" }, { label: client.name }]}>
      <PageHeader title={client.name} lead={`${client.industry || "No industry set"} · ${projects.length} ${projects.length === 1 ? "engagement" : "engagements"}`} actions={canEdit || me.role === "Project Manager" ? <Button onClick={newProject}><Plus size={14} /> New project</Button> : undefined} />

      <section className="flex flex-col gap-3">
        <SectionTitle>Engagements</SectionTitle>
        {projects.length === 0 ? (
          <EmptyState title="No projects for this client yet" body="Start one with New project and pick this client in the first step." action={<Button variant="primary" onClick={newProject}>New project</Button>} />
        ) : (
          <ul className="stagger grid grid-cols-1 gap-3 sm:grid-cols-2">
            {projects.map((p) => {
              const st = projectStats(state, p.id);
              const rel = nextRelease(state, p.id);
              return (
                <li key={p.id}>
                  <Link href={`/projects/${p.id}`} className="lift flex flex-col gap-2.5 rounded-lg border border-line p-4 hover:border-faint">
                    <span className="flex items-center gap-2.5">
                      <ProjectIcon letter={p.letter} tone={p.tone} size={24} />
                      <span className="flex-1 font-medium">{p.name}</span>
                      <StatusTag status={p.status} />
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      <Tag tone={healthTone(st.health)}>Health {st.health}%</Tag>
                      {st.oldestGate && <Tag tone="purple">Oldest gate {daysBetween(st.oldestGate.gate!.requestedAt, today)}d</Tag>}
                      {st.overdue.length > 0 && <Tag tone="orange">{st.overdue.length} overdue</Tag>}
                      {st.blocked.length > 0 && <Tag tone="red">{st.blocked.length} blocked</Tag>}
                    </span>
                    <span className="text-xs text-muted">{rel ? `v${rel.version} ${rel.phase} · due ${formatDate(rel.targetDate)}` : "No release planned"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <PortalSetup client={client} canEdit={canEdit} />

      <fieldset disabled={!canEdit} className="flex max-w-2xl flex-col gap-4">
        <SectionTitle>Details</SectionTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name">{(i) => <Input id={i} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Industry">{(i) => <Input id={i} value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} />}</Field>
          <Field label="Contact name">{(i) => <Input id={i} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} placeholder="Full name" />}</Field>
          <Field label="Contact email">{(i) => <Input id={i} type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} placeholder="name@company.com" />}</Field>
        </div>
        <p className="text-[13px] text-muted">
          Managed by: {state.users.filter((u) => u.role === "Project Manager" && u.portfolioClientIds?.includes(client.id)).map((u) => u.name).join(", ") || "no client-portfolio manager"}. {canEdit ? <Link href="/team" className="text-link hover:underline">Change in Users</Link> : null}
        </p>
        <div className="flex gap-2">
          <Button variant="primary" disabled={!dirty} onClick={() => actions.updateClient(client.id, { name: f.name, industry: f.industry, contactName: f.contactName, contactEmail: f.contactEmail })}>Save changes</Button>
          <Button disabled={!dirty} onClick={() => setF(client)}>Discard</Button>
        </div>
      </fieldset>
    </Page>
  );
}

const SHARE: { id: keyof PortalShare; label: string; hint: string }[] = [
  { id: "progress", label: "Progress", hint: "Published releases and milestones" },
  { id: "uat", label: "Release approval", hint: "Approve a release or ask for changes. This is the client's one approval gate." },
  { id: "requirements", label: "Requirement validation", hint: "Confirm requirements and acceptance criteria" },
  { id: "reports", label: "Reports", hint: "Reports sent to a client audience" },
  { id: "demos", label: "Demos", hint: "Ask for a demo, pick times; the project manager confirms or proposes another" },
  { id: "requests", label: "Requests", hint: "Raise requests that land in the backlog" },
];
const ALL_ON: PortalShare = { progress: true, uat: true, requirements: true, reports: true, decisions: false, requests: true, demos: true };

function PortalSetup({ client, canEdit }: { client: Client; canEdit: boolean }) {
  const { state, actions, toast } = useStore();
  const share = client.portal.share ?? ALL_ON;
  const on = client.portal.enabled;
  const setPortal = (p: Partial<Client["portal"]>) => actions.updateClient(client.id, { portal: { ...client.portal, ...p } }, true);
  const users = state.users.filter((u) => u.role === "Client" && u.clientId === client.id);
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle hint="Client users sign in with their own email and password" right={<Switch checked={on} disabled={!canEdit} onChange={(v) => { setPortal(v ? { enabled: true, share } : { enabled: false }); toast(v ? "Portal on for this client" : "Portal off · client users can't sign in"); }} label="Client portal" />}>Client portal</SectionTitle>
      <div className="grid gap-5 lg:grid-cols-[1fr_1.05fr]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Client users</span>
              {canEdit && <Link href={`/team?add=client&client=${client.id}`} className="text-[13px] text-link hover:underline">+ Add client user</Link>}
            </div>
            {users.length === 0 ? (
              <p className="rounded-md border border-dashed border-line px-3 py-3 text-[13px] text-muted">No client users yet. {canEdit ? "Add one to give this client portal access." : "A Company Admin can add them."}</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {users.map((u) => {
                  const ps = state.projects.filter((p) => p.members[u.id] === "Client");
                  return (
                    <li key={u.id} className={cx("flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]", !u.active && "opacity-60")}>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{u.name}</span> <span className="text-muted">· {u.email}</span>
                        <span className="block text-xs text-muted">{ps.length ? ps.map((p) => p.name).join(", ") : "No projects assigned"}{u.active ? "" : " · deactivated"}</span>
                      </span>
                      <Link href={`/portal?as=${client.id}`} className="inline-flex items-center gap-1 text-xs text-muted hover:text-text"><Eye size={12} /> Preview</Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {on && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">What the portal shows</span>
              <ul className="flex flex-col gap-1 rounded-lg border border-line p-2">
                {SHARE.map((x) => (
                  <li key={x.id}>
                    <label className="flex cursor-pointer items-start gap-2.5 rounded px-2 py-1.5 hover:bg-hover">
                      <input type="checkbox" disabled={!canEdit} checked={share[x.id] ?? true} onChange={(e) => setPortal({ share: { ...share, [x.id]: e.target.checked } })} className="mt-0.5 accent-[var(--accent)]" />
                      <span><span className="block text-[13px] font-medium">{x.label}</span><span className="block text-xs text-muted">{x.hint}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">Within progress, clients only see releases and milestones the project team published to them (project → Setup → Shared with the client).</p>
            </div>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted"><ShieldCheck size={13} className="text-tone-green" /> Clients never see internal risks, decisions, costs, other clients or team details. What they do is logged with their name.</p>
        </div>
        <PortalPreview client={client} share={share} on={on} />
      </div>
    </section>
  );
}

/** A small, static picture of the portal home so the PM knows what they're turning on. */
function PortalPreview({ client, share, on }: { client: Client; share: PortalShare; on: boolean }) {
  const { state } = useStore();
  const projects = state.projects.filter((p) => p.clientId === client.id);
  const tabs = SHARE.filter((x) => share[x.id] ?? true).map((x) => ({ progress: "Progress", uat: "Release approval", requirements: "To validate", reports: "Reports", decisions: "", requests: "Requests", demos: "Demos" })[x.id]);
  return (
    <figure className={cx("flex flex-col gap-2", !on && "opacity-60")}>
      <figcaption className="flex items-center gap-1.5 text-[13px] font-medium text-muted"><Eye size={14} /> What your client sees</figcaption>
      <div className="overflow-hidden rounded-xl border border-line bg-bg shadow-sm" aria-hidden="true">
        <div className="flex items-center gap-2 border-b border-line bg-side px-3 py-2">
          <span className="size-2.5 rounded-full bg-tone-gray-bg" /><span className="size-2.5 rounded-full bg-tone-gray-bg" /><span className="size-2.5 rounded-full bg-tone-gray-bg" />
          <span className="ml-2 flex-1 truncate rounded bg-bg px-2 py-0.5 text-center text-[11px] text-faint">pmo.obelion.com/portal</span>
        </div>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between"><span className="text-[11px] font-medium text-tone-orange">Client portal</span><span className="text-[11px] text-muted">{client.name}</span></div>
          <div className="text-base font-bold">Hello, {(state.users.find((u) => u.role === "Client" && u.clientId === client.id)?.name ?? client.contactName).split(" ")[0] || client.name}</div>
          <div className="flex flex-wrap gap-1">{tabs.length ? tabs.map((t, i) => <span key={t} className={cx("rounded px-2 py-0.5 text-[11px]", i === 0 ? "bg-hover font-medium" : "text-muted")}>{t}</span>) : <span className="text-[11px] text-faint">Nothing shared yet</span>}</div>
          {share.progress && projects.slice(0, 2).map((p) => {
            const r = state.releases.filter((x) => x.projectId === p.id && !["Released", "Post-Release"].includes(x.phase)).sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
            return (
              <div key={p.id} className="rounded-lg border border-line p-2.5">
                <div className="flex items-center gap-2 text-[12px] font-medium"><ProjectIcon letter={p.letter} tone={p.tone} size={16} />{p.name}{r && <span className="ml-auto"><StatusTag status={r.phase} /></span>}</div>
                <div className="mt-2 grid grid-cols-7 gap-0.5">{[0, 1, 2, 3, 4, 5, 6].map((i) => { const step = r ? ["Planning", "In Progress", "Testing", "UAT", "Pre-Release", "Released", "Post-Release"].indexOf(r.phase) : -1; return <span key={i} className={cx("h-1 rounded-full", i < step ? "bg-fill-green" : i === step ? "bg-accent" : "bg-tone-gray-bg")} />; })}</div>
              </div>
            );
          })}
          {share.uat && <div className="flex items-center gap-2 rounded-lg bg-side px-2.5 py-2 text-[11px]"><span className="flex-1">Approve a release</span><span className="rounded bg-accent px-1.5 py-0.5 font-medium text-on-accent">Approve</span><span className="rounded border border-line px-1.5 py-0.5">Request changes</span></div>}
          {share.requirements && <div className="flex items-center gap-2 rounded-lg bg-side px-2.5 py-2 text-[11px]"><span className="flex-1">Validate requirements and criteria</span><span className="rounded bg-accent px-1.5 py-0.5 font-medium text-on-accent">Validate</span></div>}
        </div>
      </div>
    </figure>
  );
}
