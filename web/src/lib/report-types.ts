/** Reporting module: portfolios, templates, definitions, sent reports, schedules, snapshots. */

import type { BacklogItem, Client, Decision, Kpi, Milestone, Objective, Project, RaidEntry, Release, User } from "./types";

export const AUDIENCES = ["Executive", "PMO", "Team", "Client"] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Data that can be hidden per audience. */
export const DATA_CATEGORIES = ["risks", "people", "blockers", "gates", "kpis", "decisions", "teamDetail", "validation"] as const;
export type DataCategory = (typeof DATA_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<DataCategory, { label: string; hint: string }> = {
  risks: { label: "Risks and issues", hint: "Internal RAID entries" },
  people: { label: "People's names", hint: "Owners and decision owners; replaced by roles" },
  blockers: { label: "Blocked work and reasons", hint: "Which items are blocked and why" },
  gates: { label: "Gate details", hint: "Gate checks, evidence and approvers" },
  kpis: { label: "KPIs", hint: "Targets and actuals" },
  decisions: { label: "Internal decisions", hint: "Pending and overdue decisions" },
  teamDetail: { label: "Team-level detail", hint: "Item-level work and workload" },
  validation: { label: "Requirement validation", hint: "Readiness and validation status" },
};

/* ── Portfolios ─────────────────────────────── */

export const RULE_FIELDS = ["client", "department", "programme", "type", "tag", "status", "lead"] as const;
export type RuleField = (typeof RULE_FIELDS)[number];
export interface RuleCondition {
  id: string;
  field: RuleField;
  op: "is" | "is not";
  value: string;
}
export interface Portfolio {
  id: string;
  name: string;
  description: string;
  kind: "all" | "rules" | "manual";
  match: "all" | "any";
  conditions: RuleCondition[];
  projectIds: string[];
  ownerId: string;
  visibility: "everyone" | "owner" | "people";
  viewerIds: string[];
  allowOwnerEdit: boolean;
  overrides: Partial<Thresholds>;
  createdAt: string;
}

/* ── Definitions ────────────────────────────── */

export interface Thresholds {
  redLateDays: number; // working days a milestone/release can be late before Red
  blockedDays: number; // working days blocked before it's an exception
  gateWaitDays: number; // working days a gate can wait for approval
  kpiTolerance: number; // % below target before it's an exception
  highRiskSeverities: ("Low" | "Medium" | "High" | "Critical")[];
  highRiskScore: number; // severity (1–4) × probability (1–5), 1–20; at or above this a risk is high
  periodStart: "Monday" | "Sunday";
  sendDay: string;
  sendTime: string; // "09:00"
  timezone: string;
}

/* ── Templates and widgets ──────────────────── */

export type ScopeKind = "portfolio" | "project" | "release";
export type PeriodKey = "thisWeek" | "lastWeek" | "thisMonth" | "lastMonth" | "thisQuarter" | "custom";
export interface TemplateSection {
  id: string;
  widget: string;
  visible: boolean;
}
export interface ReportTemplate {
  id: string;
  name: string;
  description: string;
  question: string;
  decision: string;
  audiences: Audience[];
  scopes: ScopeKind[];
  sections: TemplateSection[];
  defaultPeriod: PeriodKey;
  /** System templates come from the platform; tenant ones are copies or built from the widget library. */
  system: boolean;
  /** For tenant templates: the system template they adjust or were copied from. */
  basedOn?: string;
  /** A tenant template that replaces its system template in the library. */
  replaces?: string;
  status: "published" | "draft";
  updatedAt: string;
}

/* ── Sending, scheduling ────────────────────── */

export interface ScopeRef {
  kind: ScopeKind;
  id: string;
}
export interface Recipient {
  kind: "user" | "email";
  id: string; // user id or email
}
export interface Commitment {
  kind: "milestone" | "release";
  refId: string;
  projectId: string;
  label: string;
  date: string;
}
/** Everything needed to show a sent report exactly as it was. */
export interface Frozen {
  asOf: string;
  projects: Project[];
  releases: Release[];
  milestones: Milestone[];
  items: BacklogItem[];
  raid: RaidEntry[];
  kpis: Kpi[];
  objectives: Objective[];
  decisions: Decision[];
  users: User[];
  clients: Client[];
  snapshots: Snapshot[];
  sent: SentReport[];
  thresholds: Thresholds;
}
export interface SentReport {
  id: string;
  number: number;
  templateId: string;
  templateName: string;
  sections: TemplateSection[];
  scope: ScopeRef;
  scopeLabel: string;
  period: { key: PeriodKey; from: string; to: string; label: string };
  audience: Audience;
  recipients: Recipient[];
  message: string;
  narrative: string;
  sentAt: string;
  sentBy: string; // user id, or "schedule"
  scheduleId?: string;
  version: number;
  correctionOf: string | null;
  correctedBy: string | null;
  commitments: Commitment[];
  /** Locked data; absent on legacy text updates. */
  frozen?: Frozen;
  /** Legacy text update (from the old draft desk). */
  body?: string;
}
export interface Schedule {
  id: string;
  templateId: string;
  scope: ScopeRef;
  audience: Audience;
  cadence: "weekly" | "fortnightly" | "monthly";
  day: string; // weekday name, or day of month "1".."28"
  time: string; // "09:00"
  timezone: string;
  recipients: Recipient[];
  message: string;
  ownerId: string;
  /** A personal subscription: sent only to its owner. */
  personal: boolean;
  paused: boolean;
  nextRunAt: string; // ISO
  lastRunAt: string | null;
  lastStatus: "sent" | "failed" | null;
  createdAt: string;
}

/* ── Snapshots and exceptions ───────────────── */

export const EXCEPTION_TYPES = ["overdue", "blocked", "gate", "kpi", "risk", "decision"] as const;
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];
export type Rag = "Green" | "Amber" | "Red";
export interface SnapException {
  key: string;
  type: ExceptionType;
  projectId: string;
  title: string;
  level: number;
}
export interface Snapshot {
  /** Last day of the period this snapshot closes (YYYY-MM-DD). */
  periodEnd: string;
  takenAt: string;
  health: Record<string, Rag>;
  exceptions: SnapException[];
  releases: Record<string, { scope: number; done: number }>;
}

/* ── Settings ───────────────────────────────── */

export const REPORT_ACTIONS = ["run", "export", "send", "schedule", "configure"] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];
export interface ReportSettings {
  thresholds: Partial<Thresholds>;
  allowPortfolioOverrides: boolean;
  hidden: Record<Audience, DataCategory[]>;
  branding: { logo: string | null; color: string; cover: boolean; coverTitle: string; pageSize: "A4" | "Letter"; orientation: "landscape" | "portrait"; language: "en" | "ar" };
  permissions: Record<ReportAction, string[]>; // system roles allowed
  alerts: { projectRed: boolean; gateWaiting: boolean };
  /** Roles that can get each report (by template id). Missing = the default for its audience. */
  access?: Record<string, string[]>;
  /** Reports switched off for the whole workspace. */
  off?: string[];
}
export interface ReportPrefs {
  favourites: string[];
  recent: { templateId: string; scope: ScopeRef; at: string }[];
  alerts: { projectRed: boolean; gateWaiting: boolean };
}
