"use client";

/**
 * The live backend behind the design's stores.
 *
 * The screens keep working on one in-memory state, exactly as designed; this
 * module signs in for real, loads the saved state, and sends every change back
 * as small operations (items matched by id), so two people editing different
 * things never overwrite each other. Passwords typed in the app go to the
 * server once and are stored hashed, never in the saved data.
 */

const TOKEN = "pmo:token";
const KIND = "pmo:kind";
const WHO = "pmo:who";

export type Kind = "admin" | "workspace" | "portal";

export const session = {
  token: (): string | null => {
    try { return localStorage.getItem(TOKEN); } catch { return null; }
  },
  kind: (): Kind | null => {
    try { return localStorage.getItem(KIND) as Kind | null; } catch { return null; }
  },
  who: (): string | null => {
    try { return localStorage.getItem(WHO); } catch { return null; }
  },
  set(token: string, kind: Kind, who: string) {
    try {
      localStorage.setItem(TOKEN, token);
      localStorage.setItem(KIND, kind);
      localStorage.setItem(WHO, who);
    } catch { /* storage unavailable */ }
  },
  clear() {
    try {
      localStorage.removeItem(TOKEN);
      localStorage.removeItem(KIND);
      localStorage.removeItem(WHO);
    } catch { /* ignore */ }
  },
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const t = session.token();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const d = (data as { detail?: unknown } | null)?.detail;
    throw new ApiError(res.status, typeof d === "string" ? d : "Something went wrong. Try again.");
  }
  return data as T;
}

/** Sign in against the server. Returns an error message, or where to go next. */
export async function login(email: string, password: string): Promise<{ error: string } | { kind: Kind }> {
  try {
    const r = await api<{ access_token: string; kind: Kind; userId?: string; adminId?: string }>("POST", "/v2/login", { email: email.trim(), password });
    session.set(r.access_token, r.kind, r.userId ?? r.adminId ?? "");
    return { kind: r.kind };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sign-in failed. Try again." };
  }
}

export function signOutEverywhere() {
  session.clear();
}

/* ── Passwords typed where the design's actions don't keep them (new tenant owner, console members) ── */

const pendingPasswords: Record<string, string> = {};
export function notePassword(email: string, password: string | undefined) {
  if (email && password) pendingPasswords[email.trim().toLowerCase()] = password;
}
export function takePasswords(): Record<string, string> {
  const out = { ...pendingPasswords };
  for (const k of Object.keys(pendingPasswords)) delete pendingPasswords[k];
  return out;
}

/* ── Change sets ── */

export type Ops = {
  set?: Record<string, unknown>;
  upsert?: Record<string, Record<string, unknown>[]>;
  remove?: Record<string, string[]>;
  order?: Record<string, string[]>;
};

const isIdList = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) && v.every((x) => x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string");

/** What changed between two states, as operations. null when nothing did. */
export function diff(prev: Record<string, unknown>, next: Record<string, unknown>, skip: string[] = []): Ops | null {
  const ops: Required<Ops> = { set: {}, upsert: {}, remove: {}, order: {} };
  let any = false;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const k of keys) {
    if (skip.includes(k)) continue;
    const a = prev[k];
    const b = next[k];
    if (a === b) continue;
    if (isIdList(a) && isIdList(b)) {
      const before = new Map(a.map((x) => [x.id, x]));
      const after = new Set(b.map((x) => x.id));
      const ups: Record<string, unknown>[] = [];
      b.forEach((x, i) => {
        const old = before.get(x.id);
        if (!old) ups.push({ ...x, _index: i });
        else if (old !== x && JSON.stringify(old) !== JSON.stringify(x)) ups.push(x);
      });
      const rem = a.filter((x) => !after.has(x.id)).map((x) => x.id);
      const commonA = a.map((x) => x.id).filter((id) => after.has(id));
      const commonB = b.map((x) => x.id).filter((id) => before.has(id));
      if (ups.length) { ops.upsert[k] = ups; any = true; }
      if (rem.length) { ops.remove[k] = rem; any = true; }
      if (commonA.join("|") !== commonB.join("|")) { ops.order[k] = b.map((x) => x.id); any = true; }
      continue;
    }
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      ops.set[k] = b;
      any = true;
    }
  }
  return any ? ops : null;
}

/**
 * Keeps one store in step with the server: debounced saves of local changes,
 * and a light poll that picks up other people's changes when nothing local is waiting.
 */
