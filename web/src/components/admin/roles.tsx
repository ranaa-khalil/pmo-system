"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Copy, Lock, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { Panel, PermButton } from "./parts";
import { BUILTIN_ADMIN_ROLES, PERMS, ROLE_SUMMARY, useAdmin, type AdminPerm } from "@/lib/admin-store";
import { BUILTIN_PERMS, PERM_AREAS, ROLE_HELP, SYSTEM_ROLES, type PermArea, type PermLevel, type RoleBase, type WorkspaceRole } from "@/lib/types";
import type { CustomAdminRole } from "@/lib/admin-types";
import { useStore } from "@/lib/store";
import { Button, ConfirmModal, Drawer, Field, FieldError, Input, Modal, Select, Switch, Tag, Textarea, cx } from "@/components/ui";

const ADMIN_ROLES = BUILTIN_ADMIN_ROLES;
/** A checkbox with its label shown. */
function Tick({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 py-0.5 text-[13px]">
      <input type="checkbox" checked={checked} onChange={onChange} className="size-4 accent-[var(--accent)]" />
      {label}
    </label>
  );
}
const LEVEL_LABEL: Record<PermLevel, string> = { none: "None", view: "View", edit: "Edit" };
const BASES: RoleBase[] = ["Project Manager", "Team Member", "Observer"];
const PERM_LABEL: Record<AdminPerm, string> = {
  tenants: "Create, suspend and change tenants",
  billing: "Billing details and renewals",
  plans: "Plans, prices and report packaging",
  support: "Open a workspace for support",
  users: "Set passwords, lock and unlock users",
  admins: "Add and remove platform admins",
  settings: "Platform settings, widgets and defaults",
};

/** What each workspace role can do. Fixed by the access-control spec (v3.2); tenants assign roles, they don't redefine them. */
const WORKSPACE: { cap: string; v: [string, string, string, string, string] }[] = [
  { cap: "Users, roles and access", v: ["Full", "Add Team Members and Observers to own projects", "—", "—", "—"] },
  { cap: "Projects and work items", v: ["Full", "Own projects", "Own projects", "Read", "—"] },
  { cap: "Plan, roadmap and milestones", v: ["Full", "Own projects", "Update own work", "Read", "Published only"] },
  { cap: "Risks and issues", v: ["Full", "Own projects", "Create and update", "Read", "—"] },
  { cap: "Approval gates", v: ["When holding the gate role", "When holding the gate role", "When holding the gate role", "—", "Release (UAT) approval only"] },
  { cap: "Decisions", v: ["Full", "Own projects", "Read", "Read", "Own approvals only"] },
  { cap: "Reports", v: ["Get and configure", "Get the reports granted to the role", "Get the reports granted to the role", "Get the reports granted to the role", "Client reports sent to them"] },
  { cap: "Clients and portal", v: ["Full", "Own client portfolio", "—", "—", "Own account"] },
  { cap: "Publish to the client", v: ["Full", "Own projects", "—", "—", "—"] },
  { cap: "Demo requests", v: ["Confirm or reschedule", "Confirm or reschedule (own projects)", "View", "View", "Request and respond"] },
  { cap: "Workspace settings", v: ["Full", "—", "—", "—", "—"] },
];

function Cell({ v }: { v: string }) {
  if (v === "—") return <Minus size={14} className="text-faint" aria-label="No" />;
  if (v === "Full") return <span className="inline-flex items-center gap-1 text-tone-green"><Check size={14} /> Full</span>;
  return <span>{v}</span>;
}

