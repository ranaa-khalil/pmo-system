"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Lock, Mail, MoreHorizontal, Plus, RotateCcw, Trash2, Unlock, UserCog, UserX, Download, TriangleAlert, Upload } from "lucide-react";
import { featuresOf, fmtLimit, limitsOf, planOf, useAdmin, usePct, fmtMoney, addDays } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import { FEATURE_KEYS, FEATURE_LABEL, LIMIT_KEYS, LIMIT_LABEL, MEMBER_ROLES, type ApiScope, type LimitKey, type MemberRole, type Tenant, type TenantUser } from "@/lib/admin-types";
import { daysBetween, formatDate, relative, todayISO } from "@/lib/dates";
import { Button, ConfirmModal, EmptyState, Field, FieldError, InlineSelect, Input, Menu, MenuItem, Modal, Segmented, Select, Switch, Tag, Textarea, cx } from "../ui";
import { KeyVal, Panel, PermButton, ReasonModal, UsageBar, useUsage } from "./parts";
import { AuditList } from "./audit-list";

/* ── Overview ─────────────────────────────────── */

export function OverviewTab({ t, go }: { t: Tenant; go: (tab: "members" | "plan" | "features" | "keys" | "audit") => void }) {
  const { state } = useAdmin();
  const usage = useUsage(t);
  const lim = limitsOf(state, t);
  const feats = featuresOf(state, t);
  const members = state.users.filter((u) => u.tenantId === t.id);
  const today = todayISO();
  const audit = state.audit.filter((a) => a.tenantId === t.id).slice(0, 4);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr]">
      <Panel title="Usage against the plan" right={<button type="button" onClick={() => go("plan")} className="text-xs text-link hover:underline">Change limits</button>}>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          {LIMIT_KEYS.map((k) => <UsageBar key={k} label={LIMIT_LABEL[k] + (k in t.limitOverrides ? " · custom" : "")} used={usage[k]} limit={lim[k]} k={k} />)}
        </div>
      </Panel>
      <div className="flex flex-col gap-4">
        <Panel title="Details">
          <div className="-my-2 divide-y divide-line">
            <KeyVal k="Members">{members.filter((m) => m.status === "Active").length} active{members.some((m) => m.status === "Locked") ? ` · ${members.filter((m) => m.status === "Locked").length} locked` : ""} <button type="button" onClick={() => go("members")} className="ml-1 text-link hover:underline">Manage</button></KeyVal>
            <KeyVal k="Last active"><span className={daysBetween(t.lastActiveAt, today) >= 30 ? "text-tone-orange" : undefined}>{relative(t.lastActiveAt)}</span></KeyVal>
            <KeyVal k="Plan">{planOf(state, t).name} · {t.cycle.toLowerCase()} · {fmtMoney(t.cycle === "Yearly" ? planOf(state, t).yearly : planOf(state, t).monthly, state.settings.currency)}{planOf(state, t).monthly ? (t.cycle === "Yearly" ? " / year" : " / month") : ""}</KeyVal>
            <KeyVal k={t.status === "Trial" ? "Trial ends" : "Renewal"}>{t.status === "Trial" ? `${formatDate(t.trialEndsAt)} (${relative(t.trialEndsAt!)})` : t.renewalDate ? `${formatDate(t.renewalDate)} (${relative(t.renewalDate)})` : "—"}</KeyVal>
            <KeyVal k="Billing reference">{t.billingRef || <span className="text-faint">None</span>}</KeyVal>
            <KeyVal k="Features">
              <span className="flex flex-wrap gap-1">{FEATURE_KEYS.filter((f) => feats[f]).map((f) => <Tag key={f} tone="green"><Check size={11} />{FEATURE_LABEL[f].label}</Tag>)}</span>
            </KeyVal>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ── Members ──────────────────────────────────── */

