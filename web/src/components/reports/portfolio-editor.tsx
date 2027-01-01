"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, ConfirmButton, Drawer, Field, FieldError, IconButton, Input, Segmented, Select, Switch, Textarea, cx } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import type { Portfolio, RuleCondition, RuleField, Thresholds } from "@/lib/report-types";
import { RULE_FIELDS } from "@/lib/report-types";
import { portfolioProjects, ruleValue } from "@/lib/reporting";
import { uid } from "@/lib/store";

const FIELD_LABEL: Record<RuleField, string> = { client: "Client", department: "Department", programme: "Programme", type: "Project type", tag: "Tag", status: "Status", lead: "Project lead" };
type Draft = Omit<Portfolio, "id" | "createdAt"> & { id?: string };

export const blankPortfolio = (ownerId: string): Draft => ({ name: "", description: "", kind: "rules", match: "all", conditions: [{ id: uid("c"), field: "client", op: "is", value: "" }], projectIds: [], ownerId, visibility: "everyone", viewerIds: [], allowOwnerEdit: true, overrides: {} });

export function PortfolioEditor({ initial, onClose, ownerOnly }: { initial: Draft; onClose: () => void; ownerOnly?: boolean }) {
  const { state, actions } = useStore();
  const rep = useReporting();
  const [p, setP] = useState<Draft>(initial);
  const [err, setErr] = useState("");
  const set = (x: Partial<Draft>) => setP((o) => ({ ...o, ...x }));
  const preview = useMemo(() => portfolioProjects({ ...p, id: "x", createdAt: "" } as Portfolio, state.projects), [p, state.projects]);
  const valuesFor = (f: RuleField) => {
    const vals = new Set<string>();
    state.projects.forEach((pr) => ruleValue(pr, f).forEach((v) => v && vals.add(v)));
    return [...vals].sort().map((v) => ({ v, label: f === "client" ? state.clients.find((c) => c.id === v)?.name ?? v : f === "lead" ? state.users.find((u) => u.id === v)?.name ?? v : v }));
  };
  const setCond = (id: string, c: Partial<RuleCondition>) => set({ conditions: p.conditions.map((x) => (x.id === id ? { ...x, ...c, ...(c.field ? { value: "" } : {}) } : x)) });
  const sys = rep.thresholdsFor();
  const ov = (k: keyof Thresholds, v: string) => {
    const o = { ...p.overrides } as Record<string, unknown>;
    if (v === "") delete o[k];
    else o[k] = Number(v);
    set({ overrides: o as Partial<Thresholds> });
  };
  const save = () => {
    if (!p.name.trim()) return setErr("Give the portfolio a name.");
    if (p.kind === "rules" && p.conditions.some((c) => !c.value)) return setErr("Pick a value for every rule, or remove the empty one.");
    if (p.kind === "manual" && !p.projectIds.length) return setErr("Pick at least one project.");
    if (state.portfolios.some((x) => x.id !== p.id && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())) return setErr("Another portfolio already has this name.");
    actions.savePortfolio({ ...p, name: p.name.trim() });
    onClose();
  };
  const isAll = p.kind === "all";
  return (
    <Drawer
      open
      onClose={onClose}
      width={640}
      title={<h2 className="text-base font-semibold">{p.id ? `Edit ${initial.name}` : "New portfolio"}</h2>}
      footer={
        <>
          {p.id && !isAll && !ownerOnly && (
            <ConfirmButton variant="ghost" danger title={`Delete ${p.name}?`} body="Schedules for this portfolio are deleted too. Sent reports stay in the archive." confirm="Delete portfolio" onConfirm={() => (actions.deletePortfolio(p.id!), onClose())}>
              <Trash2 size={14} /> Delete
            </ConfirmButton>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            Save portfolio
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-5 py-5">
        <Field label="Name">{(id) => <Input id={id} value={p.name} onChange={(e) => (set({ name: e.target.value }), setErr(""))} placeholder="e.g. Government clients" />}</Field>
        <Field label="Description" optional>
          {(id) => <Textarea id={id} value={p.description} onChange={(e) => set({ description: e.target.value })} className="min-h-[56px]" />}
        </Field>
        {!isAll && (
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Projects</span>
            <Segmented label="How projects are chosen" value={p.kind} onChange={(k) => set({ kind: k })} options={[{ id: "rules", label: "By rules" }, { id: "manual", label: "Pick projects" }]} />
            {p.kind === "rules" ? (
              <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <div className="flex items-center gap-2 text-[13px]">
                  Include projects that match
                  <Select aria-label="Match" value={p.match} onChange={(e) => set({ match: e.target.value as "all" | "any" })} className="w-24">
                    <option value="all">all</option>
                    <option value="any">any</option>
                  </Select>
                  of these rules
                </div>
                {p.conditions.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center gap-2">
                    <Select aria-label="Field" value={c.field} onChange={(e) => setCond(c.id, { field: e.target.value as RuleField })} className="w-36">
                      {RULE_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {FIELD_LABEL[f]}
                        </option>
                      ))}
                    </Select>
                    <Select aria-label="Operator" value={c.op} onChange={(e) => setCond(c.id, { op: e.target.value as RuleCondition["op"] })} className="w-24">
                      <option value="is">is</option>
                      <option value="is not">is not</option>
                    </Select>
                    <Select aria-label="Value" value={c.value} onChange={(e) => (setCond(c.id, { value: e.target.value }), setErr(""))} className="min-w-0 flex-1">
                      <option value="">Choose…</option>
                      {valuesFor(c.field).map((v) => (
                        <option key={v.v} value={v.v}>
                          {v.label}
                        </option>
                      ))}
                    </Select>
                    <IconButton label="Remove rule" onClick={() => set({ conditions: p.conditions.filter((x) => x.id !== c.id) })}>
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                ))}
                <div>
                  <Button size="sm" variant="ghost" onClick={() => set({ conditions: [...p.conditions, { id: uid("c"), field: "department", op: "is", value: "" }] })}>
                    <Plus size={13} /> Add rule
                  </Button>
                </div>
                <p className="text-xs text-muted">New projects that match join automatically. A project can be in several portfolios.</p>
              </div>
            ) : (
              <ul className="grid gap-1 rounded-lg border border-line p-2 sm:grid-cols-2">
                {state.projects.map((pr) => (
                  <li key={pr.id}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-hover">
                      <input type="checkbox" checked={p.projectIds.includes(pr.id)} onChange={(e) => (set({ projectIds: e.target.checked ? [...p.projectIds, pr.id] : p.projectIds.filter((x) => x !== pr.id) }), setErr(""))} />
                      {pr.name}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="rounded-lg bg-callout px-3 py-2.5 text-[13px]">
          <span className="font-medium">{preview.length} project{preview.length === 1 ? "" : "s"} today</span>
          {preview.length > 0 && <span className="text-muted">: {preview.map((x) => x.name).join(", ")}</span>}
        </div>

        {!ownerOnly && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Owner">
              {(id) => (
                <Select id={id} value={p.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
                  {state.users.filter((u) => u.active).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Who can see it">
              {(id) => (
                <Select id={id} value={p.visibility} onChange={(e) => set({ visibility: e.target.value as Portfolio["visibility"] })}>
                  <option value="everyone">Everyone in the workspace</option>
                  <option value="people">Owner, admins and chosen people</option>
                  <option value="owner">Owner and admins only</option>
                </Select>
              )}
            </Field>
          </div>
        )}
        {!ownerOnly && p.visibility === "people" && (
          <div className="flex flex-wrap gap-1.5">
            {state.users.filter((u) => u.active && u.id !== p.ownerId).map((u) => {
              const on = p.viewerIds.includes(u.id);
              return (
                <button key={u.id} type="button" aria-pressed={on} onClick={() => set({ viewerIds: on ? p.viewerIds.filter((x) => x !== u.id) : [...p.viewerIds, u.id] })} className={cx("h-7 rounded-full border px-2.5 text-[13px]", on ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover")}>
                  {u.name}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Threshold overrides</span>
          {state.reportSettings.allowPortfolioOverrides ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(
                  [
                    ["redLateDays", "Breached after (days late)"],
                    ["blockedDays", "Blocked too long"],
                    ["gateWaitDays", "Gate waiting"],
                    ["kpiTolerance", "KPI tolerance %"],
                  ] as const
                ).map(([k, l]) => (
                  <Field key={k} label={l}>
                    {(id) => <Input id={id} type="number" min={0} value={(p.overrides[k] as number | undefined) ?? ""} placeholder={`${sys[k]} (workspace)`} onChange={(e) => ov(k, e.target.value)} />}
                  </Field>
                ))}
              </div>
              <p className="text-xs text-muted">Leave empty to use the workspace value. Overrides apply to this portfolio&apos;s next reports, never to sent ones.</p>
            </>
          ) : (
            <p className="text-[13px] text-muted">Portfolio overrides are switched off in Rules.</p>
          )}
        </div>
        <FieldError>{err}</FieldError>
      </div>
    </Drawer>
  );
}