export function RolesAndPermissions() {
  const { state, actions, can } = useAdmin();
  const { fullState: ws, toast } = useStore();
  const [edit, setEdit] = useState<{ role?: WorkspaceRole; base?: RoleBase } | null>(null);
  const [del, setDel] = useState<WorkspaceRole | null>(null);
  const [adminEdit, setAdminEdit] = useState<{ role?: CustomAdminRole } | null>(null);
  const planName = (id: string) => state.plans.find((p) => p.id === id)?.name ?? id;
  const usedBy = (id: string) => ws.users.filter((u) => u.customRoleId === id).length;
  const adminsWith = (id: string) => state.admins.filter((a) => a.role === id).length;
  const canEdit = can("settings");

  return (
    <>
      <Panel title="Workspace roles" right={<PermButton perm="settings" size="sm" variant="primary" onClick={() => setEdit({})}><Plus size={13} /> New role</PermButton>}>
        <div className="flex flex-col gap-5">
          <p className="text-[13px] text-muted">
            Roles you add here appear in every tenant whose plan includes them. Company Admins assign them in <b className="font-medium text-text">Users</b>; they can&apos;t change them. A person can still hold a different role on each project.
          </p>

          <div className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold">Custom roles <span className="font-normal text-muted">{state.workspaceRoles.length}</span></h3>
            {state.workspaceRoles.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-muted">No custom roles yet. Start from a built-in role and choose what it can see and change.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[820px] text-[13px]">
                  <thead>
                    <tr className="border-b border-line bg-side text-left text-xs text-muted">
                      <th className="px-3 py-2 font-medium">Role</th>
                      <th className="px-3 py-2 font-medium">Starts from</th>
                      <th className="px-3 py-2 font-medium">Can edit</th>
                      <th className="px-3 py-2 font-medium">Plans</th>
                      <th className="px-3 py-2 font-medium">Users</th>
                      <th className="px-3 py-2 font-medium">Active</th>
                      <th className="w-20" />
                    </tr>
                  </thead>
                  <tbody>
                    {state.workspaceRoles.map((r) => {
                      const edits = PERM_AREAS.filter((a) => r.perms[a.id] === "edit").map((a) => a.label);
                      const n = usedBy(r.id);
                      return (
                        <tr key={r.id} className={cx("border-b border-line align-top last:border-0", !r.active && "text-muted")}>
                          <td className="px-3 py-2.5"><div className="font-medium text-text">{r.name}</div><div className="max-w-[280px] text-xs text-muted">{r.description}</div></td>
                          <td className="px-3 py-2.5">{r.base}</td>
                          <td className="max-w-[240px] px-3 py-2.5 text-xs">{edits.length ? edits.join(", ") : "Nothing (view only)"}</td>
                          <td className="px-3 py-2.5 text-xs">{r.planIds.length ? r.planIds.map(planName).join(", ") : "All plans"}</td>
                          <td className="px-3 py-2.5 tabular-nums">{n}</td>
                          <td className="px-3 py-2.5"><Switch label={`${r.name} active`} checked={r.active} disabled={!canEdit} onChange={(v) => { actions.setWorkspaceRoleActive(r.id, v); toast(v ? `${r.name} is available again` : `${r.name} turned off. Its users fall back to ${r.base} until they're moved.`); }} /></td>
                          <td className="px-2 py-2 text-right">
                            {canEdit && (
                              <span className="inline-flex gap-0.5">
                                <button type="button" aria-label={`Edit ${r.name}`} title="Edit" onClick={() => setEdit({ role: r })} className="rounded p-1.5 text-muted hover:bg-hover hover:text-text"><Pencil size={14} /></button>
                                <button type="button" aria-label={`Delete ${r.name}`} title={n ? "Move its users to another role first" : "Delete"} disabled={n > 0} onClick={() => setDel(r)} className="rounded p-1.5 text-muted hover:bg-tone-red-bg hover:text-tone-red disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted"><Trash2 size={14} /></button>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><Lock size={13} className="text-muted" /> Built-in roles <span className="font-normal text-muted">locked, the same in every tenant</span></h3>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[880px] text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-side text-left text-xs text-muted">
                    <th className="px-3 py-2 font-medium">Capability</th>
                    {SYSTEM_ROLES.map((r) => (
                      <th key={r} className="px-3 py-2 font-medium" title={ROLE_HELP[r]}>
                        <span className="flex items-center gap-1.5">{r}
                          {canEdit && (BASES as string[]).includes(r) && (
                            <button type="button" onClick={() => setEdit({ base: r as RoleBase })} aria-label={`New role from ${r}`} title={`New role from ${r}`} className="rounded p-0.5 text-muted hover:bg-hover hover:text-text"><Copy size={12} /></button>
                          )}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {WORKSPACE.map((row) => (
                    <tr key={row.cap} className="border-b border-line align-top last:border-0">
                      <td className="px-3 py-2 font-medium">{row.cap}</td>
                      {row.v.map((v, i) => (
                        <td key={i} className="px-3 py-2 text-muted"><Cell v={v} /></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted">Approval gates aren&apos;t part of a role. Whatever their role, a person signs a gate only when they hold its gate role on the project, and never one they asked for. Clients keep their fixed portal access.</p>
          </div>
        </div>
      </Panel>

      <Panel title="Platform admin roles" right={<span className="flex items-center gap-3"><Link href="/admin/people" className="text-xs text-link hover:underline">Assign in Users</Link><PermButton perm="settings" size="sm" onClick={() => setAdminEdit({})}><Plus size={13} /> New admin role</PermButton></span>}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-muted">Obelion staff who use this console. Everyone can read everything; these are the changes each role can make. Built-in roles are locked.</p>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead>
                <tr className="border-b border-line bg-side text-left text-xs text-muted">
                  <th className="px-3 py-2 font-medium">Can</th>
                  {ADMIN_ROLES.map((r) => (
                    <th key={r} className="px-3 py-2 text-center font-medium" title={ROLE_SUMMARY[r]}><span className="inline-flex items-center gap-1"><Lock size={11} className="text-faint" />{r}</span></th>
                  ))}
                  {state.adminRoles.map((r) => (
                    <th key={r.id} className="px-3 py-2 text-center font-medium text-text" title={r.description}>
                      <span className="inline-flex items-center gap-1">{r.name}
                        {canEdit && <button type="button" aria-label={`Edit ${r.name}`} onClick={() => setAdminEdit({ role: r })} className="rounded p-0.5 text-muted hover:bg-hover hover:text-text"><Pencil size={12} /></button>}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Object.keys(PERM_LABEL) as AdminPerm[]).map((p) => (
                  <tr key={p} className="border-b border-line last:border-0">
                    <td className="px-3 py-2">{PERM_LABEL[p]}</td>
                    {ADMIN_ROLES.map((r) => (
                      <td key={r} className="px-3 py-2 text-center">{PERMS[r].includes(p) ? <Check size={15} className="inline text-tone-green" aria-label="Yes" /> : <Minus size={14} className="inline text-faint" aria-label="No" />}</td>
                    ))}
                    {state.adminRoles.map((r) => (
                      <td key={r.id} className="px-3 py-2 text-center">{r.perms.includes(p) ? <Check size={15} className="inline text-tone-green" aria-label="Yes" /> : <Minus size={14} className="inline text-faint" aria-label="No" />}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      <RoleDrawer open={!!edit} role={edit?.role} base={edit?.base} onClose={() => setEdit(null)} />
      <AdminRoleModal open={!!adminEdit} role={adminEdit?.role} used={adminEdit?.role ? adminsWith(adminEdit.role.id) : 0} onClose={() => setAdminEdit(null)} />
      <ConfirmModal open={!!del} danger title={`Delete ${del?.name}?`} body="It disappears from every tenant's role list. Nobody holds it now." confirm="Delete role" onClose={() => setDel(null)} onConfirm={() => { if (del) { actions.deleteWorkspaceRole(del.id); toast(`${del.name} deleted`); } setDel(null); }} />
    </>
  );
}

function LevelPicker({ value, onChange, label }: { value: PermLevel; onChange: (v: PermLevel) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line p-0.5">
      {(["none", "view", "edit"] as PermLevel[]).map((l) => (
        <button key={l} type="button" role="radio" aria-checked={value === l} onClick={() => onChange(l)} className={cx("min-w-[52px] rounded px-2 py-1 text-xs", value === l ? (l === "edit" ? "bg-fill-green font-medium text-white" : l === "view" ? "bg-active font-medium text-text" : "bg-hover font-medium text-text") : "text-muted hover:text-text")}>
          {LEVEL_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

function RoleDrawer({ open, role, base, onClose }: { open: boolean; role?: WorkspaceRole; base?: RoleBase; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const blank = (b: RoleBase) => ({ name: "", description: "", base: b, perms: { ...BUILTIN_PERMS[b] }, planIds: [] as string[], active: true });
  const [f, setF] = useState(blank("Observer"));
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTried(false);
    setF(role ? { name: role.name, description: role.description, base: role.base, perms: { ...role.perms }, planIds: [...role.planIds], active: role.active } : blank(base ?? "Observer"));
  }, [open, role, base]);
  const taken = state.workspaceRoles.some((r) => r.id !== role?.id && r.name.trim().toLowerCase() === f.name.trim().toLowerCase()) || (SYSTEM_ROLES as string[]).some((r) => r.toLowerCase() === f.name.trim().toLowerCase());
  const nameErr = !f.name.trim() ? "Give the role a name" : taken ? "A role with this name already exists" : null;
  const setPerm = (a: PermArea, l: PermLevel) => setF({ ...f, perms: { ...f.perms, [a]: l } });
  const plans = state.plans.filter((p) => !p.archived || f.planIds.includes(p.id));
  const save = () => {
    setTried(true);
    if (nameErr) return;
    actions.saveWorkspaceRole({ ...f, name: f.name.trim(), description: f.description.trim(), id: role?.id });
    toast(role ? `${f.name.trim()} saved` : `${f.name.trim()} added. Company Admins can now assign it.`, { tone: "success" });
    onClose();
  };
  return (
    <Drawer open={open} onClose={onClose} width={620} label="Workspace role" title={<div className="font-semibold">{role ? `Edit ${role.name}` : "New workspace role"}</div>} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{role ? "Save role" : "Add role"}</Button></>}>
      <div className="flex flex-col gap-5 px-5 py-5">
        <Field label="Name">{(id) => <><Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. PMO Analyst" /><FieldError>{tried && nameErr}</FieldError></>}</Field>
        <Field label="Description" optional>{(id) => <Textarea id={id} rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Who it's for, in one sentence" />}</Field>
        <Field label="Starts from" hint="Decides how the person joins projects and which gate roles they can hold. Changing it resets the permissions below.">
          {(id) => (
            <Select id={id} value={f.base} onChange={(e) => { const b = e.target.value as RoleBase; setF({ ...f, base: b, perms: { ...BUILTIN_PERMS[b] } }); }}>
              {BASES.map((b) => <option key={b}>{b}</option>)}
            </Select>
          )}
        </Field>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Permissions</span>
          <div className="divide-y divide-line rounded-lg border border-line">
            {PERM_AREAS.map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{a.label}</div><div className="text-xs text-muted">{a.help}</div></div>
                <LevelPicker label={a.label} value={f.perms[a.id]} onChange={(l) => setPerm(a.id, l)} />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">Project areas apply on projects where the person holds this role. If a Company Admin gives them another role on one project, that role&apos;s rules apply there.</p>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Plans</span>
          <Tick checked={f.planIds.length === 0} onChange={() => setF({ ...f, planIds: f.planIds.length ? [] : plans.map((p) => p.id) })} label="Every plan" />
          <div className="grid grid-cols-2 gap-1.5 pl-1">
            {plans.map((p) => (
              <Tick key={p.id} checked={f.planIds.length === 0 || f.planIds.includes(p.id)} onChange={() => { const cur = f.planIds.length ? f.planIds : plans.map((x) => x.id); const next = cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]; setF({ ...f, planIds: next.length === plans.length ? [] : next }); }} label={p.name} />
            ))}
          </div>
          <p className="text-xs text-muted">Tenants on other plans don&apos;t see this role.</p>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2.5">
          <div><div className="text-[13px] font-medium">Active</div><div className="text-xs text-muted">When off, nobody new can get it, and its users fall back to {f.base}.</div></div>
          <Switch label="Active" checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
        </div>
      </div>
    </Drawer>
  );
}

function AdminRoleModal({ open, role, used, onClose }: { open: boolean; role?: CustomAdminRole; used: number; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const [f, setF] = useState({ name: "", description: "", perms: [] as AdminPerm[] });
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTried(false);
    setF(role ? { name: role.name, description: role.description, perms: [...role.perms] } : { name: "", description: "", perms: [] });
  }, [open, role]);
  const taken = state.adminRoles.some((r) => r.id !== role?.id && r.name.trim().toLowerCase() === f.name.trim().toLowerCase()) || (ADMIN_ROLES as string[]).some((r) => r.toLowerCase() === f.name.trim().toLowerCase());
  const nameErr = !f.name.trim() ? "Give the role a name" : taken ? "A role with this name already exists" : null;
  const toggle = (p: AdminPerm) => setF({ ...f, perms: f.perms.includes(p) ? f.perms.filter((x) => x !== p) : [...f.perms, p] });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={role ? `Edit ${role.name}` : "New platform admin role"}
      footer={
        <>
          {role && <Button variant="ghost" className="mr-auto text-tone-red" disabled={used > 0} title={used ? "Move its admins to another role first" : undefined} onClick={() => { actions.deleteAdminRole(role.id); toast(`${role.name} deleted`); onClose(); }}><Trash2 size={13} /> Delete</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => { setTried(true); if (nameErr) return; actions.saveAdminRole({ id: role?.id, name: f.name.trim(), description: f.description.trim(), perms: f.perms }); toast(role ? `${f.name.trim()} saved` : `${f.name.trim()} added`, { tone: "success" }); onClose(); }}>{role ? "Save role" : "Add role"}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">{(id) => <><Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Customer success" /><FieldError>{tried && nameErr}</FieldError></>}</Field>
        <Field label="Description" optional>{(id) => <Input id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">Can change</span>
          {(Object.keys(PERM_LABEL) as AdminPerm[]).map((p) => <Tick key={p} checked={f.perms.includes(p)} onChange={() => toggle(p)} label={PERM_LABEL[p]} />)}
          <p className="mt-1 text-xs text-muted">Every admin can read everything. {used ? `${used} admin${used === 1 ? " has" : "s have"} this role.` : ""}</p>
        </div>
      </div>
    </Modal>
  );
}