export function MembersTab({ t }: { t: Tenant }) {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const members = state.users.filter((u) => u.tenantId === t.id);
  const lim = limitsOf(state, t).users;
  const usage = useUsage(t);
  const seats = Math.max(usage.users, members.filter((m) => m.status !== "Deactivated").length);
  const [invite, setInvite] = useState(false);
  const [pw, setPw] = useState<TenantUser | null>(null);
  const [lock, setLock] = useState<TenantUser | null>(null);
  const [deact, setDeact] = useState<TenantUser | null>(null);
  const full = lim !== null && seats >= lim;
  const tone = { Active: "green", Invited: "blue", Locked: "orange", Deactivated: "gray" } as const;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[200px] flex-1">
          <UsageBar label="Seats" used={seats} limit={lim} k="users" />
        </div>
        <PermButton perm="tenants" variant="primary" onClick={() => setInvite(true)} disabled={full} title={full ? "The plan's member limit is reached. Raise the limit or change plan first." : undefined}>
          <Plus size={14} /> Add member
        </PermButton>
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="border-b border-line bg-side text-left text-xs text-muted">
              <th className="px-4 py-2 font-medium">Member</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Last active</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{m.name}</div>
                  <div className="text-xs text-muted">{m.email}</div>
                </td>
                <td className="px-3 py-2.5">
                  {!can("tenants") ? (
                    <span>{m.role}</span>
                  ) : (
                    <InlineSelect aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => { const r = e.target.value as MemberRole; if (m.role === "Company Admin" && r !== "Company Admin" && members.filter((x) => x.role === "Company Admin" && x.status === "Active").length <= 1) return toast("Each tenant needs at least one active Company Admin", { tone: "error" }); actions.setMemberRole(m.id, r); toast(`${m.name} is now ${r}`); }}>
                      {MEMBER_ROLES.map((r) => <option key={r}>{r}</option>)}
                    </InlineSelect>
                  )}
                </td>
                <td className="px-3 py-2.5"><Tag tone={tone[m.status]}>{m.status}</Tag></td>
                <td className="px-3 py-2.5 text-muted">{m.lastActiveAt ? relative(m.lastActiveAt.slice(0, 10)) : "Never"}</td>
                <td className="pr-2">
                  {(can("users") || can("tenants")) && (
                    <Menu align="right" trigger={({ toggle, open }) => <button type="button" onClick={toggle} aria-expanded={open} aria-label={`Actions for ${m.name}`} className="flex size-7 items-center justify-center rounded text-muted hover:bg-hover hover:text-text"><MoreHorizontal size={16} /></button>}>
                      {(close) => (
                        <>
                          {can("users") && <MenuItem icon={<KeyRound size={15} />} onClick={() => { close(); setPw(m); }}>Set new password</MenuItem>}
                          {can("users") && m.status === "Active" && <MenuItem icon={<Lock size={15} />} onClick={() => { close(); setLock(m); }}>Lock account</MenuItem>}
                          {can("users") && m.status === "Locked" && <MenuItem icon={<Unlock size={15} />} onClick={() => { close(); actions.setMemberStatus(m.id, "Active"); toast(`${m.name} unlocked`); }}>Unlock account</MenuItem>}
                          {can("tenants") && m.status !== "Deactivated" && !(m.role === "Company Admin" && members.filter((x) => x.role === "Company Admin" && x.status === "Active").length <= 1) && <MenuItem danger icon={<UserX size={15} />} onClick={() => { close(); setDeact(m); }}>Deactivate</MenuItem>}
                          {can("tenants") && m.status === "Deactivated" && <MenuItem icon={<RotateCcw size={15} />} onClick={() => { close(); actions.setMemberStatus(m.id, "Active"); toast(`${m.name} reactivated`); }}>Reactivate</MenuItem>}
                        </>
                      )}
                    </Menu>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Each tenant keeps at least one active Company Admin. Which projects people can see is set by the tenant&apos;s Company Admin in their Users page.{seats > members.length && ` Demo: ${members.length} of ${seats} members are listed.`}</p>

      <InviteModal open={invite} onClose={() => setInvite(false)} t={t} />
      <PasswordModal user={pw} onClose={() => setPw(null)} />
      <ReasonModal open={!!lock} title={`Lock ${lock?.name}?`} body="They are signed out everywhere and can't sign in until unlocked. Use this for a compromised or shared account." confirm="Lock account" danger onClose={() => setLock(null)} onConfirm={(r) => { actions.setMemberStatus(lock!.id, "Locked", r); toast(`${lock!.name} locked`); setLock(null); }} />
      <ReasonModal open={!!deact} title={`Deactivate ${deact?.name}?`} body="They lose access and free up a seat. Their work and history stay in the workspace." confirm="Deactivate" danger optional onClose={() => setDeact(null)} onConfirm={(r) => { actions.setMemberStatus(deact!.id, "Deactivated", r); toast(`${deact!.name} deactivated`); setDeact(null); }} />
    </div>
  );
}

