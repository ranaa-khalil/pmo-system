import type { DataCategory } from "@/lib/report-types";
import { RAG_LABEL, kpiGap, kpiValueAt, TYPE_LABEL, visibleEx, type ReportData } from "@/lib/reporting";

function toCsv(rows: (string | number)[][]) {
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(",")).join("\n");
}

/** Excel-ready export of the same data the view shows, as the audience sees it. */
export function exportCsv(name: string, d: ReportData, hidden: Set<DataCategory>) {
  const pn = (id: string) => d.ctx.projects.find((p) => p.id === id)?.name ?? "";
  const un = (id: string | null) => d.ctx.users.find((u) => u.id === id)?.name ?? "";
  const rows: (string | number)[][] = [[name], ["Period", d.period.label], ["Compared with", d.period.prev.label], [], ["Project", "Health", "Last period"]];
  d.projectIds.forEach((p) => rows.push([pn(p), d.health[p] ? RAG_LABEL[d.health[p]!] : "", d.prevHealth?.[p] ? RAG_LABEL[d.prevHealth[p]!] : ""]));
  rows.push([], ["Type", "Project", "What's wrong", "Detail", "Days open", "Change", "Decision needed", ...(hidden.has("people") ? [] : ["Owner"])]);
  d.exceptions.filter(visibleEx(hidden)).forEach((e) => rows.push([TYPE_LABEL[e.type], pn(e.projectId), e.title, e.detail, e.age, e.change, e.decisionNeeded, ...(hidden.has("people") ? [] : [un(e.ownerId)])]));
  if (!hidden.has("kpis")) {
    rows.push([], ["KPI", "Project", "Actual", "Target", "Gap %"]);
    d.ctx.kpis.filter((k) => d.projectIds.includes(k.projectId)).forEach((k) => {
      const v = kpiValueAt(k, d.period.asOf);
      rows.push([k.name, pn(k.projectId), `${v}${k.unit}`, `${k.target}${k.unit}`, Math.round(kpiGap(k, v))]);
    });
  }
  rows.push([], ["Milestone", "Project", "Planned", "Current", "Done"]);
  d.ctx.milestones.filter((m) => d.projectIds.includes(m.projectId)).forEach((m) => rows.push([m.title, pn(m.projectId), m.baseline ?? m.date, m.date, m.done ? m.doneAt ?? "yes" : "no"]));
  const blob = new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[^\w\- ]+/g, "").trim()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

