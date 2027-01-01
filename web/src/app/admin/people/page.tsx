"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { KeyRound, Lock, MoreHorizontal, Plus, Search, ShieldCheck, Trash2, Unlock } from "lucide-react";
import { PasswordModal } from "@/components/admin/tenant-tabs";
import { AdminPage } from "@/components/admin/shell";
import { PermButton, ReasonModal } from "@/components/admin/parts";
import { BUILTIN_ADMIN_ROLES, ROLE_SUMMARY, adminRoleName, isBuiltinAdminRole, useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import type { AdminRole, TenantUser } from "@/lib/admin-types";
import { relative } from "@/lib/dates";
import { usePersistentState } from "@/lib/hooks";
import { Button, ConfirmModal, EmptyState, Field, FieldError, InlineSelect, Input, Menu, MenuItem, Modal, Segmented, Select, Tag, PageHeader, Tabs } from "@/components/ui";

export default function PeoplePage() {
  const [view, setView] = usePersistentState<"users" | "admins">("admin:people:view", "users");
  const { state } = useAdmin();
  return (
    <AdminPage crumbs={[{ label: "Users" }]} width="wide">
      <PageHeader title={<>Users</>} lead={<>Find anyone on the platform, reset access, and manage who can use this console.</>} />
      <Tabs label="Users" value={view} onChange={setView} tabs={[{ id: "users", label: "Tenant users", count: state.users.length }, { id: "admins", label: "Platform admins", count: state.admins.length }]} className="-mb-3" />
      {view === "users" ? <AllUsers /> : <Admins />}
    </AdminPage>
  );
}

function AllUsers() {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const [q, setQ] = useState("");
  const [tenant, setTenant] = useState("all");
  const [status, setStatus] = useState("all");
  const [lock, setLock] = useState<TenantUser | null>(null);
  const [pw, setPw] = useState<TenantUser | null>(null);
  const shown = useMemo(
    () => state.users.filter((u) => (tenant === "all" || u.tenantId === tenant) && (status === "all" || u.status === status) && (!q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()))),
    [state.users, tenant, status, q],
  );
  const tone = { Active: "green", Invited: "blue", Locked: "orange", Deactivated: "gray" } as const;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search users" className="w-full pl-8" />
        </div>
        <Select aria-label="Tenant" value={tenant} onChange={(e) => setTenant(e.target.value)} className="w-52">
          <option value="all">All tenants</option>
          {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-36">
          <option value="all">Any status</option>
          {["Active", "Locked", "Deactivated"].map((s) => <option key={s}>{s}</option>)}
        </Select>
        <span className="text-[13px] text-muted">{shown.length} people</span>
      </div>
      {shown.length === 0 ? (
        <EmptyState title="No one matches" body="Try another tenant or status, or clear the search." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr className="border-b border-line bg-side text-left text-xs text-muted"><th className="px-4 py-2 font-medium">Person</th><th className="px-3 py-2 font-medium">Tenant</th><th className="px-3 py-2 font-medium">Role</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Last active</th><th className="w-10" /></tr></thead>
            <tbody>
              {shown.map((u) => {
                const t = state.tenants.find((x) => x.id === u.tenantId);
                return (
                  <tr key={u.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5"><div className="font-medium">{u.name}</div><div className="text-xs text-muted">{u.email}</div></td>
                    <td className="px-3 py-2.5">{t ? <Link href={`/admin/tenants/${t.id}?tab=members`} className="hover:underline">{t.name}</Link> : "—"}</td>
                    <td className="px-3 py-2.5">{u.role}</td>
                    <td className="px-3 py-2.5"><Tag tone={tone[u.status]}>{u.status}</Tag></td>
                    <td className="px-3 py-2.5 text-muted">{u.lastActiveAt ? relative(u.lastActiveAt.slice(0, 10)) : "Never"}</td>
                    <td className="pr-2">
                      {can("users") && u.status !== "Deactivated" && (
                        <Menu align="right" trigger={({ toggle, open }) => <button type="button" onClick={toggle} aria-expanded={open} aria-label={`Actions for ${u.name}`} className="flex size-7 items-center justify-center rounded text-muted hover:bg-hover hover:text-text"><MoreHorizontal size={16} /></button>}>
                          {(close) => (
                            <>
                              <MenuItem icon={<KeyRound size={15} />} onClick={() => { close(); setPw(u); }}>Set new password</MenuItem>
                              {u.status === "Active" && <MenuItem icon={<Lock size={15} />} onClick={() => { close(); setLock(u); }}>Lock account</MenuItem>}
                              {u.status === "Locked" && <MenuItem icon={<Unlock size={15} />} onClick={() => { close(); actions.setMemberStatus(u.id, "Active"); toast(`${u.name} unlocked`); }}>Unlock account</MenuItem>}
                            </>
                          )}
                        </Menu>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ReasonModal open={!!lock} title={`Lock ${lock?.name}?`} body="They are signed out everywhere and can't sign in until unlocked." confirm="Lock account" danger onClose={() => setLock(null)} onConfirm={(r) => { actions.setMemberStatus(lock!.id, "Locked", r); toast(`${lock!.name} locked`); setLock(null); }} />
      <PasswordModal user={pw} onClose={() => setPw(null)} />
    </div>
  );
}

function Admins() {
  const { state, actions, can, me } = useAdmin();
  const { toast } = useStore();
  const [invite, setInvite] = useState(false);
  const [remove, setRemove] = useState<string | null>(null);
  const supers = state.admins.filter((a) => a.role === "Super admin" && a.status !== "Deactivated").length;
  const T = { "Super admin": "purple", Support: "blue", Billing: "green" } as const;
  const tone = (r: AdminRole) => (isBuiltinAdminRole(r) ? T[r] : "orange");
  const roles: { id: AdminRole; name: string; summary: string }[] = [...BUILTIN_ADMIN_ROLES.map((r) => ({ id: r as AdminRole, name: r, summary: ROLE_SUMMARY[r] })), ...state.adminRoles.map((r) => ({ id: r.id as AdminRole, name: r.name, summary: r.description }))];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {roles.map((r) => (
          <div key={r.id} className="rounded-lg border border-line p-4">
            <Tag tone={tone(r.id)}><ShieldCheck size={11} /> {r.name}</Tag>
            <p className="mt-2 text-[13px] text-muted">{r.summary}</p>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <p className="flex-1 text-[13px] text-muted">Everyone who can sign in to this console. There must always be at least one super admin.</p>
        <PermButton perm="admins" variant="primary" onClick={() => setInvite(true)}><Plus size={14} /> Add admin</PermButton>
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead><tr className="border-b border-line bg-side text-left text-xs text-muted"><th className="px-4 py-2 font-medium">Admin</th><th className="px-3 py-2 font-medium">Role</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Last active</th><th className="w-12" /></tr></thead>
          <tbody>
            {state.admins.map((a) => {
              const lastSuper = a.role === "Super admin" && supers <= 1;
              const self = a.id === me?.id;
              return (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5"><div className="font-medium">{a.name}{self && <span className="font-normal text-muted"> (you)</span>}</div><div className="text-xs text-muted">{a.email}</div></td>
                  <td className="px-3 py-2.5">
                    {can("admins") && !self && !lastSuper ? (
                      <InlineSelect aria-label={`Role of ${a.name}`} value={a.role} onChange={(e) => { actions.setAdminRole(a.id, e.target.value as AdminRole); toast(`${a.name} is now ${adminRoleName(state, e.target.value)}`); }}>
                        {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </InlineSelect>
                    ) : <Tag tone={tone(a.role)}>{adminRoleName(state, a.role)}</Tag>}
                  </td>
                  <td className="px-3 py-2.5"><Tag tone={a.status === "Active" ? "green" : a.status === "Invited" ? "blue" : "gray"}>{a.status}</Tag></td>
                  <td className="px-3 py-2.5 text-muted">{a.lastActiveAt ? relative(a.lastActiveAt.slice(0, 10)) : "Never"}</td>
                  <td className="pr-3 text-right">
                    {can("admins") && !self && !lastSuper && (
                      <button type="button" aria-label={`Remove ${a.name}`} title="Remove admin" onClick={() => setRemove(a.id)} className="rounded p-1.5 text-muted hover:bg-tone-red-bg hover:text-tone-red"><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <InviteAdmin open={invite} onClose={() => setInvite(false)} />
      <ConfirmModal open={!!remove} danger title="Remove this admin?" body="They lose access to the platform admin console right away. Their past actions stay in the audit log." confirm="Remove admin" onClose={() => setRemove(null)} onConfirm={() => { actions.removeAdmin(remove!); toast("Admin removed"); setRemove(null); }} />
    </div>
  );
}

function InviteAdmin({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const [f, setF] = useState({ name: "", email: "", password: "", role: "Support" as AdminRole });
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setF({ name: "", email: "", password: "", role: "Support" });
      setTried(false);
    }
  }, [open]);
  const emailErr = !/^\S+@\S+\.\S+$/.test(f.email.trim()) ? "Enter a valid email" : state.admins.some((a) => a.email.toLowerCase() === f.email.trim().toLowerCase()) ? "Already an admin" : null;
  return (
    <Modal open={open} onClose={onClose} title="Add a platform admin" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { setTried(true); if (!f.name.trim() || emailErr || f.password.length < 8) return; actions.inviteAdmin(f.name.trim(), f.email.trim(), f.role, f.password); toast(`${f.name.trim()} can sign in now`, { tone: "success" }); onClose(); }}>Add admin</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Name">{(id) => <><Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><FieldError>{tried && !f.name.trim() && "Enter a name"}</FieldError></>}</Field>
        <Field label="Email">{(id) => <><Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /><FieldError>{tried && emailErr}</FieldError></>}</Field>
        <Field label="Password" hint="At least 8 characters. Share it with them securely.">{(id) => <><Input id={id} type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><FieldError>{tried && f.password.length < 8 && "At least 8 characters"}</FieldError></>}</Field>
        <Field label="Role" hint={isBuiltinAdminRole(f.role) ? ROLE_SUMMARY[f.role] : state.adminRoles.find((r) => r.id === f.role)?.description}>
          {(id) => <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as AdminRole })}><option>Support</option><option>Billing</option><option>Super admin</option>{state.adminRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}
        </Field>
        <p className="text-xs text-muted">They sign in on the same page as everyone else and go straight to this console. <Link href="/admin/settings?tab=roles" className="text-link hover:underline">What each role can do</Link></p>
      </div>
    </Modal>
  );
}