function InviteModal({ open, onClose, t }: { open: boolean; onClose: () => void; t: Tenant }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const [f, setF] = useState({ name: "", email: "", password: "", role: "Team Member" as MemberRole });
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setF({ name: "", email: "", password: "", role: "Team Member" });
      setTried(false);
    }
  }, [open]);
  const emailErr = !/^\S+@\S+\.\S+$/.test(f.email.trim()) ? "Enter a valid email" : state.users.some((u) => u.email.toLowerCase() === f.email.trim().toLowerCase()) ? "This email is already used" : null;
  const pwErr = f.password.length < 8 ? "At least 8 characters" : null;
  const send = () => {
    setTried(true);
    if (!f.name.trim() || emailErr || pwErr) return;
    actions.addMember(t.id, f.name.trim(), f.email.trim(), f.role, f.password);
    toast(`${f.name.trim()} can sign in now`, { tone: "success" });
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={`Add a member to ${t.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={send}>Add member</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Name">{(id) => <><Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><FieldError>{tried && !f.name.trim() && "Enter a name"}</FieldError></>}</Field>
        <Field label="Email">{(id) => <><Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /><FieldError>{tried && emailErr}</FieldError></>}</Field>
        <Field label="Password" hint="Share it with them securely.">{(id) => <><Input id={id} type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><FieldError>{tried && pwErr}</FieldError></>}</Field>
        <Field label="Role">
          {(id) => (
            <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as MemberRole })}>
              {MEMBER_ROLES.map((r) => <option key={r}>{r}</option>)}
            </Select>
          )}
        </Field>
        <p className="text-xs text-muted">Their project access is set by the tenant&apos;s Company Admin. A Company Admin sees the whole workspace straight away.</p>
      </div>
    </Modal>
  );
}

/** Platform support sets a new password for a tenant user. */
export function PasswordModal({ user, onClose }: { user: TenantUser | null; onClose: () => void }) {
  const { actions } = useAdmin();
  const { toast } = useStore();
  const [pw, setPw] = useState("");
  useEffect(() => setPw(""), [user]);
  return (
    <Modal open={!!user} onClose={onClose} title={`New password for ${user?.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={pw.length < 8} onClick={() => { actions.setMemberPassword(user!.id, pw); toast(`New password set for ${user!.name}`, { tone: "success" }); onClose(); }}>Set password</Button></>}>
      <Field label="New password" hint="At least 8 characters. Share it with them securely.">{(id) => <Input id={id} autoFocus type="text" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
    </Modal>
  );
}

/* ── Plan & limits ────────────────────────────── */

export function PlanTab({ t }: { t: Tenant }) {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const usage = useUsage(t);
  const cur = planOf(state, t);
  const [to, setTo] = useState(cur.id);
  const [confirm, setConfirm] = useState(false);
  const next = state.plans.find((p) => p.id === to)!;
  const over = LIMIT_KEYS.filter((k) => next.limits[k] !== null && usage[k] > next.limits[k]! && !(k in t.limitOverrides));
  const money = state.settings.currency;
  const [bill, setBill] = useState({ cycle: t.cycle, renewalDate: t.renewalDate ?? "", billingRef: t.billingRef, billingNotes: t.billingNotes });
  useEffect(() => setBill({ cycle: t.cycle, renewalDate: t.renewalDate ?? "", billingRef: t.billingRef, billingNotes: t.billingNotes }), [t.cycle, t.renewalDate, t.billingRef, t.billingNotes]);
  const dirty = bill.cycle !== t.cycle || bill.renewalDate !== (t.renewalDate ?? "") || bill.billingRef !== t.billingRef || bill.billingNotes !== t.billingNotes;
  const canBill = can("billing");

  return (
    <div className="flex flex-col gap-6">
      <Panel title="Plan">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Plan">
              {(id) => (
                <Select id={id} value={to} onChange={(e) => setTo(e.target.value)} disabled={!canBill} className="w-64">
                  {state.plans.filter((p) => !p.archived || p.id === cur.id).map((p) => <option key={p.id} value={p.id}>{p.name} · {fmtMoney(p.monthly, money)}{p.monthly ? " / month" : ""}{p.id === cur.id ? " (current)" : ""}</option>)}
                </Select>
              )}
            </Field>
            <PermButton perm="billing" variant="primary" disabled={to === cur.id} onClick={() => setConfirm(true)}>Change plan</PermButton>
          </div>
          {to !== cur.id && (
            <div className="anim-enter overflow-x-auto rounded-md border border-line">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-line bg-side text-left text-xs text-muted"><th className="px-3 py-1.5 font-medium">Limit</th><th className="px-3 py-1.5 font-medium">{cur.name}</th><th className="px-3 py-1.5 font-medium">{next.name}</th><th className="px-3 py-1.5 font-medium">Using now</th></tr></thead>
                <tbody>
                  {LIMIT_KEYS.map((k) => {
                    const bad = over.includes(k);
                    const changed = cur.limits[k] !== next.limits[k];
                    return (
                      <tr key={k} className="border-b border-line last:border-0">
                        <td className="px-3 py-1.5 text-muted">{LIMIT_LABEL[k]}</td>
                        <td className="px-3 py-1.5 tabular-nums">{fmtLimit(cur.limits[k], k)}</td>
                        <td className={cx("px-3 py-1.5 tabular-nums", changed && "font-medium", bad && "text-tone-red")}>{fmtLimit(next.limits[k], k)}</td>
                        <td className={cx("px-3 py-1.5 tabular-nums", bad && "text-tone-red")}>{usage[k].toLocaleString("en-US")}{bad && " · over"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Custom limits" right={<span className="text-xs text-muted">Override the plan for this tenant only</span>}>
        <div className="-my-1 divide-y divide-line">
          {LIMIT_KEYS.map((k) => <LimitRow key={k} t={t} k={k} used={usage[k]} />)}
        </div>
      </Panel>

      <Panel title="Billing details" right={<span className="text-xs text-muted">Payments are handled outside Obelion</span>}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Billing cycle">{() => <Segmented label="Billing cycle" value={bill.cycle} onChange={(v) => canBill && setBill({ ...bill, cycle: v })} options={[{ id: "Monthly", label: "Monthly" }, { id: "Yearly", label: "Yearly" }]} />}</Field>
          <Field label="Renewal date" hint="For reminders only; nothing is charged">{(id) => <Input id={id} type="date" value={bill.renewalDate} disabled={!canBill} onChange={(e) => setBill({ ...bill, renewalDate: e.target.value })} />}</Field>
          <Field label="Billing reference" optional hint="Contract, PO or invoice number">{(id) => <Input id={id} value={bill.billingRef} disabled={!canBill} onChange={(e) => setBill({ ...bill, billingRef: e.target.value })} />}</Field>
          <Field label="Notes" optional>{(id) => <Textarea id={id} value={bill.billingNotes} disabled={!canBill} onChange={(e) => setBill({ ...bill, billingNotes: e.target.value })} className="min-h-[60px]" />}</Field>
        </div>
        {dirty && (
          <div className="anim-enter mt-4 flex justify-end gap-2">
            <Button onClick={() => setBill({ cycle: t.cycle, renewalDate: t.renewalDate ?? "", billingRef: t.billingRef, billingNotes: t.billingNotes })}>Discard</Button>
            <PermButton perm="billing" variant="primary" onClick={() => { actions.updateTenant(t.id, { cycle: bill.cycle, renewalDate: bill.renewalDate || null, billingRef: bill.billingRef, billingNotes: bill.billingNotes }, { action: "Updated billing details", detail: [bill.cycle !== t.cycle && `cycle ${t.cycle} → ${bill.cycle}`, bill.renewalDate !== (t.renewalDate ?? "") && `renewal ${formatDate(t.renewalDate)} → ${formatDate(bill.renewalDate)}`, bill.billingRef !== t.billingRef && "reference", bill.billingNotes !== t.billingNotes && "notes"].filter(Boolean).join(", ") }); toast("Billing details saved", { tone: "success" }); }}>Save billing details</PermButton>
          </div>
        )}
      </Panel>

      <ReasonModal
        open={confirm}
        title={`Move ${t.name} to ${next.name}?`}
        body={<>The new limits and features apply now.{over.length > 0 && <span className="mt-2 flex items-start gap-1.5 text-tone-red"><TriangleAlert size={14} className="mt-0.5 shrink-0" /> They already use more than {next.name} allows for {over.map((k) => LIMIT_LABEL[k].toLowerCase()).join(", ")}. Nothing is deleted, but they can&apos;t add more until they&apos;re under the limit.</span>}</>}
        confirm="Change plan"
        onClose={() => setConfirm(false)}
        onConfirm={(r) => { actions.changePlan(t.id, to, r); toast(`${t.name} moved to ${next.name}`, { tone: "success" }); setConfirm(false); }}
      />
    </div>
  );
}

function LimitRow({ t, k, used }: { t: Tenant; k: LimitKey; used: number }) {
  const { state, actions, can } = useAdmin();
  const planLimit = planOf(state, t).limits[k];
  const has = k in t.limitOverrides;
  const val = t.limitOverrides[k];
  const mode = !has ? "plan" : val === null ? "unlimited" : "custom";
  const [num, setNum] = useState(String(val ?? planLimit ?? 0));
  useEffect(() => setNum(String(val ?? planLimit ?? 0)), [val, planLimit]);
  const pct = usePct(used, has ? (val ?? null) : planLimit);
  return (
    <div className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]">
      <span className="w-40 shrink-0">{LIMIT_LABEL[k]}</span>
      <span className="w-28 shrink-0 text-muted">Plan: {fmtLimit(planLimit, k)}</span>
      <Select aria-label={`${LIMIT_LABEL[k]} limit`} value={mode} disabled={!can("billing")} className="w-36" onChange={(e) => {
        const m = e.target.value;
        actions.setLimitOverride(t.id, k, m === "plan" ? undefined : m === "unlimited" ? null : Number(num) || planLimit || 0);
      }}>
        <option value="plan">Use plan limit</option>
        <option value="custom">Custom</option>
        <option value="unlimited">Unlimited</option>
      </Select>
      {mode === "custom" && (
        <Input type="number" min={0} aria-label={`Custom ${LIMIT_LABEL[k]}`} value={num} disabled={!can("billing")} onChange={(e) => setNum(e.target.value)} onBlur={() => Number(num) !== val && actions.setLimitOverride(t.id, k, Math.max(0, Number(num) || 0))} className="w-28" />
      )}
      <span className={cx("ml-auto text-xs tabular-nums", pct !== null && pct >= 1 ? "text-tone-red" : pct !== null && pct >= 0.8 ? "text-tone-orange" : "text-muted")}>Using {k === "storageGb" ? `${used} GB` : used.toLocaleString("en-US")}{pct !== null ? ` · ${Math.round(pct * 100)}%` : ""}</span>
    </div>
  );
}

/* ── Features ─────────────────────────────────── */

export function FeaturesTab({ t }: { t: Tenant }) {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const plan = planOf(state, t);
  const eff = featuresOf(state, t);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted">Features come from the {plan.name} plan. Switch one on or off to override it for {t.name} only.</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {FEATURE_KEYS.map((f) => {
          const over = t.featureOverrides[f] !== undefined;
          return (
            <li key={f} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{FEATURE_LABEL[f].label}</div>
                <div className="text-xs text-muted">{FEATURE_LABEL[f].hint}</div>
              </div>
              <span className="hidden text-xs text-muted sm:block">
                {over ? <>Override · plan says {plan.features[f] ? "on" : "off"} <button type="button" className="ml-1 text-link hover:underline disabled:text-faint" disabled={!can("tenants")} onClick={() => { actions.setFeatureOverride(t.id, f, undefined); toast(`${FEATURE_LABEL[f].label} follows the plan again`); }}>Reset</button></> : plan.features[f] ? `Included in ${plan.name}` : `Not in ${plan.name}`}
              </span>
              <Switch checked={eff[f]} disabled={!can("tenants")} label={FEATURE_LABEL[f].label} onChange={(v) => { actions.setFeatureOverride(t.id, f, v === plan.features[f] ? undefined : v); toast(`${FEATURE_LABEL[f].label} ${v ? "on" : "off"} for ${t.name}`); }} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ── Branding ─────────────────────────────────── */

export function BrandingTab({ t }: { t: Tenant }) {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const [b, setB] = useState(t.branding);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setB(t.branding), [t.branding]);
  const white = featuresOf(state, t).whiteLabel;
  const dirty = JSON.stringify(b) !== JSON.stringify(t.branding);
  const ok = can("tenants");
  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!["image/png", "image/jpeg", "image/svg+xml", "image/webp", "image/gif"].includes(f.type)) return setErr("Use PNG, JPEG, SVG, WebP or GIF");
    if (f.size > 2 * 1024 * 1024) return setErr("The logo must be 2 MB or smaller");
    setErr(null);
    const r = new FileReader();
    r.onload = () => setB((x) => ({ ...x, logo: String(r.result) }));
    r.readAsDataURL(f);
  };
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
      <div className="flex flex-col gap-4">
        <Field label="App name" hint="Shown in the title bar and on the sign-in page">{(id) => <Input id={id} value={b.appName} disabled={!ok} onChange={(e) => setB({ ...b, appName: e.target.value })} />}</Field>
        <Field label="Brand colour">
          {(id) => (
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Pick colour" value={b.color} disabled={!ok} onChange={(e) => setB({ ...b, color: e.target.value })} className="h-8 w-10 cursor-pointer rounded border border-line bg-bg p-0.5" />
              <Input id={id} value={b.color} disabled={!ok} onChange={(e) => setB({ ...b, color: e.target.value })} className="w-32 font-mono" />
            </div>
          )}
        </Field>
        <Field label="Logo" optional hint="PNG, JPEG, SVG, WebP or GIF, up to 2 MB">
          {() => (
            <div className="flex items-center gap-3">
              <label className={cx("press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line px-3 text-[13px] hover:bg-hover", !ok && "pointer-events-none opacity-50")}>
                <Upload size={14} /> Upload logo
                <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
              </label>
              {b.logo && <button type="button" className="text-[13px] text-muted hover:text-text" onClick={() => setB({ ...b, logo: null })}>Remove</button>}
              <FieldError>{err}</FieldError>
            </div>
          )}
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2.5">
          <div>
            <div className="text-[13px] font-medium">Hide “Powered by Obelion”</div>
            <div className="text-xs text-muted">{white ? "White label is on for this tenant" : "Needs the White label feature (Enterprise, or turn it on in Features)"}</div>
          </div>
          <Switch checked={b.hidePoweredBy && white} disabled={!ok || !white} label="Hide Powered by Obelion" onChange={(v) => setB({ ...b, hidePoweredBy: v })} />
        </div>
        {dirty && (
          <div className="anim-enter flex justify-end gap-2">
            <Button onClick={() => setB(t.branding)}>Discard</Button>
            <PermButton perm="tenants" variant="primary" onClick={() => { actions.updateTenant(t.id, { branding: b }, { action: "Updated branding", detail: t.name }); toast("Branding saved", { tone: "success" }); }}>Save branding</PermButton>
          </div>
        )}
      </div>
      <figure className="flex flex-col gap-2">
        <figcaption className="text-[13px] font-medium text-muted">Preview of their sign-in page</figcaption>
        <div className="overflow-hidden rounded-xl border border-line bg-side p-6" aria-hidden="true">
          <div className="rounded-lg border border-line bg-bg p-5 shadow-sm">
            <div className="flex items-center gap-2">
              {b.logo ? <img src={b.logo} alt="" className="h-7 max-w-[120px] object-contain" /> : <span className="flex size-7 items-center justify-center rounded-md text-sm font-bold text-white" style={{ background: b.color }}>{(b.appName || t.name)[0]}</span>}
              <span className="font-semibold">{b.appName || t.name}</span>
            </div>
            <div className="mt-4 text-sm font-semibold">Welcome back</div>
            <div className="mt-3 h-7 rounded border border-line" />
            <div className="mt-2 h-7 rounded border border-line" />
            <div className="mt-3 flex h-7 items-center justify-center rounded text-xs font-medium text-white" style={{ background: b.color }}>Sign in</div>
          </div>
          {!(b.hidePoweredBy && white) && <p className="mt-3 text-center text-[11px] text-faint">Powered by Obelion</p>}
        </div>
      </figure>
    </div>
  );
}

/* ── Integrations ─────────────────────────────── */

export function IntegrationsTab({ t }: { t: Tenant }) {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const [f, setF] = useState(t.integrations);
  useEffect(() => setF(t.integrations), [t.integrations]);
  const dirty = JSON.stringify(f) !== JSON.stringify(t.integrations);
  const ok = can("tenants");
  const feats = featuresOf(state, t);
  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <Panel title="GitHub" right={feats.github ? <Tag tone={f.githubOrg ? "green" : "gray"}>{f.githubOrg ? "Connected" : "Not connected"}</Tag> : <Tag>Not in plan</Tag>}>
        <Field label="Organisation" optional hint="The tenant connects repositories per project in their own settings">{(id) => <Input id={id} value={f.githubOrg ?? ""} disabled={!ok || !feats.github} placeholder="e.g. acme-sa" onChange={(e) => setF({ ...f, githubOrg: e.target.value || null })} />}</Field>
      </Panel>
      <Panel title="AI" right={!state.settings.aiEnabled ? <Tag tone="orange">Off platform-wide</Tag> : feats.copilot ? <Tag tone="green">On</Tag> : <Tag>Not in plan</Tag>}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Provider">
            {(id) => (
              <Select id={id} value={f.aiProvider} disabled={!ok} onChange={(e) => setF({ ...f, aiProvider: e.target.value })}>
                {["Platform default", "Anthropic", "Azure OpenAI", "OpenAI"].map((p) => <option key={p}>{p}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Model" hint={`Platform default: ${state.settings.aiProvider} · ${state.settings.aiModel}`}>{(id) => <Input id={id} value={f.aiModel} disabled={!ok} onChange={(e) => setF({ ...f, aiModel: e.target.value })} />}</Field>
        </div>
      </Panel>
      <Panel title="Email">
        <Field label="Send emails from" hint={`Platform default: ${state.settings.emailFromName} <${state.settings.emailFrom}>`}>{(id) => <Input id={id} value={f.emailFrom} disabled={!ok} onChange={(e) => setF({ ...f, emailFrom: e.target.value })} />}</Field>
      </Panel>
      {dirty && (
        <div className="anim-enter flex justify-end gap-2">
          <Button onClick={() => setF(t.integrations)}>Discard</Button>
          <PermButton perm="tenants" variant="primary" onClick={() => { actions.updateTenant(t.id, { integrations: f }, { action: "Updated integrations", detail: t.name }); toast("Integrations saved", { tone: "success" }); }}>Save integrations</PermButton>
        </div>
      )}
    </div>
  );
}

/* ── API keys ─────────────────────────────────── */

export function ApiKeysTab({ t }: { t: Tenant }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const keys = state.apiKeys.filter((k) => k.tenantId === t.id);
  const api = featuresOf(state, t).api;
  const [creating, setCreating] = useState(false);
  const [revoke, setRevoke] = useState<string | null>(null);
  const today = todayISO();
  return (
    <div className="flex flex-col gap-4">
      {!api && <p className="flex items-center gap-2 rounded-md bg-tone-orange-bg px-3 py-2 text-[13px] text-tone-orange"><TriangleAlert size={14} /> API access isn&apos;t in this tenant&apos;s plan. Existing keys are rejected. Turn it on in Features to allow keys.</p>}
      <div className="flex items-center gap-3">
        <p className="flex-1 text-[13px] text-muted">Keys let {t.name}&apos;s systems call the Obelion API. The full key is shown once, when it&apos;s created.</p>
        <PermButton perm="tenants" variant="primary" disabled={!api} onClick={() => setCreating(true)}><Plus size={14} /> New key</PermButton>
      </div>
      {keys.length === 0 ? (
        <EmptyState title="No API keys" body="Create one when the tenant needs to connect another system." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr className="border-b border-line bg-side text-left text-xs text-muted"><th className="px-4 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Key</th><th className="px-3 py-2 font-medium">Scopes</th><th className="px-3 py-2 font-medium">Last used</th><th className="px-3 py-2 font-medium">Expires</th><th className="px-3 py-2 font-medium">Status</th><th className="w-20" /></tr></thead>
            <tbody>
              {keys.map((k) => {
                const expired = !!k.expiresAt && k.expiresAt < today;
                return (
                  <tr key={k.id} className={cx("border-b border-line last:border-0", k.revokedAt && "text-muted")}>
                    <td className="px-4 py-2.5 font-medium">{k.name}<div className="text-xs font-normal text-muted">Created {formatDate(k.createdAt)} by {state.admins.find((a) => a.id === k.createdBy)?.name ?? "an admin"}</div></td>
                    <td className="px-3 py-2.5 font-mono text-xs">{k.prefix}…</td>
                    <td className="px-3 py-2.5"><span className="flex gap-1">{k.scopes.map((s) => <Tag key={s} tone={s === "admin" ? "red" : s === "write" ? "orange" : "gray"}>{s}</Tag>)}</span></td>
                    <td className="px-3 py-2.5 text-muted">{k.lastUsedAt ? relative(k.lastUsedAt.slice(0, 10)) : "Never"}</td>
                    <td className="px-3 py-2.5 text-muted">{k.expiresAt ? formatDate(k.expiresAt) : "Never"}</td>
                    <td className="px-3 py-2.5">{k.revokedAt ? <Tag>Revoked {formatDate(k.revokedAt.slice(0, 10))}</Tag> : expired ? <Tag tone="orange">Expired</Tag> : <Tag tone="green">Active</Tag>}</td>
                    <td className="pr-3 text-right">{!k.revokedAt && <PermButton perm="tenants" size="sm" variant="danger" onClick={() => setRevoke(k.id)}>Revoke</PermButton>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <NewKeyModal open={creating} onClose={() => setCreating(false)} t={t} />
      <ConfirmModal open={!!revoke} danger title="Revoke this key?" body="Any system using it stops working immediately. This can't be undone; create a new key if it's needed again." confirm="Revoke key" onClose={() => setRevoke(null)} onConfirm={() => { actions.revokeKey(revoke!); toast("Key revoked"); setRevoke(null); }} />
    </div>
  );
}

function NewKeyModal({ open, onClose, t }: { open: boolean; onClose: () => void; t: Tenant }) {
  const { actions } = useAdmin();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>(["read"]);
  const [exp, setExp] = useState("90");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setName("");
      setScopes(["read"]);
      setExp("90");
      setSecret(null);
      setCopied(false);
      setTried(false);
    }
  }, [open]);
  const create = () => {
    setTried(true);
    if (!name.trim() || !scopes.length) return;
    setSecret(actions.createKey(t.id, name.trim(), scopes, exp === "never" ? null : Number(exp)));
  };
  if (secret)
    return (
      <Modal open={open} onClose={onClose} title="Copy your new key" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">This is the only time the full key is shown. Store it somewhere safe, like a password manager or the tenant&apos;s secret store.</p>
          <div className="flex items-center gap-2 rounded-md border border-line bg-side px-3 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs">{secret}</code>
            <Button size="sm" onClick={() => { navigator.clipboard?.writeText(secret).catch(() => {}); setCopied(true); }}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</Button>
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal open={open} onClose={onClose} title={`New API key for ${t.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={create}>Create key</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Name" hint="What it's for, e.g. Power BI export">{(id) => <><Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} /><FieldError>{tried && !name.trim() && "Name the key"}</FieldError></>}</Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-medium">Scopes</legend>
          {([["read", "Read projects, items, releases and reports"], ["write", "Create and update items, releases and decisions"], ["admin", "Manage members and settings (use sparingly)"]] as const).map(([s, hint]) => (
            <label key={s} className="flex cursor-pointer items-start gap-2.5 rounded px-1 py-1 hover:bg-hover">
              <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />
              <span><span className="block text-[13px] font-medium capitalize">{s}</span><span className="block text-xs text-muted">{hint}</span></span>
            </label>
          ))}
          <FieldError>{tried && !scopes.length && "Pick at least one scope"}</FieldError>
        </fieldset>
        <Field label="Expires">
          {(id) => (
            <Select id={id} value={exp} onChange={(e) => setExp(e.target.value)} className="w-48">
              <option value="30">In 30 days ({formatDate(addDays(30))})</option>
              <option value="90">In 90 days ({formatDate(addDays(90))})</option>
              <option value="365">In 1 year ({formatDate(addDays(365))})</option>
              <option value="never">Never</option>
            </Select>
          )}
        </Field>
      </div>
    </Modal>
  );
}

/* ── Audit, danger ────────────────────────────── */

export function AuditTab({ tenantId }: { tenantId: string }) {
  const { state } = useAdmin();
  return <AuditList entries={state.audit.filter((a) => a.tenantId === tenantId)} showTenant={false} />;
}

export function DangerTab({ t }: { t: Tenant }) {
  const { actions, can } = useAdmin();
  const { toast } = useStore();
  const router = useRouter();
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState("");
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line p-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">Export all data</div>
          <p className="text-[13px] text-muted">Projects, items, releases, decisions, RAID, reports and members as CSV and JSON. The download link is emailed to you.</p>
        </div>
        <PermButton perm="tenants" onClick={() => { actions.exportTenant(t.id); toast("Export started · we'll email you the link", { tone: "success" }); }}><Download size={14} /> Export</PermButton>
      </div>
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-tone-red/40 p-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-tone-red">Delete tenant</div>
          <p className="text-[13px] text-muted">{t.status === "Cancelled" ? "Permanently deletes the workspace and everything in it. Export first if anyone might need it." : "Cancel the tenant first (Status → Cancel tenant). Deleting is only possible after cancellation."}</p>
        </div>
        <Button variant="danger" disabled={t.status !== "Cancelled" || !can("tenants")} title={!can("tenants") ? "Only a super admin can delete tenants." : t.status !== "Cancelled" ? "Cancel the tenant first" : undefined} onClick={() => { setTyped(""); setDel(true); }}><Trash2 size={14} /> Delete</Button>
      </div>
      <Modal open={del} onClose={() => setDel(false)} title={`Delete ${t.name}?`} footer={<><Button onClick={() => setDel(false)}>Cancel</Button><Button variant="danger" disabled={typed !== t.name} onClick={() => { actions.deleteTenant(t.id); toast(`${t.name} deleted`); router.push("/admin/tenants"); }}>Delete forever</Button></>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">This deletes all projects, items, members and keys of {t.name}. It can&apos;t be undone.</p>
          <Field label={`Type “${t.name}” to confirm`}>{(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />}</Field>
        </div>
      </Modal>
    </div>
  );
}
