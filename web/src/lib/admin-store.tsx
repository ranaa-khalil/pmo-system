"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AdminRole, BuiltinAdminRole, CustomAdminRole, AdminState, ApiScope, AuditEntry, FeatureKey, Limits, LimitKey, MemberRole, MemberStatus, Plan, PlatformSettings, Tenant, TenantStatus, TenantUser } from "./admin-types";
import { FEATURE_KEYS, LIMIT_KEYS, LIMIT_LABEL } from "./admin-types";
import { ADMIN_SEED_VERSION, createAdminSeed } from "./admin-seed";
import { blankAdmin } from "./blank";
import { createSync, keepSignedIn, notePassword, session as liveSession, signOutEverywhere, takePasswords } from "./remote";
import { toISO, todayISO } from "./dates";
import { uid, useStore } from "./store";
import type { WorkspaceRole } from "./types";

const SESSION = "obelion-pmo:admin-session";

/* ── Pure helpers ─────────────────────────────── */

export function planOf(s: AdminState, t: Tenant): Plan {
  return s.plans.find((p) => p.id === t.planId) ?? s.plans[0]!;
}
/** Plan limits with per-tenant overrides applied. null = unlimited. */
export function limitsOf(s: AdminState, t: Tenant): Limits {
  const base = planOf(s, t).limits;
  const out = { ...base };
  LIMIT_KEYS.forEach((k) => {
    if (k in t.limitOverrides) out[k] = t.limitOverrides[k] ?? null;
  });
  return out;
}
export function featuresOf(s: AdminState, t: Tenant): Record<FeatureKey, boolean> {
  const base = planOf(s, t).features;
  const out = { ...base };
  FEATURE_KEYS.forEach((k) => {
    if (t.featureOverrides[k] !== undefined) out[k] = t.featureOverrides[k]!;
  });
  return out;
}
/** Share of a limit used (0–1+), or null when unlimited. */
export function usePct(used: number, limit: number | null): number | null {
  if (limit === null) return null;
  if (limit === 0) return used > 0 ? 1 : 0;
  return used / limit;
}
/** The tightest limit for a tenant: what to show in lists. */
export function tightest(s: AdminState, t: Tenant): { key: LimitKey; pct: number } | null {
  const lim = limitsOf(s, t);
  let best: { key: LimitKey; pct: number } | null = null;
  LIMIT_KEYS.forEach((k) => {
    const p = usePct(t.usage[k], lim[k]);
    if (p !== null && (!best || p > best.pct)) best = { key: k, pct: p };
  });
  return best;
}
export function monthlyValue(s: AdminState, t: Tenant): number {
  if (t.status !== "Active") return 0;
  const p = planOf(s, t);
  return t.cycle === "Yearly" ? p.yearly / 12 : p.monthly;
}
export function fmtLimit(v: number | null, key?: LimitKey): string {
  if (v === null) return "Unlimited";
  if (key === "storageGb") return `${v} GB`;
  return v.toLocaleString("en-US");
}
export function fmtMoney(v: number, currency: string): string {
  if (v === 0) return "Free";
  return `${v.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${currency}`;
}
export function addDays(n: number, from = todayISO()): string {
  const d = new Date(from + "T00:00:00");
  d.setDate(d.getDate() + n);
  return toISO(d);
}
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

/* ── Permissions ──────────────────────────────── */

