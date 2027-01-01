"use client";

import { AreaGate } from "@/components/area-gate";
import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Page } from "@/components/shell";
import { Avatar, Button, Field, Input, Modal, PageHeader, ProjectIcon, Select, Tag } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { can } from "@/lib/selectors";
import { daysBetween, todayISO } from "@/lib/dates";
import { byId } from "@/lib/selectors";
import type { Client } from "@/lib/types";

export default function ClientsPage() {
  return (
    <AreaGate area="clients" title="Clients">
      <ClientsList />
    </AreaGate>
  );
}

function ClientsList() {
  const { state, actions } = useStore();
  const me = useMe();
  const [open, setOpen] = useState(false);
  const blank: Omit<Client, "id" | "portal"> = { name: "", contactName: "", contactEmail: "", industry: "", accountManagerId: null };
  const [f, setF] = useState(blank);
  const today = todayISO();

  return (
    <Page crumbs={[{ label: "Clients" }]} width="wide" skeleton="table" actions={can(state, me.id, "clients") ? <Button variant="primary" onClick={() => { setF(blank); setOpen(true); }}><Plus size={14} /> New client</Button> : undefined}>
      <PageHeader title="Clients" lead={`${state.clients.length} clients · ${state.projects.length} projects · ${state.clients.filter((c) => c.portal.enabled).length} with a client portal`} />
      <div className="overflow-x-auto">
        <table className="data-table min-w-[860px]">
          <thead>
            <tr>
              <th scope="col" style={{ width: "24%" }}>Client</th>
              <th scope="col" style={{ width: "22%" }}>Contact</th>
              <th scope="col" style={{ width: "16%" }}>Managed by</th>
              <th scope="col" style={{ width: "28%" }}>Engagements</th>
              <th scope="col" style={{ width: "10%" }}>Portal users</th>
            </tr>
          </thead>
          <tbody>
            {state.clients.map((c) => {
              const projects = state.projects.filter((p) => p.clientId === c.id);
              const am = state.users.find((u) => u.role === "Project Manager" && u.portfolioClientIds?.includes(c.id));
              return (
                <tr key={c.id}>
                  <td>
                    <Link href={`/clients/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                    <div className="text-xs text-muted">{c.industry || "—"}</div>
                  </td>
                  <td>
                    {c.contactName ? (
                      <>
                        <div className="text-[13px]">{c.contactName}</div>
                        {c.contactEmail && <a href={`mailto:${c.contactEmail}`} className="text-xs text-link hover:underline">{c.contactEmail}</a>}
                      </>
                    ) : (
                      <Link href={`/clients/${c.id}`} className="text-[13px] text-tone-orange hover:underline">Add a contact</Link>
                    )}
                  </td>
                  <td>{am ? <span className="flex items-center gap-1.5 text-[13px]"><Avatar name={am.name} tone={am.tone} size={20} />{am.name}</span> : <span className="text-[13px] text-muted">Unassigned</span>}</td>
                  <td>
                    {projects.length === 0 ? (
                      <span className="text-[13px] text-muted">No projects yet</span>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {projects.map((p) => {
                          const gate = state.releases.filter((r) => r.projectId === p.id && r.gate).sort((a, b) => a.gate!.requestedAt.localeCompare(b.gate!.requestedAt))[0];
                          return (
                            <Link key={p.id} href={`/projects/${p.id}`} className="flex items-center gap-1.5 text-[13px] hover:underline">
                              <ProjectIcon letter={p.letter} tone={p.tone} size={16} />
                              {p.name}
                              {gate && <Tag tone="purple" className="h-5 px-1.5 text-[11px]">gate {daysBetween(gate.gate!.requestedAt, today)}d</Tag>}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td>{c.portal.enabled ? <Tag tone="green">{state.users.filter((u) => u.role === "Client" && u.clientId === c.id && u.active).length} users</Tag> : <Tag tone="gray">Off</Tag>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="New client" footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => { actions.addClient({ ...f, name: f.name.trim() }); setOpen(false); }}>Add client</Button></>}>
        <Field label="Organisation">{(id) => <Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Ministry of Health" />}</Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Industry" optional>{(id) => <Input id={id} value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} />}</Field>
          <Field label="Contact name" optional>{(id) => <Input id={id} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} placeholder="Full name" />}</Field>
          <Field label="Contact email" hint="Needed to turn on the client portal" optional>{(id) => <Input id={id} type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} placeholder="name@company.com" />}</Field>
        </div>
      </Modal>
    </Page>
  );
}
