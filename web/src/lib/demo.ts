/** "Thu 17 Dec, 10:00" for a local "YYYY-MM-DDTHH:mm" time. */
export function fmtSlot(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
export const DEMO_TONE = { Requested: "orange", "New time proposed": "blue", Scheduled: "green", Done: "gray", Cancelled: "gray" } as const;
/** A default for date-time inputs: tomorrow at 10:00. */
export function nextSlot(days = 1, hh = "10:00"): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${hh}`;
}