export type AdminPerm = "tenants" | "billing" | "plans" | "support" | "users" | "admins" | "settings";
export const BUILTIN_ADMIN_ROLES: BuiltinAdminRole[] = ["Super admin", "Support", "Billing"];
export const PERMS: Record<BuiltinAdminRole, AdminPerm[]> = {
  "Super admin": ["tenants", "billing", "plans", "support", "users", "admins", "settings"],
  Support: ["support", "users"],
  Billing: ["billing", "plans"],
};
export const ROLE_SUMMARY: Record<BuiltinAdminRole, string> = {
  "Super admin": "Everything: tenants, plans, people, settings and support access.",
  Support: "Reads everything. Can open a workspace for support, reset passwords and unlock users.",
  Billing: "Reads everything. Can edit plans, change a tenant's plan, limits and billing details.",
};
export const isBuiltinAdminRole = (r: string): r is BuiltinAdminRole => (BUILTIN_ADMIN_ROLES as string[]).includes(r);
/** What an admin role can change: built-in, or a custom role by id. */
export function adminRolePerms(s: Pick<AdminState, "adminRoles">, role: AdminRole): AdminPerm[] {
  return isBuiltinAdminRole(role) ? PERMS[role] : s.adminRoles.find((r) => r.id === role)?.perms ?? [];
}
export function adminRoleName(s: Pick<AdminState, "adminRoles">, role: AdminRole): string {
  return isBuiltinAdminRole(role) ? role : s.adminRoles.find((r) => r.id === role)?.name ?? "Removed role";
}
export const NO_PERM: Record<AdminPerm, string> = {
  tenants: "Only a super admin can change tenants.",
  billing: "Only billing or a super admin can change plans and billing.",
  plans: "Only billing or a super admin can edit plans.",
  support: "Only support or a super admin can open a workspace.",
  users: "Only support or a super admin can manage users.",
  admins: "Only a super admin can manage platform admins.",
  settings: "Only a super admin can change platform settings.",
};

/* ── Store ────────────────────────────────────── */

