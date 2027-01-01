"use client";

import { areaLevel, customRoleOf } from "./selectors";
import { useMemo } from "react";
import { useStore } from "./store";
import { useAdmin } from "./admin-store";
import { SYSTEM_TEMPLATES, WIDGETS } from "./report-catalog";
import { canDo, effectiveThresholds, isOff, liveCtx, rolesFor, SYSTEM_THRESHOLDS } from "./reporting";
import { prefsOf, templatesOf } from "./report-actions";
import type { ReportAction, ReportTemplate, ScopeRef } from "./report-types";

export const DEMO_TENANT = "t-opex";

/** Everything the workspace needs from the platform for reporting, with tenant settings layered on. */
export function useReporting() {
  const { state } = useStore();
  const admin = useAdmin();
  const platform = admin.state.reporting;
  const tenant = admin.state.tenants.find((t) => t.id === DEMO_TENANT);
  const plan = admin.state.plans.find((p) => p.id === tenant?.planId);
  return useMemo(() => {
    const systemTemplates: ReportTemplate[] = platform?.systemTemplates ?? SYSTEM_TEMPLATES;
    const systemThresholds = platform?.defaults.thresholds ?? SYSTEM_THRESHOLDS;
    const system = { templates: systemTemplates, thresholds: systemThresholds };
    const included = new Set(platform?.packaging[tenant?.planId ?? ""] ?? systemTemplates.map((t) => t.id));
    const released = new Set(WIDGETS.filter((w) => platform?.widgets[w.id]?.released ?? true).map((w) => w.id));
    const templates = templatesOf(state, systemTemplates);
    const typeOf = (t: ReportTemplate) => (t.system ? t.id : t.replaces ?? t.basedOn ?? null);
    const locked = (t: ReportTemplate) => {
      const k = typeOf(t);
      return k ? !included.has(k) : false;
    };
    const me = state.users.find((u) => u.id === state.currentUserId);
    const role = me?.role ?? "Team Member";
    // A custom role: Reports "none" gets nothing, "edit" may also configure; otherwise its base role's grants apply.
    const reportsLevel = me ? areaLevel(state, me.id, "reports") : "none";
    const custom = !!customRoleOf(state, me);
    const can = (a: ReportAction) => reportsLevel !== "none" && ((custom && reportsLevel === "edit") || canDo(state.reportSettings, role, a));
    const thresholdsFor = (scope?: ScopeRef) => effectiveThresholds(systemThresholds, state.reportSettings, scope?.kind === "portfolio" ? state.portfolios.find((p) => p.id === scope.id) : null);
    const ctx = (scope?: ScopeRef) => liveCtx(state, state.reportSnapshots, state.sentReports, thresholdsFor(scope));
    const prefs = prefsOf(state, state.currentUserId);
    /** Reports this person can get: published, in the plan, switched on, and granted to their role. */
    const canGet = (t: ReportTemplate) => reportsLevel !== "none" && t.status === "published" && !locked(t) && !isOff(state.reportSettings, t) && rolesFor(state.reportSettings, t).includes(role);
    const order = (t: ReportTemplate) => {
      const i = systemTemplates.findIndex((x) => x.id === (t.replaces ?? t.id));
      return i < 0 ? 99 : i;
    };
    const mine = templates.filter(canGet).sort((a, b) => order(a) - order(b));
    const pdf = platform?.defaults.pdf;
    return { canGet, mine, system, systemTemplates, systemThresholds, included, released, templates, locked, can, role, thresholdsFor, ctx, prefs, planName: plan?.name ?? "", aiOn: admin.state.settings.aiEnabled && state.integrations.ai.connected, pdf };
  }, [state, platform, tenant, plan, admin.state.settings.aiEnabled]);
}
