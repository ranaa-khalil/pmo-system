"use client";

import { AreaGate } from "@/components/area-gate";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { KeyRound, Pencil, Search, UserPlus } from "lucide-react";
import { Page } from "@/components/shell";
import { Avatar, Button, Chip, ConfirmButton, Drawer, EmptyState, Field, FieldError, Input, PageHeader, ProjectIcon, Select, Tag, cx } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { can, customRoleOf, isWorkspaceAdmin, projectAccess, roleLabel, workload } from "@/lib/selectors";
import { ROLE_HELP, SYSTEM_ROLES, type ProjectRole, type SystemRole, type User } from "@/lib/types";
import { relative } from "@/lib/dates";

const ROLE_TONE: Record<SystemRole, "purple" | "blue" | "green" | "gray" | "orange"> = { "Company Admin": "purple", "Project Manager": "blue", "Team Member": "green", Observer: "gray", Client: "orange" };

export default function UsersPage() {
  return (
    <AreaGate area="users" title="Users">
      <Suspense fallback={null}>
        <Users />
      </Suspense>
    </AreaGate>
  );
}

function Users() {
  const { state, fullState } = useStore();
  const me = useMe();
  const admin = can(fullState, me.id, "users");
  const sp = useSearchParams();
  const router = useRouter();
  const [role, setRole] = useState<SystemRole | "all">("all");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const [preset, setPreset] = useState<{ role: SystemRole; clientId: string | null } | null>(null);
  useEffect(() => {
    if (admin && sp.get("add") === "client") {
      setPreset({ role: "Client", clientId: sp.get("client") });
      setEdit("new");
      router.replace("/team", { scroll: false });
    }
  }, [admin, sp, router]);

  // Company Admins manage everyone; others see the people they work with, never clients.
  const all = admin ? fullState.users : fullState.users.filter((u) => u.role !== "Client");
  const people = all
    .filter((u) => (role === "all" || u.role === role) && (!q || `${u.name} ${u.email} ${u.title}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(b.active) - Number(a.active) || SYSTEM_ROLES.indexOf(a.role) - SYSTEM_ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
  const access = (u: User) => {
    if (u.role === "Company Admin") return "Whole workspace";
    const ps = fullState.projects.filter((p) => projectAccess(fullState, u.id, p));
    const pf = (u.portfolioClientIds ?? []).map((c) => fullState.clients.find((x) => x.id === c)?.name).filter(Boolean);
    const parts = [];
    if (pf.length) parts.push(`Client portfolio: ${pf.join(", ")}`);
    if (ps.length) parts.push(ps.length <= 2 ? ps.map((p) => `${p.name}${p.members[u.id] && p.members[u.id] !== u.role && u.role !== "Client" ? ` (${p.members[u.id]})` : ""}`).join(", ") : `${ps.length} projects`);
    return parts.join(" · ") || "No access yet";
  };

  return (
    <Page crumbs={[{ label: "Users" }]} width="wide" skeleton="table" actions={admin ? <Button variant="primary" onClick={() => { setPreset(null); setEdit("new"); }}><UserPlus size={14} /> Add user</Button> : undefined}>
      <PageHeader title="Users" lead={admin ? "Everyone who can sign in to this workspace, what role they have and which projects they can see. Company membership alone gives no project access." : "The people you work with and their roles."} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input aria-label="Search users" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="w-56 pl-8" />
        </div>
        <Chip on={role === "all"} onClick={() => setRole("all")}>Everyone {all.length}</Chip>
        {SYSTEM_ROLES.filter((r) => all.some((u) => u.role === r)).map((r) => (
          <Chip key={r} on={role === r} onClick={() => setRole(r)}>
            {r} {all.filter((u) => u.role === r).length}
          </Chip>
        ))}
      </div>

      {people.length === 0 ? (
        <EmptyState title="No one matches" body="Try another search or role." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[820px] text-[13px]">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2.5 font-normal">Person</th>
                <th className="px-3 py-2.5 font-normal">Role</th>
                <th className="px-3 py-2.5 font-normal">Access</th>
                <th className="px-3 py-2.5 font-normal">Workload</th>
                <th className="px-3 py-2.5 font-normal">Status</th>
                {admin && <th className="px-3 py-2.5" />}
              </tr>
            </thead>
            <tbody>
              {people.map((u) => {
                const w = u.role === "Client" ? null : workload(state, u.id);
                return (
                  <tr key={u.id} className={cx("border-b border-line last:border-0", !u.active && "opacity-60")}>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2.5">
                        <Avatar name={u.name} tone={u.tone} size={30} />
                        <span className="min-w-0">
                          <span className="block font-medium">
                            {u.name}
                            {u.id === me.id && <span className="ml-1 text-xs font-normal text-muted">(you)</span>}
                          </span>
                          <span className="block truncate text-xs text-muted">{u.email}</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {customRoleOf(fullState, u) ? (
                        <Tag tone="pink" title={`${customRoleOf(fullState, u)!.description} Starts from ${u.role}.`}>{roleLabel(fullState, u)}</Tag>
                      ) : (
                        <Tag tone={ROLE_TONE[u.role]} title={ROLE_HELP[u.role]}>{u.role}</Tag>
                      )}
                    </td>
                    <td className="max-w-[300px] px-3 py-2.5 text-muted">{access(u)}</td>
                    <td className="px-3 py-2.5 text-muted">{w ? `${w.items.length} item${w.items.length === 1 ? "" : "s"} · ${w.tasks.length} task${w.tasks.length === 1 ? "" : "s"}${w.overdue ? ` · ${w.overdue} overdue` : ""}` : "—"}</td>
                    <td className="px-3 py-2.5">{u.active ? <Tag tone="green">Active</Tag> : <Tag>Deactivated</Tag>}</td>
                    {admin && (
                      <td className="px-3 py-2.5 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setEdit(u)} aria-label={`Edit ${u.name}`}>
                          <Pencil size={13} /> Edit
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className="rounded-lg bg-callout px-4 py-3.5 text-[13px] leading-relaxed text-muted">
        <strong className="font-medium text-text">Roles and gate roles are different.</strong> A role (above) decides what someone can do on the projects they&apos;re assigned to. A gate role (Product Owner, Tech Lead…) decides which approval gate they sign on one project, and is set in that project&apos;s Users & roles view.
      </section>

      {edit && <UserDrawer user={edit === "new" ? null : edit} preset={preset} onClose={() => setEdit(null)} />}
    </Page>
  );
}

/* ── Add or edit a user ── */

function UserDrawer({ user, preset, onClose }: { user: User | null; preset: { role: SystemRole; clientId: string | null } | null; onClose: () => void }) {
  const { fullState, actions } = useStore();
  const me = useMe();
  const initialAccess = useMemo(() => {
    const a: Record<string, ProjectRole> = {};
    if (user) fullState.projects.forEach((p) => { if (p.members[user.id]) a[p.id] = p.members[user.id]!; });
    return a;
  }, [user, fullState.projects]);
  const [f, setF] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
    password: "",
    title: user?.title ?? "",
    role: (user?.role ?? preset?.role ?? "Team Member") as SystemRole,
    customRoleId: (user?.customRoleId ?? null) as string | null,
    clientId: user?.clientId ?? preset?.clientId ?? fullState.clients[0]?.id ?? null,
    portfolio: user?.portfolioClientIds ?? [],
    access: initialAccess,
  });
  const [err, setErr] = useState("");
  const [pw, setPw] = useState("");
  const set = (p: Partial<typeof f>) => (setF((o) => ({ ...o, ...p })), setErr(""));
  const isClient = f.role === "Client";
  const projects = isClient ? fullState.projects.filter((p) => p.clientId === f.clientId) : fullState.projects;
  // The person's role is the default on each project; it can be changed per project.
  const projectRoles: ProjectRole[] = isClient ? ["Client"] : ["Project Manager", "Team Member", "Observer"];
  const [step, setStep] = useState<1 | 2>(user ? 2 : 1);
  const defaultRole: ProjectRole = isClient ? "Client" : f.role === "Company Admin" ? "Project Manager" : (f.role as ProjectRole);

  const customRoles = (fullState.customRoles ?? []).filter((r) => r.active || r.id === f.customRoleId);
  const custom = customRoles.find((r) => r.id === f.customRoleId);
  const roleName = custom?.name ?? f.role;
  const meAdmin = isWorkspaceAdmin(me.role);
  const changeRole = (v: string) => {
    // A custom role is stored as its base role plus the custom role id.
    const cr = customRoles.find((r) => `custom:${r.id}` === v);
    const r: SystemRole = cr ? cr.base : (v as SystemRole);
    // Switching between client and staff clears project access; otherwise per-project roles are kept.
    set({ role: r, customRoleId: cr?.id ?? null, access: r === "Client" || f.role === "Client" ? {} : f.access });
  };
  const next = () => {
    if (!f.name.trim()) return setErr("Enter the person's name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return setErr("Enter a valid email address.");
    if (fullState.users.some((u) => u.email.toLowerCase() === f.email.trim().toLowerCase())) return setErr("Someone already uses this email.");
    if (f.password.length < 8) return setErr("The password needs at least 8 characters.");
    setErr("");
    setStep(2);
  };
  const toggleProject = (pid: string, on: boolean) => {
    const a = { ...f.access };
    if (on) a[pid] = defaultRole;
    else delete a[pid];
    set({ access: a });
  };

  const save = () => {
    if (!f.name.trim()) return setErr("Enter the person's name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return setErr("Enter a valid email address.");
    if (!user && f.password.length < 8) return setErr("The password needs at least 8 characters.");
    if (isClient && !f.clientId) return setErr("Choose the client account.");
    const hasAccess = Object.keys(f.access).length > 0 || (f.role === "Project Manager" && f.portfolio.length > 0);
    if (f.role !== "Company Admin" && !hasAccess) return setErr(isClient ? "Choose at least one project this client user can see." : "Give access to at least one project" + (f.role === "Project Manager" ? " or client portfolio." : "."));
    // A gate role needs someone who can work on the project.
    if (user) {
      const stuck = fullState.projects.find((p) => Object.values(p.roles).includes(user.id) && f.role !== "Company Admin" && (!f.access[p.id] || f.access[p.id] === "Observer") && !(f.role === "Project Manager" && f.portfolio.includes(p.clientId)));
      if (stuck) return setErr(`${user.name} holds a gate role on ${stuck.name}. Reassign it in that project's Users & roles view first, or keep them on it as Team Member or Project Manager.`);
    }
    const payload = { name: f.name, email: f.email, role: f.role, customRoleId: f.customRoleId, title: f.title, access: f.role === "Company Admin" ? {} : f.access, portfolioClientIds: f.portfolio, clientId: isClient ? f.clientId : null };
    const e = user ? actions.saveUser(user.id, payload) : actions.createUser({ ...payload, password: f.password });
    if (e) return setErr(e);
    onClose();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width={600}
      title={<h2 className="text-base font-semibold">{user ? `Edit ${user.name}` : "Add user"}</h2>}
      footer={
        <>
          {user && user.id !== me.id && (
            <ConfirmButton
              variant="ghost"
              danger={user.active}
              title={user.active ? `Deactivate ${user.name}?` : `Reactivate ${user.name}?`}
              body={user.active ? "They can't sign in any more. Their work, comments and approvals stay, with their name." : "They can sign in again with the same role and access."}
              confirm={user.active ? "Deactivate" : "Reactivate"}
              onConfirm={() => { const e = actions.setUserActive(user.id, !user.active); if (e) setErr(e); else onClose(); }}
            >
              {user.active ? "Deactivate" : "Reactivate"}
            </ConfirmButton>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!user && step === 2 && (
            <Button variant="ghost" onClick={() => setStep(1)}>
              Back
            </Button>
          )}
          {!user && step === 1 ? (
            <Button variant="primary" onClick={next}>
              Next: access
            </Button>
          ) : (
            <Button variant="primary" onClick={save}>
              {user ? "Save" : "Add user"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5 px-5 py-5">
        {!user && (
          <ol className="flex items-center gap-2 text-[13px]" aria-label="Steps">
            {["Details", "Access"].map((l, i) => (
              <li key={l} className="flex items-center gap-2">
                {i > 0 && <span className="h-px w-6 bg-line" />}
                <span className={cx("flex size-5 items-center justify-center rounded-full text-[11px] font-semibold", step === i + 1 ? "bg-text text-bg" : step > i + 1 ? "bg-fill-green text-white" : "bg-hover text-muted")}>{i + 1}</span>
                <span className={step === i + 1 ? "font-medium" : "text-muted"}>{l}</span>
              </li>
            ))}
          </ol>
        )}
        {(user || step === 1) && (<>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name">{(id) => <Input id={id} autoFocus={!user} value={f.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Email">{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@company.com" />}</Field>
          {!user && <Field label="Password" hint="At least 8 characters. Share it with them securely.">{(id) => <Input id={id} type="text" autoComplete="new-password" value={f.password} onChange={(e) => set({ password: e.target.value })} />}</Field>}
          <Field label="Job title" optional>{(id) => <Input id={id} value={f.title} onChange={(e) => set({ title: e.target.value })} />}</Field>
        </div>

        <Field label="Role" hint={custom ? `${custom.description} Projects use ${custom.base} rules unless you set another role on a project.` : ROLE_HELP[f.role]}>
          {(id) => (
            <Select id={id} value={custom ? `custom:${custom.id}` : f.role} disabled={user?.id === me.id} onChange={(e) => changeRole(e.target.value)}>
              <optgroup label="Built-in roles">
                {SYSTEM_ROLES.filter((r) => meAdmin || r !== "Company Admin" || f.role === "Company Admin").map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </optgroup>
              {customRoles.length > 0 && (
                <optgroup label="Custom roles">
                  {customRoles.map((r) => <option key={r.id} value={`custom:${r.id}`}>{r.name}</option>)}
                </optgroup>
              )}
            </Select>
          )}
        </Field>
        </>)}

        {(user || step === 2) && (
        <div className="flex flex-col gap-2">
          {!user && <p className="text-[13px] text-muted">{f.name.trim() || "This person"} · {roleName}. Tick the projects they can open. Each one starts with their role; change it on any project.</p>}
          <span className="text-[13px] font-medium">Access</span>
          {f.role === "Company Admin" ? (
            <p className="rounded-md bg-callout px-3 py-2.5 text-[13px]">The whole workspace: every project, client, user and setting. Company Admins still can&apos;t approve their own work at a gate.</p>
          ) : (
            <>
              {isClient && (
                <Field label="Client account">
                  {(id) => (
                    <Select id={id} value={f.clientId ?? ""} onChange={(e) => set({ clientId: e.target.value, access: {} })}>
                      {fullState.clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
              {f.role === "Project Manager" && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted">Client portfolios · manages every project of these clients, including new ones</span>
                  <div className="flex flex-wrap gap-1.5">
                    {fullState.clients.map((c) => {
                      const on = f.portfolio.includes(c.id);
                      return (
                        <button key={c.id} type="button" aria-pressed={on} onClick={() => set({ portfolio: on ? f.portfolio.filter((x) => x !== c.id) : [...f.portfolio, c.id] })} className={cx("h-7 rounded-full border px-2.5 text-[13px]", on ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <span className="text-xs text-muted">{isClient ? "Projects this person can see in the client portal" : "Projects, and their role on each"}</span>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {projects.length === 0 && <li className="px-3 py-3 text-[13px] text-muted">This client has no projects yet.</li>}
                {projects.map((p) => {
                  const viaPortfolio = f.role === "Project Manager" && f.portfolio.includes(p.clientId);
                  const on = !!f.access[p.id] || viaPortfolio;
                  return (
                    <li key={p.id} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
                      <input type="checkbox" aria-label={`Access to ${p.name}`} checked={on} disabled={viaPortfolio} onChange={(e) => toggleProject(p.id, e.target.checked)} />
                      <ProjectIcon letter={p.letter} tone={p.tone} size={18} />
                      <span className="min-w-0 flex-1 truncate">
                        {p.name} <span className="text-muted">· {fullState.clients.find((c) => c.id === p.clientId)?.name}</span>
                      </span>
                      {viaPortfolio ? (
                        <span className="text-xs text-muted">Project Manager (portfolio)</span>
                      ) : on && projectRoles.length > 1 ? (
                        <Select aria-label={`Role on ${p.name}`} value={f.access[p.id]} onChange={(e) => set({ access: { ...f.access, [p.id]: e.target.value as ProjectRole } })} className="h-7 w-40 text-[13px]">
                          {projectRoles.map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </Select>
                      ) : on ? (
                        <span className="text-xs text-muted">{f.access[p.id]}</span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        )}

        {user && (
          <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <span className="flex items-center gap-1.5 text-[13px] font-medium">
              <KeyRound size={14} /> Set a new password
            </span>
            <div className="flex gap-2">
              <Input aria-label="New password" type="text" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters" className="flex-1" />
              <Button disabled={pw.length < 8} onClick={() => { actions.setUserPassword(user.id, pw); setPw(""); }}>
                Set password
              </Button>
            </div>
            <p className="text-xs text-muted">Added {user.createdAt ? relative(user.createdAt) : "at setup"}.</p>
          </div>
        )}
        <FieldError>{err}</FieldError>
      </div>
    </Drawer>
  );
}
