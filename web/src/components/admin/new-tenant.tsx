"use client";

import { notePassword } from "@/lib/remote";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { fmtLimit, fmtMoney, slugify, useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import { LIMIT_KEYS, LIMIT_LABEL } from "@/lib/admin-types";
import { Button, Drawer, Field, FieldError, Input, Segmented, Select, Switch } from "../ui";

export function NewTenantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions } = useAdmin();
  const { toast } = useStore();
  const router = useRouter();
  const plansOpen = state.plans.filter((p) => !p.archived);
  const blank = { name: "", slug: "", slugEdited: false, ownerName: "", ownerEmail: "", ownerPassword: "", planId: state.settings.defaultPlanId, trial: true, cycle: "Yearly" as "Monthly" | "Yearly", billingRef: "" };
  const [f, setF] = useState(blank);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setF(blank);
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const slug = f.slugEdited ? f.slug : slugify(f.name);
  const taken = state.tenants.some((t) => t.slug === slug);
  const errs = {
    name: !f.name.trim() ? "Enter the company name" : null,
    slug: !slug ? "Choose a subdomain" : !/^[a-z0-9-]{3,24}$/.test(slug) ? "3–24 characters: lowercase letters, numbers and dashes" : taken ? "That subdomain is taken" : null,
    ownerName: !f.ownerName.trim() ? "Enter the Company Admin's name" : null,
    ownerPassword: f.ownerPassword.length < 8 ? "At least 8 characters" : null,
    ownerEmail: !/^\S+@\S+\.\S+$/.test(f.ownerEmail.trim()) ? "Enter a valid email" : state.users.some((u) => u.email.toLowerCase() === f.ownerEmail.trim().toLowerCase()) ? "This email already belongs to a member of another tenant" : null,
  };
  const plan = state.plans.find((p) => p.id === f.planId)!;

  const create = () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) return;
    notePassword(f.ownerEmail.trim(), f.ownerPassword);
    const id = actions.createTenant({ name: f.name.trim(), slug, ownerName: f.ownerName.trim(), ownerEmail: f.ownerEmail.trim(), planId: f.planId, trial: f.trial, cycle: f.cycle, billingRef: f.billingRef.trim() });
    toast(`${f.name.trim()} created · ${f.ownerName.trim()} can sign in now`, { tone: "success" });
    onClose();
    router.push(`/admin/tenants/${id}`);
  };
  const err = (k: keyof typeof errs) => tried && errs[k];

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="New tenant"
      footer={
        <div className="flex w-full items-center gap-2">
          <span className="flex flex-1 items-center gap-1.5 text-xs text-muted"><Mail size={13} /> The Company Admin signs in with this email and password.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={create}>Create tenant</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5 px-5 py-5">
        <Field label="Company name">{(id) => <><Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Gulf Health Network" /><FieldError>{err("name")}</FieldError></>}</Field>
        <Field label="Subdomain" hint="Where the workspace lives. Can't be changed by the tenant.">
          {(id) => (
            <>
              <div className="flex items-center">
                <Input id={id} value={slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase(), slugEdited: true })} className="rounded-r-none" />
                <span className="flex h-8 items-center rounded-r-md border border-l-0 border-line bg-side px-2.5 text-[13px] text-muted">.pmo.obelion.ai</span>
              </div>
              <FieldError>{err("slug")}</FieldError>
            </>
          )}
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Company Admin name">{(id) => <><Input id={id} value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} /><FieldError>{err("ownerName")}</FieldError></>}</Field>
          <Field label="Company Admin email">{(id) => <><Input id={id} type="email" value={f.ownerEmail} onChange={(e) => setF({ ...f, ownerEmail: e.target.value })} placeholder="name@company.com" /><FieldError>{err("ownerEmail")}</FieldError></>}</Field>
          <Field label="Password">{(id) => <><Input id={id} type="text" autoComplete="new-password" value={f.ownerPassword} onChange={(e) => setF({ ...f, ownerPassword: e.target.value })} /><FieldError>{err("ownerPassword")}</FieldError></>}</Field>
        </div>

        <div className="h-px bg-line" />
        <Field label="Plan">
          {(id) => (
            <Select id={id} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>
              {plansOpen.map((p) => <option key={p.id} value={p.id}>{p.name} · {fmtMoney(p.monthly, state.settings.currency)}{p.monthly ? " / month" : ""}{p.visibility !== "Public" ? ` (${p.visibility.toLowerCase()})` : ""}</option>)}
            </Select>
          )}
        </Field>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-side px-3 py-2.5 text-[13px]">
          {LIMIT_KEYS.map((k) => (
            <li key={k} className="flex justify-between gap-2"><span className="text-muted">{LIMIT_LABEL[k]}</span><span className="tabular-nums">{fmtLimit(plan.limits[k], k)}</span></li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-medium">Start with a free trial</div>
            <div className="text-xs text-muted">{state.settings.trialDays} days, then you activate it</div>
          </div>
          <Switch checked={f.trial} onChange={(v) => setF({ ...f, trial: v })} label="Start with a free trial" />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] font-medium">Billing cycle</span>
          <Segmented label="Billing cycle" value={f.cycle} onChange={(v) => setF({ ...f, cycle: v })} options={[{ id: "Monthly", label: "Monthly" }, { id: "Yearly", label: "Yearly" }]} />
        </div>
        <Field label="Billing reference" optional hint="Contract, PO or invoice number. Payments are handled outside Obelion.">
          {(id) => <Input id={id} value={f.billingRef} onChange={(e) => setF({ ...f, billingRef: e.target.value })} placeholder="e.g. PO 45021" />}
        </Field>
      </div>
    </Drawer>
  );
}
