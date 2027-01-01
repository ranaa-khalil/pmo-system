/** The platform's building blocks: widget library and system report templates. Tenants inherit these. */

import type { Audience, DataCategory, ReportSettings, ReportTemplate, ScopeKind, TemplateSection } from "./report-types";

export type WidgetKind = "Text" | "Tiles" | "Chart" | "Table" | "List";
export interface WidgetMeta {
  id: string;
  name: string;
  kind: WidgetKind;
  description: string;
  /** Data it shows; if an audience can't see one of these, the widget is hidden (or rows are filtered). */
  categories: DataCategory[];
  scopes: ScopeKind[];
}
const ALL: ScopeKind[] = ["portfolio", "project", "release"];
const PP: ScopeKind[] = ["portfolio", "project"];

export const WIDGETS: WidgetMeta[] = [
  { id: "narrative", name: "Headline", kind: "Text", description: "Editable paragraph at the top; can be drafted by AI from the data", categories: [], scopes: ALL },
  { id: "tiles.summary", name: "Summary tiles", kind: "Tiles", description: "Projects by health and exceptions, with the change since last period", categories: [], scopes: PP },
  { id: "chart.healthTrend", name: "Health over time", kind: "Chart", description: "Projects on track, at risk and breached for the last 8 periods", categories: [], scopes: ["portfolio"] },
  { id: "chart.heatmap", name: "Where the problems are", kind: "Chart", description: "Projects against schedule, blocked work, gates, KPIs, risks and decisions", categories: [], scopes: ["portfolio"] },
  { id: "table.exceptions", name: "Exceptions", kind: "Table", description: "Every breach grouped by type, with age, change, decision needed and owner", categories: [], scopes: PP },
  { id: "list.resolved", name: "Resolved since last period", kind: "List", description: "What came off the report since last period", categories: [], scopes: PP },
  { id: "table.projects", name: "Projects at a glance", kind: "Table", description: "One line per project: health, next release, overdue and blocked", categories: [], scopes: ["portfolio"] },
  { id: "tiles.gates", name: "Gate tiles", kind: "Tiles", description: "First-pass rate, gates waiting and average wait", categories: ["gates"], scopes: PP },
  { id: "chart.phaseDays", name: "Days in each phase", kind: "Chart", description: "Average days releases spend in each phase", categories: ["gates"], scopes: PP },
  { id: "chart.firstPassTrend", name: "First-pass gate rate", kind: "Chart", description: "Share of gates approved without being sent back, by month", categories: ["gates"], scopes: PP },
  { id: "chart.gateFunnel", name: "Gate funnel", kind: "Chart", description: "How many releases reached each phase, showing where they stall", categories: ["gates"], scopes: PP },
  { id: "table.gatesWaiting", name: "Gates waiting", kind: "Table", description: "Every gate waiting for approval, with the gate-keeper", categories: ["gates"], scopes: PP },
  { id: "chart.kpiBullets", name: "KPIs: actual vs target", kind: "Chart", description: "Bullet chart per KPI", categories: ["kpis"], scopes: PP },
  { id: "chart.kpiTrends", name: "KPI trends", kind: "Chart", description: "Trend line per KPI", categories: ["kpis"], scopes: PP },
  { id: "table.kpiGaps", name: "KPI gap ranking", kind: "Table", description: "KPIs ranked by distance from target", categories: ["kpis"], scopes: PP },
  { id: "gauge.readiness", name: "Readiness score", kind: "Chart", description: "Gauge of gate checks passed and work ready", categories: [], scopes: ["release"] },
  { id: "list.gateChecklist", name: "Gate checklist", kind: "List", description: "Checks for the next gate, passed or not", categories: ["gates"], scopes: ["release"] },
  { id: "chart.scopeBurnup", name: "Scope burn-up", kind: "Chart", description: "Agreed scope against work ready, week by week", categories: [], scopes: ["release"] },
  { id: "table.releaseItems", name: "Release items", kind: "Table", description: "Every item in the release with phase and owner", categories: ["teamDetail"], scopes: ["release"] },
  { id: "chart.milestones", name: "Milestone timeline", kind: "Chart", description: "Planned against actual or forecast dates", categories: [], scopes: PP },
  { id: "chart.deliverables", name: "Deliverables progress", kind: "Chart", description: "Progress of each release", categories: [], scopes: PP },
  { id: "list.clientActions", name: "What we need from you", kind: "List", description: "UAT sign-offs, validations and open requests waiting on the client", categories: [], scopes: PP },
  { id: "chart.slip", name: "Promised vs actual dates", kind: "Chart", description: "Slip of each date we reported", categories: [], scopes: PP },
  { id: "chart.forecastAccuracy", name: "Forecast accuracy", kind: "Chart", description: "Share of reported dates met, by month", categories: [], scopes: PP },
  { id: "tiles.project", name: "Project tiles", kind: "Tiles", description: "Health, items shipped, overdue, blocked", categories: [], scopes: ["project"] },
  { id: "chart.workByPhase", name: "Work by phase", kind: "Chart", description: "Items in each phase", categories: ["teamDetail"], scopes: PP },
  { id: "tiles.requirements", name: "Requirements readiness", kind: "Tiles", description: "Ready and validated requirements", categories: ["validation"], scopes: PP },
  { id: "table.topRisks", name: "Top risks", kind: "Table", description: "Open risks and issues by score", categories: ["risks"], scopes: PP },
  { id: "table.decisions", name: "Decisions this period", kind: "Table", description: "Decisions recorded in the period", categories: ["decisions"], scopes: PP },
];
export const widgetMeta = (id: string) => WIDGETS.find((w) => w.id === id);

