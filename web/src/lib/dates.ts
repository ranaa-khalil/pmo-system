/** All dates are plain YYYY-MM-DD strings, compared in local time. */

export function todayISO(): string {
  const d = new Date();
  return toISO(d);
}

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseISO(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

const MS_DAY = 86_400_000;

/** Whole days from a to b (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / MS_DAY);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "30 Sep 2026" — the one date format used everywhere. */
export function formatDate(s: string | null | undefined, opts: { year?: boolean } = {}): string {
  if (!s) return "—";
  const d = parseISO(s);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return opts.year === false ? base : `${base} ${d.getFullYear()}`;
}

export function monthShort(i: number): string {
  return MONTHS[i];
}

/** "in 22 days", "today", "3 days ago" */
export function relative(s: string, today = todayISO()): string {
  const diff = daysBetween(today, s);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff === -1) return "yesterday";
  return diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
}

export function lateLabel(s: string, today = todayISO()): string {
  const diff = daysBetween(s, today);
  return diff === 1 ? "1 day late" : `${diff} days late`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(toISO(d))}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