export function createSync<S extends Record<string, unknown>>(opts: {
  path: string; // "/v2/workspace" or "/v2/platform"
  query?: () => string; // extra query, e.g. "tenant=t-opex"
  skip: string[];
  extra?: () => Record<string, unknown>;
  onRemote: (data: S, me: string | null) => void;
  onAuthLost: () => void;
  /** The server refused a change (role or access): show why; the store goes back to the saved data. */
  onRejected?: (message: string) => void;
}) {
  let base: S | null = null;
  let version = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let latest: S | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  const q = () => (opts.query ? `?${opts.query()}` : "");

  const flush = async () => {
    timer = null;
    if (!base || !latest || inflight) return;
    const sent = latest;
    const ops = diff(base, sent, opts.skip);
    if (!ops) return;
    inflight = true;
    try {
      const r = await api<{ version: number; data: S; me: string | null }>("PUT", opts.path, { ops, tenant: opts.query ? new URLSearchParams(opts.query()).get("tenant") : undefined, extra: opts.extra ? opts.extra() : {} });
      version = r.version;
      base = sent;
      // Only take the server's merged copy when nothing new happened locally meanwhile.
      if (latest === sent) {
        base = r.data;
        opts.onRemote(r.data, r.me ?? null);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) opts.onAuthLost();
      if (e instanceof ApiError && e.status === 403) {
        opts.onRejected?.(e.message);
        try {
          const r = await api<{ version: number; data: S; me: string | null }>("GET", `${opts.path}${q()}`);
          version = r.version;
          base = r.data;
          latest = r.data;
          opts.onRemote(r.data, r.me ?? null);
          return;
        } catch {
          /* keep the local copy */
        }
      }
    } finally {
      inflight = false;
      if (latest && base && latest !== sent) schedule();
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 450);
  };

  return {
    async load(): Promise<{ data: S; me: string | null } | null> {
      try {
        const r = await api<{ version: number; data: S; me: string | null }>("GET", `${opts.path}${q()}`);
        base = r.data;
        latest = r.data;
        version = r.version;
        return { data: r.data, me: r.me ?? null };
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) opts.onAuthLost();
        return null;
      }
    },
    /** Tell the sync the current state (call on every change). */
    changed(state: S) {
      latest = state;
      if (base) schedule();
    },
    /** The state the server now has (after onRemote applied it locally). */
    adopt(state: S) {
      base = state;
      latest = state;
    },
    startPolling() {
      if (poll) return;
      poll = setInterval(async () => {
        if (!base || inflight || timer || document.hidden) return;
        if (latest && diff(base, latest, opts.skip)) return;
        try {
          const sep = q() ? "&" : "?";
          const r = await api<{ changed: boolean; version: number; data?: S; me?: string | null }>("GET", `${opts.path}${q()}${sep}since=${version}`);
          if (r.changed && r.data && !timer && !inflight && (!latest || !diff(base, latest, opts.skip))) {
            version = r.version;
            base = r.data;
            latest = r.data;
            opts.onRemote(r.data, r.me ?? null);
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) opts.onAuthLost();
        }
      }, 15000);
    },
    stop() {
      if (poll) clearInterval(poll);
      poll = null;
    },
  };
}

/* ── Keep the sign-in fresh while someone works (tokens last 8 hours) ── */

let refreshing: ReturnType<typeof setInterval> | null = null;
export function keepSignedIn() {
  if (refreshing || typeof window === "undefined") return;
  // Another tab signed in as someone else, or signed out: follow it, never save as the wrong person.
  const mine = session.who();
  window.addEventListener("storage", (e) => {
    if (e.key !== WHO && e.key !== TOKEN) return;
    if (e.key === TOKEN && !e.newValue) return void window.location.replace("/login");
    if (e.key === WHO && e.newValue !== mine) window.location.reload();
  });
  refreshing = setInterval(async () => {
    const t = session.token();
    const kind = session.kind();
    if (!t || !kind || document.hidden) return;
    try {
      const r = await api<{ access_token: string }>("POST", "/auth/refresh");
      // Only if nobody signed in as someone else in another tab meanwhile.
      if (r?.access_token && session.token() === t) session.set(r.access_token, kind, session.who() ?? "");
    } catch {
      /* a 401 is handled by the stores' next sync */
    }
  }, 30 * 60 * 1000);
}