const sec = (ids: string[]): TemplateSection[] => ids.map((w, i) => ({ id: `s${i}`, widget: w, visible: true }));
const T = (id: string, name: string, description: string, question: string, decision: string, audiences: Audience[], scopes: ScopeKind[], widgets: string[], defaultPeriod: ReportTemplate["defaultPeriod"] = "thisWeek"): ReportTemplate => ({ id, name, description, question, decision, audiences, scopes, sections: sec(widgets), defaultPeriod, system: true, status: "published", updatedAt: "2026-12-01" });

export const SYSTEM_TEMPLATES: ReportTemplate[] = [
  T("sys-exceptions", "Portfolio Exceptions", "Only what's off track across the portfolio, each with the decision needed and its owner.", "What is off track across the portfolio?", "Who intervenes in what", ["Executive", "PMO"], ["portfolio", "project"], ["narrative", "tiles.summary", "chart.healthTrend", "chart.heatmap", "table.exceptions", "list.resolved"]),
  T("sys-gates", "Gate Compliance", "How long releases spend in each phase, how often gates pass first time, and where projects stall.", "Is our delivery process working?", "Fix the process or continue", ["PMO", "Executive"], ["portfolio", "project"], ["narrative", "tiles.gates", "chart.phaseDays", "chart.firstPassTrend", "chart.gateFunnel", "table.gatesWaiting"], "thisQuarter"),
  T("sys-client", "Client Update", "Where delivery stands against the agreed dates, and what we need from the client.", "Is it on track, and what do you need from us?", "Approve, accept or give input", ["Client"], ["portfolio", "project"], ["narrative", "chart.milestones", "chart.deliverables", "list.clientActions"]),
  T("sys-readiness", "Release Readiness", "Whether a release is ready to ship: gate checks, readiness score and scope progress.", "Do we ship or wait?", "Release or postpone", ["Team", "Client"], ["release"], ["narrative", "gauge.readiness", "list.gateChecklist", "chart.scopeBurnup", "table.releaseItems"]),
  T("sys-kpi", "KPI Performance", "Every KPI against its target, with trends and the biggest gaps.", "Where are we against target?", "Continue or change course", ["Executive", "PMO", "Team", "Client"], ["portfolio", "project"], ["narrative", "chart.kpiBullets", "chart.kpiTrends", "table.kpiGaps"], "thisMonth"),
  T("sys-promise", "Promise vs Outcome", "Dates we reported, compared with what actually happened.", "Did we deliver what our reports said?", "Trust our forecasts or not", ["Executive", "Client"], ["portfolio", "project"], ["narrative", "chart.slip", "chart.forecastAccuracy"], "thisQuarter"),
  T("sys-status", "Project Status", "One project: health, milestones, work, requirements and risks.", "Is my project on track, and what is blocking delivery?", "Unblock, re-plan or raise a decision", ["Team", "PMO"], ["project"], ["narrative", "tiles.project", "chart.milestones", "chart.workByPhase", "tiles.requirements", "table.exceptions", "table.topRisks"]),
];

export const DEFAULT_REPORT_SETTINGS: ReportSettings = {
  thresholds: {},
  allowPortfolioOverrides: true,
  hidden: { Executive: ["teamDetail"], PMO: [], Team: [], Client: ["risks", "people", "blockers", "gates", "decisions", "teamDetail"] },
  branding: { logo: null, color: "#00463c", cover: true, coverTitle: "Portfolio report", pageSize: "A4", orientation: "landscape", language: "en" },
  permissions: {
    run: ["Company Admin", "Project Manager", "Team Member", "Observer"],
    export: ["Company Admin", "Project Manager", "Team Member", "Observer"],
    send: ["Company Admin", "Project Manager"],
    schedule: ["Company Admin", "Project Manager"],
    configure: ["Company Admin"],
  },
  alerts: { projectRed: true, gateWaiting: true },
};

export const REPORT_TYPE_IDS = SYSTEM_TEMPLATES.map((t) => t.id);
