"use client";

import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { AdminPage } from "@/components/admin/shell";
import { PermButton } from "@/components/admin/parts";
import { fmtLimit, fmtMoney, useAdmin } from "@/lib/admin-store";
import { useStore, uid } from "@/lib/store";
import { FEATURE_KEYS, FEATURE_LABEL, LIMIT_KEYS, LIMIT_LABEL, type Plan, type PlanVisibility } from "@/lib/admin-types";
import { Button, ConfirmModal, Drawer, Field, FieldError, Input, Modal, Segmented, Select, Switch, Tag, Textarea, cx, PageHeader } from "@/components/ui";

export default function PlansPage() {
  const { state, actions, can } = useAdmin();
  const { toast } = useStore();
  const cur = state.settings.currency;
  const [edit, setEdit] = useState<Plan | "new" | null>(null);
  const [archive, setArchive] = useState<Plan | null>(null);
  const [del, setDel] = useState<Plan | null>(null);
  // Every plan is listed; inactive ones last, so they can be switched back on.
  const plans = [...state.plans].sort((a, b) => Number(a.archived) - Number(b.archived));
  const count = (id: string) => state.tenants.filter((t) => t.planId === id && t.status !== "Cancelled").length;

  return (
    <AdminPage crumbs={[{ label: "Plans" }]} width="wide" actions={<PermButton perm="plans" variant="primary" onClick={() => setEdit("new")}><Plus size={14} /> New plan</PermButton>}>
      <PageHeader title={<>Plans</>} lead={<>What each plan includes and costs. Prices are in {cur}; payments are handled outside Obelion. Switch a plan off to stop offering it; a plan with tenants can be deactivated but not deleted.</>} />

      <div className="flex flex-col gap-3">
        {plans.map((p) => {
          const n = count(p.id);
          const save = p.monthly ? Math.round((1 - p.yearly / (p.monthly * 12)) * 100) : 0;
          return (
            <article key={p.id} className={cx("grid grid-cols-1 items-start gap-x-6 gap-y-4 rounded-lg border border-line p-5 lg:grid-cols-[240px_1fr_auto]", p.archived && "opacity-70")}>
              {/* Name and price */}
              <div className="flex flex-col gap-1.5 lg:border-r lg:border-line lg:pr-6">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold">{p.name}</h2>
                  {p.archived ? <Tag>Inactive</Tag> : p.visibility !== "Public" ? <Tag tone={p.visibility === "Legacy" ? "orange" : "gray"}>{p.visibility}</Tag> : null}
                </div>
                <p className="text-[13px] leading-snug text-muted">{p.description}</p>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold tabular-nums tracking-tight">{p.monthly ? fmtMoney(p.monthly, cur) : `0 ${cur}`}</span>
                  <span className="text-[13px] text-muted">/ month</span>
                </div>
                <div className="text-xs text-muted">{p.yearly ? <>{fmtMoney(p.yearly, cur)} / year{save > 0 && <span className="text-tone-green"> · saves {save}%</span>}</> : p.monthly ? "No yearly price" : "Free plan"}</div>
              </div>
              {/* Limits and features */}
              <div className="flex min-w-0 flex-col gap-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                  {LIMIT_KEYS.map((k) => (
                    <div key={k} className="min-w-0">
                      <dt className="truncate text-xs text-muted">{LIMIT_LABEL[k]}</dt>
                      <dd className={cx("text-sm font-medium tabular-nums", p.limits[k] === null && "text-tone-green")}>{fmtLimit(p.limits[k], k)}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="flex flex-wrap gap-1.5 border-t border-line pt-3" aria-label="Included features">
                  {FEATURE_KEYS.filter((f) => p.features[f]).map((f) => (
                    <li key={f} className="inline-flex h-[22px] items-center gap-1 rounded bg-tone-green-bg px-2 text-xs font-medium text-tone-green">
                      <Check size={12} />
                      {FEATURE_LABEL[f].label}
                    </li>
                  ))}
                  {!FEATURE_KEYS.some((f) => p.features[f]) && <li className="text-xs text-muted">Core features only</li>}
                </ul>
              </div>
              {/* Tenants and actions */}
              <div className="flex items-center gap-2 lg:flex-col lg:items-end lg:gap-3">
                <span className="flex-1 whitespace-nowrap text-[13px] text-muted lg:flex-none">{n} tenant{n === 1 ? "" : "s"}</span>
                <label className="flex items-center gap-2 text-[13px]">
                  <span className={p.archived ? "text-muted" : undefined}>{p.archived ? "Inactive" : "Active"}</span>
                  <Switch label={`${p.name} active`} checked={!p.archived} disabled={!can("plans")} onChange={(on) => (on ? (actions.restorePlan(p.id), toast(`${p.name} is active · new tenants can be put on it`)) : setArchive(p))} />
                </label>
                <div className="flex items-center gap-1.5">
                  {!p.archived && <PermButton perm="plans" size="sm" onClick={() => setEdit(p)} aria-label={`Edit ${p.name}`}><Pencil size={13} /> Edit</PermButton>}
                  {n === 0 && p.archived && <PermButton perm="plans" size="sm" variant="danger" onClick={() => setDel(p)} aria-label={`Delete ${p.name}`}><Trash2 size={13} /></PermButton>}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <PlanEditor plan={edit} onClose={() => setEdit(null)} />
      <ArchiveModal plan={archive} onClose={() => setArchive(null)} />
      <ConfirmModal open={!!del} danger title={`Delete ${del?.name}?`} body="No tenant uses it. It will be removed for good." confirm="Delete plan" onClose={() => setDel(null)} onConfirm={() => { actions.deletePlan(del!.id); toast(`${del!.name} deleted`); setDel(null); }} />
    </AdminPage>
  );
}

function blankPlan(): Plan {
  return { id: uid("pl"), name: "", description: "", monthly: 0, yearly: 0, limits: { users: 10, projects: 5, clients: 5, releases: 50, backlogItems: 1000, aiCalls: 500, storageGb: 5, portals: 1 }, features: { clientPortal: true, copilot: true, github: false, automations: false, api: false, whiteLabel: false }, visibility: "Hidden", archived: false };
}

function PlanEditor({ plan, onClose }: { plan: Plan | "new" | null; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const [p, setP] = useState<Plan>(blankPlan);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const isNew = plan === "new";
  const orig = plan && plan !== "new" ? plan : null;
  useEffect(() => {
    if (plan) {
      setP(plan === "new" ? blankPlan() : structuredClone(plan));
      setReason("");
      setTried(false);
    }
  }, [plan]);
  const cur = state.settings.currency;
  const tenants = orig ? state.tenants.filter((t) => t.planId === orig.id && t.status !== "Cancelled").length : 0;
  const priceChanged = !!orig && (orig.monthly !== p.monthly || orig.yearly !== p.yearly);
  const nameErr = !p.name.trim() ? "Name the plan" : state.plans.some((x) => x.id !== p.id && x.name.toLowerCase() === p.name.trim().toLowerCase()) ? "Another plan has this name" : null;
  const save = () => {
    setTried(true);
    if (nameErr || (priceChanged && tenants > 0 && !reason.trim())) return;
    actions.savePlan({ ...p, name: p.name.trim() }, reason.trim() || undefined);
    toast(isNew ? `${p.name.trim()} created` : `${p.name.trim()} saved`, { tone: "success" });
    onClose();
  };
  const save12 = p.monthly ? Math.round((1 - p.yearly / (p.monthly * 12)) * 100) : 0;

  return (
    <Drawer open={!!plan} onClose={onClose} title={isNew ? "New plan" : `Edit ${orig?.name}`} footer={<div className="flex w-full justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{isNew ? "Create plan" : "Save plan"}</Button></div>}>
      <div className="flex flex-col gap-5 px-5 py-5">
        <Field label="Name">{(id) => <><Input id={id} autoFocus={isNew} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /><FieldError>{tried && nameErr}</FieldError></>}</Field>
        <Field label="Description" hint="One line shown on the plan card">{(id) => <Input id={id} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} />}</Field>
        <Field label="Visibility" hint="Public plans can be offered to anyone; hidden ones only by admins; legacy ones stay for existing tenants">
          {() => <Segmented<PlanVisibility> label="Visibility" value={p.visibility} onChange={(v) => setP({ ...p, visibility: v })} options={[{ id: "Public", label: "Public" }, { id: "Hidden", label: "Hidden" }, { id: "Legacy", label: "Legacy" }]} />}
        </Field>

        <div className="h-px bg-line" />
        <div className="grid grid-cols-2 gap-4">
          <Field label={`Monthly price (${cur})`} hint="0 = free">{(id) => <Input id={id} type="number" min={0} value={p.monthly} onChange={(e) => setP({ ...p, monthly: Math.max(0, Number(e.target.value) || 0) })} />}</Field>
          <Field label={`Yearly price (${cur})`} hint={p.monthly && p.yearly ? (save12 > 0 ? `Saves ${save12}% vs monthly` : save12 < 0 ? "Costs more than 12 months" : "Same as 12 months") : undefined}>{(id) => <Input id={id} type="number" min={0} value={p.yearly} onChange={(e) => setP({ ...p, yearly: Math.max(0, Number(e.target.value) || 0) })} />}</Field>
        </div>
        {priceChanged && tenants > 0 && (
          <Field label="Reason for the price change" hint={`${tenants} tenant${tenants === 1 ? "" : "s"} on this plan; kept in the audit log`}>
            {(id) => <><Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-[56px]" /><FieldError>{tried && !reason.trim() && "Add a reason"}</FieldError></>}
          </Field>
        )}

        <div className="h-px bg-line" />
        <fieldset className="flex flex-col">
          <legend className="mb-2 text-[13px] font-medium">Limits</legend>
          {LIMIT_KEYS.map((k) => (
            <div key={k} className="flex items-center gap-3 border-b border-line py-2 last:border-0">
              <span className="flex-1 text-[13px]">{LIMIT_LABEL[k]}</span>
              {p.limits[k] !== null && <Input type="number" min={0} aria-label={LIMIT_LABEL[k]} value={p.limits[k] ?? 0} onChange={(e) => setP({ ...p, limits: { ...p.limits, [k]: Math.max(0, Number(e.target.value) || 0) } })} className="w-28" />}
              <label className="flex w-28 items-center justify-end gap-2 text-[13px] text-muted">
                Unlimited
                <Switch checked={p.limits[k] === null} label={`${LIMIT_LABEL[k]} unlimited`} onChange={(v) => setP({ ...p, limits: { ...p.limits, [k]: v ? null : (orig?.limits[k] ?? 10) || 10 } })} />
              </label>
            </div>
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-1">
          <legend className="mb-2 text-[13px] font-medium">Features</legend>
          {FEATURE_KEYS.map((f) => (
            <label key={f} className="flex cursor-pointer items-start gap-2.5 rounded px-1 py-1.5 hover:bg-hover">
              <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={p.features[f]} onChange={(e) => setP({ ...p, features: { ...p.features, [f]: e.target.checked } })} />
              <span><span className="block text-[13px] font-medium">{FEATURE_LABEL[f].label}</span><span className="block text-xs text-muted">{FEATURE_LABEL[f].hint}</span></span>
            </label>
          ))}
        </fieldset>
        {!isNew && tenants > 0 && <p className="rounded-md bg-side px-3 py-2 text-xs text-muted">Changes apply now to the {tenants} tenant{tenants === 1 ? "" : "s"} on this plan, except where a tenant has its own custom limits.</p>}
      </div>
    </Drawer>
  );
}

function ArchiveModal({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const n = plan ? state.tenants.filter((t) => t.planId === plan.id && t.status !== "Cancelled").length : 0;
  const others = state.plans.filter((p) => !p.archived && p.id !== plan?.id);
  const [to, setTo] = useState<string>("keep");
  useEffect(() => setTo("keep"), [plan]);
  return (
    <Modal open={!!plan} onClose={onClose} title={`Deactivate ${plan?.name}?`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { actions.archivePlan(plan!.id, to === "keep" ? null : to); toast(`${plan!.name} is inactive`); onClose(); }}>Deactivate plan</Button></>}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">Inactive plans can&apos;t be chosen for new tenants. You can switch it back on any time.{n === 0 ? " No tenant uses it." : ` ${n} tenant${n === 1 ? "" : "s"} use it.`}</p>
        {n > 0 && (
          <Field label="Tenants on this plan">
            {(id) => (
              <Select id={id} value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="keep">Keep them on {plan?.name} (legacy)</option>
                {others.map((p) => <option key={p.id} value={p.id}>Move them to {p.name}</option>)}
              </Select>
            )}
          </Field>
        )}
      </div>
    </Modal>
  );
}