function useAdminStoreImpl() {
  const [state, setState] = useState<AdminState>(blankAdmin);
  const [ready, setReady] = useState(false);
  const [adminId, setAdminId] = useState<string | null>(null);
  const ref = useRef(state);
  ref.current = state;
  const loadedRef = useRef(false);
  const syncRef = useRef<ReturnType<typeof createSync<AdminState & Record<string, unknown>>> | null>(null);

  // Platform admins load the console's saved data from the server.
  useEffect(() => {
    if (!liveSession.token() || liveSession.kind() !== "admin") {
      setReady(true);
      return;
    }
    const apply = (data: Partial<AdminState>) => {
      setState(() => {
        const next = { ...blankAdmin(), ...data, version: ADMIN_SEED_VERSION } as AdminState;
        syncRef.current?.adopt(next as AdminState & Record<string, unknown>);
        return next;
      });
    };
    const sync = createSync<AdminState & Record<string, unknown>>({
      path: "/v2/platform",
      skip: ["version"],
      extra: () => ({ passwords: takePasswords() }),
      onRemote: (data) => apply(data),
      onAuthLost: () => {
        signOutEverywhere();
        setAdminId(null);
      },
    });
    syncRef.current = sync;
    sync.load().then((r) => {
      if (r) {
        apply(r.data);
        setAdminId(liveSession.who());
        sync.startPolling();
        keepSignedIn();
      }
      loadedRef.current = true;
      setReady(true);
    });
    return () => sync.stop();
  }, []);
  useEffect(() => {
    if (!ready || !loadedRef.current) return;
    syncRef.current?.changed(state as AdminState & Record<string, unknown>);
  }, [state, ready]);

  const me = state.admins.find((a) => a.id === adminId) ?? null;
  const can = useCallback((p: AdminPerm) => !!me && adminRolePerms(state, me.role).includes(p), [me, state]);

  const adminIdRef = useRef(adminId);
  adminIdRef.current = adminId;
  const log = useCallback(
    (st: AdminState, e: Omit<AuditEntry, "id" | "at" | "actorId">): AdminState => ({
      ...st,
      audit: [{ id: uid("au"), at: new Date().toISOString(), actorId: adminIdRef.current ?? "system", ...e }, ...st.audit].slice(0, 500),
    }),
    [],
  );

  const mutate = useCallback((fn: (s: AdminState) => AdminState) => setState((s) => fn(s)), []);
  const tname = (id: string) => ref.current.tenants.find((t) => t.id === id)?.name ?? "";
  const patchTenant = (st: AdminState, id: string, p: Partial<Tenant>): AdminState => ({ ...st, tenants: st.tenants.map((t) => (t.id === id ? { ...t, ...p } : t)) });

  const actions = useMemo(
    () => ({
      /* Session */
      /** Sign-in happens on the server (lib/remote login). */
      signIn(email: string, password: string): "notfound" | string | null {
        void email;
        void password;
        return "notfound";
      },
      signOut() {
        try {
          localStorage.removeItem(SESSION);
        } catch {
          /* ignore */
        }
        signOutEverywhere();
        setAdminId(null);
        mutate((st) => ({ ...st, support: null }));
      },

      /* Tenants */
      createTenant(f: { name: string; slug: string; ownerName: string; ownerEmail: string; planId: string; trial: boolean; cycle: "Monthly" | "Yearly"; billingRef: string }): string {
        const id = uid("t");
        const st0 = ref.current;
        const trialDays = st0.settings.trialDays;
        mutate((st) => {
          const t: Tenant = {
            id,
            name: f.name,
            slug: f.slug,
            status: f.trial ? "Trial" : "Active",
            planId: f.planId,
            cycle: f.cycle,
            renewalDate: f.trial ? null : addDays(f.cycle === "Yearly" ? 365 : 30),
            trialEndsAt: f.trial ? addDays(trialDays) : null,
            billingRef: f.billingRef,
            billingNotes: "",
            createdAt: todayISO(),
            lastActiveAt: todayISO(),
            usage: { users: 1, projects: 0, clients: 0, releases: 0, backlogItems: 0, aiCalls: 0, storageGb: 0, portals: 0 },
            limitOverrides: {},
            featureOverrides: {},
            branding: { appName: f.name, color: "#00463c", hidePoweredBy: false, logo: null },
            integrations: { githubOrg: null, aiProvider: "Platform default", aiModel: "Platform default", emailFrom: "Platform default" },
          };
          const plan = st.plans.find((p) => p.id === f.planId)?.name ?? "";
          return log(
            { ...st, tenants: [t, ...st.tenants], users: [...st.users, { id: uid("tu"), tenantId: id, name: f.ownerName, email: f.ownerEmail, role: "Company Admin", status: "Active", lastActiveAt: null }] },
            { tenantId: id, action: "Created tenant", detail: `${f.name} on ${plan}${f.trial ? ` (trial, ${trialDays} days)` : ""}. Invite sent to ${f.ownerEmail}` },
          );
        });
        return id;
      },
      setTenantStatus(id: string, status: TenantStatus, reason: string) {
        mutate((st) => {
          const t = st.tenants.find((x) => x.id === id)!;
          const verb = status === "Suspended" ? "Suspended tenant" : status === "Cancelled" ? "Cancelled tenant" : "Reactivated tenant";
          return log(patchTenant(st, id, { status, statusReason: reason || undefined, trialEndsAt: status === "Active" ? null : t.trialEndsAt, renewalDate: status === "Active" && !t.renewalDate ? addDays(t.cycle === "Yearly" ? 365 : 30) : t.renewalDate }), { tenantId: id, action: verb, detail: t.name, before: t.status, after: status, reason });
        });
      },
      updateTenant(id: string, p: Partial<Tenant>, entry: { action: string; detail: string; before?: string; after?: string; reason?: string }) {
        mutate((st) => log(patchTenant(st, id, p), { tenantId: id, ...entry }));
      },
      changePlan(id: string, planId: string, reason: string) {
        mutate((st) => {
          const t = st.tenants.find((x) => x.id === id)!;
          const from = st.plans.find((p) => p.id === t.planId)?.name;
          const to = st.plans.find((p) => p.id === planId)?.name;
          return log(patchTenant(st, id, { planId }), { tenantId: id, action: "Changed plan", detail: t.name, before: from, after: to, reason });
        });
      },
      setLimitOverride(id: string, key: LimitKey, value: number | null | undefined) {
        mutate((st) => {
          const t = st.tenants.find((x) => x.id === id)!;
          const before = key in t.limitOverrides ? fmtLimit(t.limitOverrides[key] ?? null, key) : "Plan limit";
          const lo = { ...t.limitOverrides };
          if (value === undefined) delete lo[key];
          else lo[key] = value;
          return log(patchTenant(st, id, { limitOverrides: lo }), { tenantId: id, action: "Changed limit", detail: LIMIT_LABEL[key], before, after: value === undefined ? "Plan limit" : fmtLimit(value, key) });
        });
      },
      setFeatureOverride(id: string, key: FeatureKey, value: boolean | undefined) {
        mutate((st) => {
          const t = st.tenants.find((x) => x.id === id)!;
          const fo = { ...t.featureOverrides };
          if (value === undefined) delete fo[key];
          else fo[key] = value;
          return log(patchTenant(st, id, { featureOverrides: fo }), { tenantId: id, action: value === undefined ? "Reset feature" : value ? "Turned on feature" : "Turned off feature", detail: key });
        });
      },
      exportTenant(id: string) {
        mutate((st) => log(st, { tenantId: id, action: "Exported data", detail: `${tname(id)}: full export requested` }));
      },
      deleteTenant(id: string) {
        const name = tname(id);
        mutate((st) => log({ ...st, tenants: st.tenants.filter((t) => t.id !== id), users: st.users.filter((u) => u.tenantId !== id), apiKeys: st.apiKeys.filter((k) => k.tenantId !== id) }, { tenantId: null, action: "Deleted tenant", detail: `${name} and all its data` }));
      },

      /* Members */
      /** Create an active account straight away: name, email, password and role. No invitation email. */
      addMember(tenantId: string, name: string, email: string, role: MemberRole, _password?: string) {
        void _password;
        mutate((st) => log({ ...st, users: [...st.users, { id: uid("tu"), tenantId, name, email, role, status: "Active", lastActiveAt: null }], tenants: st.tenants.map((t) => (t.id === tenantId ? { ...t, usage: { ...t.usage, users: t.usage.users + 1 } } : t)) }, { tenantId, action: "Added member", detail: `${name} (${email}) as ${role}` }));
      },
      setMemberRole(id: string, role: MemberRole) {
        mutate((st) => {
          const u = st.users.find((x) => x.id === id)!;
          return log({ ...st, users: st.users.map((x) => (x.id === id ? { ...x, role } : x)) }, { tenantId: u.tenantId, action: "Changed member role", detail: u.name, before: u.role, after: role });
        });
      },
      setMemberStatus(id: string, status: MemberStatus, reason?: string) {
        mutate((st) => {
          const u = st.users.find((x) => x.id === id)!;
          const verb = status === "Locked" ? "Locked user" : status === "Deactivated" ? "Deactivated user" : u.status === "Locked" ? "Unlocked user" : "Reactivated user";
          return log({ ...st, users: st.users.map((x) => (x.id === id ? { ...x, status } : x)) }, { tenantId: u.tenantId, action: verb, detail: `${u.name} (${u.email})`, before: u.status, after: status, reason });
        });
      },
      setMemberPassword(id: string, _password?: string) {
        void _password;
        mutate((st) => {
          const u = st.users.find((x) => x.id === id)!;
          return log(st, { tenantId: u.tenantId, action: "Set a new password", detail: `${u.name} (${u.email})` });
        });
      },
      /** Audit entries for actions on users the workspace itself stores (the demo tenant). */
      logMember(tenantId: string, action: string, detail: string, before?: string, after?: string, reason?: string) {
        mutate((st) => log(st, { tenantId, action, detail, before, after, reason }));
      },

      /* API keys */
      createKey(tenantId: string, name: string, scopes: ApiScope[], expiresDays: number | null): string {
        const raw = "obk_live_" + Array.from({ length: 32 }, () => "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 57)]).join("");
        mutate((st) => log({ ...st, apiKeys: [{ id: uid("k"), tenantId, name, prefix: raw.slice(0, 13), scopes, createdBy: adminIdRef.current ?? "", createdAt: todayISO(), expiresAt: expiresDays ? addDays(expiresDays) : null, lastUsedAt: null, revokedAt: null }, ...st.apiKeys] }, { tenantId, action: "Created API key", detail: `${name} (${scopes.join(", ")})` }));
        return raw;
      },
      revokeKey(id: string) {
        mutate((st) => {
          const k = st.apiKeys.find((x) => x.id === id)!;
          return log({ ...st, apiKeys: st.apiKeys.map((x) => (x.id === id ? { ...x, revokedAt: new Date().toISOString() } : x)) }, { tenantId: k.tenantId, action: "Revoked API key", detail: `${k.name} (${k.prefix}…)` });
        });
      },

      /* Plans */
      savePlan(p: Plan, reason?: string) {
        mutate((st) => {
          const old = st.plans.find((x) => x.id === p.id);
          const plans = old ? st.plans.map((x) => (x.id === p.id ? p : x)) : [...st.plans, p];
          const price = (x: Plan) => `${x.monthly} / ${x.yearly} ${st.settings.currency}`;
          return log({ ...st, plans }, old ? { tenantId: null, action: "Edited plan", detail: p.name, before: price(old) !== price(p) ? price(old) : undefined, after: price(old) !== price(p) ? price(p) : undefined, reason } : { tenantId: null, action: "Created plan", detail: `${p.name} at ${price(p)}` });
        });
      },
      archivePlan(id: string, moveTo: string | null) {
        mutate((st) => {
          const p = st.plans.find((x) => x.id === id)!;
          const moving = st.tenants.filter((t) => t.planId === id && t.status !== "Cancelled");
          const to = st.plans.find((x) => x.id === moveTo);
          return log(
            { ...st, plans: st.plans.map((x) => (x.id === id ? { ...x, archived: true, visibility: "Legacy" } : x)), tenants: moveTo ? st.tenants.map((t) => (t.planId === id && t.status !== "Cancelled" ? { ...t, planId: moveTo } : t)) : st.tenants },
            { tenantId: null, action: "Deactivated plan", detail: p.name + (to && moving.length ? `; moved ${moving.length} tenant${moving.length === 1 ? "" : "s"} to ${to.name}` : "") },
          );
        });
      },
      restorePlan(id: string) {
        mutate((st) => log({ ...st, plans: st.plans.map((x) => (x.id === id ? { ...x, archived: false, visibility: "Public" } : x)) }, { tenantId: null, action: "Activated plan", detail: st.plans.find((x) => x.id === id)!.name }));
      },
      deletePlan(id: string) {
        mutate((st) => log({ ...st, plans: st.plans.filter((x) => x.id !== id) }, { tenantId: null, action: "Deleted plan", detail: st.plans.find((x) => x.id === id)!.name }));
      },

      /* Platform admins */
      inviteAdmin(name: string, email: string, role: AdminRole, password = "") {
        mutate((st) => log({ ...st, admins: [...st.admins, { id: uid("a"), name, email, password, role, status: "Active", lastActiveAt: null }] }, { tenantId: null, action: "Added platform admin", detail: `${name} (${email}) as ${role}` }));
      },
      setAdminRole(id: string, role: AdminRole) {
        mutate((st) => {
          const a = st.admins.find((x) => x.id === id)!;
          return log({ ...st, admins: st.admins.map((x) => (x.id === id ? { ...x, role } : x)) }, { tenantId: null, action: "Changed admin role", detail: a.name, before: adminRoleName(st, a.role), after: adminRoleName(st, role) });
        });
      },
      removeAdmin(id: string) {
        mutate((st) => {
          const a = st.admins.find((x) => x.id === id)!;
          return log({ ...st, admins: st.admins.filter((x) => x.id !== id) }, { tenantId: null, action: "Removed platform admin", detail: `${a.name} (${a.role})` });
        });
      },

      /* Roles */
      saveWorkspaceRole(r: Omit<WorkspaceRole, "id" | "createdAt"> & { id?: string }): string {
        const id = r.id ?? uid("wr");
        mutate((st) => {
          const prev = st.workspaceRoles.find((x) => x.id === id);
          const next: WorkspaceRole = { ...r, id, createdAt: prev?.createdAt ?? todayISO() };
          return log({ ...st, workspaceRoles: prev ? st.workspaceRoles.map((x) => (x.id === id ? next : x)) : [...st.workspaceRoles, next] }, { tenantId: null, action: prev ? "Changed workspace role" : "Added workspace role", detail: r.name });
        });
        return id;
      },
      setWorkspaceRoleActive(id: string, active: boolean) {
        mutate((st) => {
          const r = st.workspaceRoles.find((x) => x.id === id)!;
          return log({ ...st, workspaceRoles: st.workspaceRoles.map((x) => (x.id === id ? { ...x, active } : x)) }, { tenantId: null, action: active ? "Turned on workspace role" : "Turned off workspace role", detail: r.name });
        });
      },
      deleteWorkspaceRole(id: string) {
        mutate((st) => {
          const r = st.workspaceRoles.find((x) => x.id === id)!;
          return log({ ...st, workspaceRoles: st.workspaceRoles.filter((x) => x.id !== id) }, { tenantId: null, action: "Deleted workspace role", detail: r.name });
        });
      },
      saveAdminRole(r: Omit<CustomAdminRole, "id" | "createdAt"> & { id?: string }): string {
        const id = r.id ?? uid("ar");
        mutate((st) => {
          const prev = st.adminRoles.find((x) => x.id === id);
          const next: CustomAdminRole = { ...r, id, createdAt: prev?.createdAt ?? todayISO() };
          return log({ ...st, adminRoles: prev ? st.adminRoles.map((x) => (x.id === id ? next : x)) : [...st.adminRoles, next] }, { tenantId: null, action: prev ? "Changed admin role" : "Added admin role", detail: r.name });
        });
        return id;
      },
      deleteAdminRole(id: string) {
        mutate((st) => {
          if (st.admins.some((a) => a.role === id)) return st;
          const r = st.adminRoles.find((x) => x.id === id)!;
          return log({ ...st, adminRoles: st.adminRoles.filter((x) => x.id !== id) }, { tenantId: null, action: "Deleted admin role", detail: r.name });
        });
      },

      /* Settings */
      updateSettings(p: Partial<PlatformSettings>, label: string, before?: string, after?: string) {
        mutate((st) => log({ ...st, settings: { ...st.settings, ...p } }, { tenantId: null, action: "Changed platform setting", detail: label, before, after }));
      },

      /* Support access */
      startSupport(tenantId: string, reason: string) {
        mutate((st) => {
          const now = new Date();
          const exp = new Date(now.getTime() + st.settings.supportMinutes * 60000);
          return log({ ...st, support: { adminId: adminIdRef.current!, tenantId, reason, startedAt: now.toISOString(), expiresAt: exp.toISOString() } }, { tenantId, action: "Support access", detail: `Opened ${tname(tenantId)} for ${st.settings.supportMinutes} minutes; owner notified`, reason });
        });
      },
      endSupport(expired = false) {
        mutate((st) => (st.support ? log({ ...st, support: null }, { tenantId: st.support.tenantId, action: expired ? "Support access expired" : "Ended support access", detail: tname(st.support.tenantId) }) : st));
      },
      /* Reporting platform */
      setWidgetRelease(id: string, released: boolean) {
        mutate((st) => log({ ...st, reporting: { ...st.reporting, widgets: { ...st.reporting.widgets, [id]: { ...st.reporting.widgets[id]!, released, updatedAt: todayISO() } } } }, { tenantId: null, action: released ? "Released widget" : "Withdrew widget", detail: id }));
      },
      publishWidgetVersion(id: string) {
        mutate((st) => {
          const w = st.reporting.widgets[id]!;
          const [maj, min] = w.version.split(".").map(Number);
          const v = `${maj}.${(min ?? 0) + 1}`;
          return log({ ...st, reporting: { ...st.reporting, widgets: { ...st.reporting.widgets, [id]: { ...w, version: v, updatedAt: todayISO() } } } }, { tenantId: null, action: "Published widget version", detail: id, before: w.version, after: v });
        });
      },
      saveSystemTemplate(t: import("./report-types").ReportTemplate) {
        mutate((st) => log({ ...st, reporting: { ...st.reporting, systemTemplates: st.reporting.systemTemplates.map((x) => (x.id === t.id ? { ...t, updatedAt: todayISO() } : x)) } }, { tenantId: null, action: "Edited system template", detail: t.name }));
      },
      setReportDefaults(d: AdminState["reporting"]["defaults"], label: string) {
        mutate((st) => log({ ...st, reporting: { ...st.reporting, defaults: d } }, { tenantId: null, action: "Changed report defaults", detail: label }));
      },
      setPackaging(planId: string, typeId: string, on: boolean) {
        mutate((st) => {
          const cur = st.reporting.packaging[planId] ?? [];
          const next = on ? [...new Set([...cur, typeId])] : cur.filter((x) => x !== typeId);
          return log({ ...st, reporting: { ...st.reporting, packaging: { ...st.reporting.packaging, [planId]: next } } }, { tenantId: null, action: on ? "Added report to plan" : "Removed report from plan", detail: `${typeId} · ${st.plans.find((p) => p.id === planId)?.name ?? planId}` });
        });
      },
      resetDemo() {
        // Demo-only: the live site never resets the console's data from the browser.
      },
    }),
    [log, mutate],
  );

  return { state, ready, adminId, me, can, actions };
}

type AdminCtx = ReturnType<typeof useAdminStoreImpl>;
const Ctx = createContext<AdminCtx | null>(null);
/** The demo tenant whose users live in the workspace itself. */
export const LIVE_TENANT = "t-opex";

export function AdminProvider({ children }: { children: ReactNode }) {
  const base = useAdminStoreImpl();
  const { fullState: ws, actions: wsActions } = useStore();
  // Custom workspace roles the demo tenant's plan includes reach the workspace, so its own checks can use them.
  const livePlan = base.state.tenants.find((t) => t.id === LIVE_TENANT)?.planId;
  const available = base.state.workspaceRoles.filter((r) => !r.planIds.length || (livePlan && r.planIds.includes(livePlan)));
  const availKey = JSON.stringify(available);
  // Only a platform admin's session has the console's roles; company users get them from the server.
  const consoleLoaded = !!base.me;
  useEffect(() => {
    if (consoleLoaded) wsActions.syncCustomRoles(JSON.parse(availKey) as WorkspaceRole[]);
  }, [availKey, wsActions, consoleLoaded]);
  // One source of truth: the demo tenant's members are the workspace's real users.
  const v = useMemo<AdminCtx>(() => {
    const live: TenantUser[] = ws.users.map((u) => ({ id: u.id, tenantId: LIVE_TENANT, name: u.name, email: u.email, role: u.role, status: !u.active ? "Deactivated" : u.locked ? "Locked" : "Active", lastActiveAt: u.id === ws.currentUserId ? new Date().toISOString() : u.createdAt ?? null }));
    const isLive = (id: string) => ws.users.some((u) => u.id === id);
    const users = [...base.state.users.filter((u) => u.tenantId !== LIVE_TENANT), ...live];
    const find = (id: string) => users.find((u) => u.id === id);
    const a = base.actions;
    return {
      ...base,
      state: { ...base.state, users },
      actions: {
        ...a,
        addMember(tenantId: string, name: string, email: string, role: MemberRole, password = "") {
          if (tenantId !== LIVE_TENANT) {
            notePassword(email, password);
            return a.addMember(tenantId, name, email, role);
          }
          wsActions.platformAddUser({ name, email, password, role });
          a.logMember(tenantId, "Added member", `${name} (${email}) as ${role}`);
        },
        setMemberRole(id: string, role: MemberRole) {
          if (!isLive(id)) return a.setMemberRole(id, role);
          const u = find(id)!;
          wsActions.platformUser(id, { role });
          a.logMember(LIVE_TENANT, "Changed member role", u.name, u.role, role);
        },
        setMemberStatus(id: string, status: MemberStatus, reason?: string) {
          if (!isLive(id)) return a.setMemberStatus(id, status, reason);
          const u = find(id)!;
          wsActions.platformUser(id, { active: status !== "Deactivated", locked: status === "Locked" });
          a.logMember(LIVE_TENANT, status === "Locked" ? "Locked user" : status === "Deactivated" ? "Deactivated user" : u.status === "Locked" ? "Unlocked user" : "Reactivated user", `${u.name} (${u.email})`, u.status, status, reason);
        },
        setMemberPassword(id: string, password?: string) {
          if (isLive(id) && password) wsActions.platformUser(id, { password });
          else if (password) notePassword(find(id)?.email ?? "", password);
          a.setMemberPassword(id);
        },
      },
    };
  }, [base, ws.users, ws.currentUserId, wsActions]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
export function useAdmin() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAdmin outside AdminProvider");
  return v;
}
