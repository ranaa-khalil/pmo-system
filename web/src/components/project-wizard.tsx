"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, GitBranch } from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { formatDate, toISO } from "@/lib/dates";
import { byId } from "@/lib/selectors";
import { ITEM_PHASES, RACI_DUTY, RACI_ROLES, type ItemPhase, type RaciRole, type Resource, type Tone } from "@/lib/types";
import { Button, cx, DateInput, Field, FieldError, Input, Modal, ProjectIcon, Select, Switch, Textarea, TONE } from "./ui";

const STEPS = ["Basics", "Team & roles", "GitHub & resources", "Review"] as const;
const TONES: Tone[] = ["purple", "blue", "green", "orange", "pink", "yellow"];

export function ProjectWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, actions } = useStore();
  const me = useMe();
  const router = useRouter();
  const in90 = () => {
    const d = new Date();
    d.setDate(d.getDate() + 90);
    return toISO(d);
  };
  const blank = () => ({
    name: "",
    clientId: state.clients[0]?.id ?? "",
    newClient: "",
    description: "",
    tone: "blue" as Tone,
    startVersion: "1.0.0",
    targetDate: in90(),
    leadId: me.id,
    roles: Object.fromEntries(RACI_ROLES.map((r) => [r, r === "Product Manager" ? me.id : null])) as Record<RaciRole, string | null>,
    gh: { connected: false, repo: "", board: "", prefix: "", exportPhase: "Development" as ItemPhase | null, labels: "pmo", includeAcceptance: true },
    brief: "",
    docs: "",
    figma: "",
  });
  const [step, setStep] = useState(0);
  const [f, setF] = useState(blank);

  useEffect(() => {
    if (open) {
      setStep(0);
      setF(blank());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const prefix = f.gh.prefix || f.name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 4) || "PRJ";
  const sod = f.roles["Tech Lead"] && (["QA Lead", "DevOps Lead"] as RaciRole[]).filter((r) => f.roles[r] === f.roles["Tech Lead"]);
  const [tried, setTried] = useState(false);
  const errors = {
    name: f.name.trim().length < 2 ? "Give the project a name (at least 2 characters)" : state.projects.some((p) => p.name.toLowerCase() === f.name.trim().toLowerCase()) ? "A project with this name already exists" : null,
    client: f.clientId === "__new" && f.newClient.trim().length < 2 ? "Name the new client" : null,
    version: !/^\d+\.\d+\.\d+$/.test(f.startVersion) ? "Use three numbers, like 1.0.0" : null,
    repo: f.gh.connected && !/^[\w.-]+\/[\w.-]+$/.test(f.gh.repo) ? "Use owner/repository, like opex/student-portal" : null,
  };
  const missing = step === 0 ? [errors.name, errors.client, errors.version].filter(Boolean) : step === 2 ? [errors.repo].filter(Boolean) : [];
  const valid = [
    !errors.name && !errors.client && !errors.version,
    true,
    !errors.repo,
    true,
  ];

  const create = () => {
    let clientId = f.clientId;
    if (clientId === "__new") clientId = actions.addClient({ name: f.newClient.trim(), contactName: "", contactEmail: "", industry: "", accountManagerId: me.id });
    const resources: Resource[] = [
      f.brief && { id: `r-${Date.now()}-1`, kind: "Brief" as const, label: "Project brief", url: f.brief },
      f.docs && { id: `r-${Date.now()}-2`, kind: "Docs" as const, label: "Requirements", url: f.docs },
      f.figma && { id: `r-${Date.now()}-3`, kind: "Figma" as const, label: "Designs", url: f.figma },
    ].filter(Boolean) as Resource[];
    const id = actions.createProject({
      name: f.name.trim(),
      clientId,
      description: f.description.trim(),
      startVersion: f.startVersion,
      targetDate: f.targetDate,
      leadId: f.leadId,
      roles: f.roles,
      tone: f.tone,
      resources,
      github: { ...f.gh, prefix, board: f.gh.board || (f.gh.connected ? `${prefix} Delivery` : ""), lastSync: f.gh.connected ? new Date().toISOString() : null },
    });
    onClose();
    router.push(`/projects/${id}`);
  };

  const users = state.users.filter((u) => u.active);

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="New project"
      footer={
        <>
          <span className={cx("mr-auto text-xs", tried && missing.length ? "text-tone-red" : "text-muted")}>
            {tried && missing.length ? missing[0] : `Step ${step + 1} of ${STEPS.length}`}
          </span>
          {step > 0 && <Button onClick={() => { setTried(false); setStep(step - 1); }}>Back</Button>}
          {step < STEPS.length - 1 ? (
            <Button
              variant="primary"
              onClick={() => {
                if (!valid[step]) {
                  setTried(true);
                  return;
                }
                setTried(false);
                setStep(step + 1);
              }}
            >
              Continue
            </Button>
          ) : (
            <Button variant="primary" onClick={create}>
              Create project
            </Button>
          )}
        </>
      }
    >
      <ol className="grid grid-cols-4 gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined}>
            <button type="button" disabled={i > step && !valid.slice(0, i).every(Boolean)} onClick={() => setStep(i)} className="flex w-full flex-col gap-1.5 text-left disabled:cursor-not-allowed">
              <span className="h-1 overflow-hidden rounded-full bg-tone-gray-bg">
                <span className={cx("block h-full rounded-full bg-accent transition-[width] duration-300 ease-out")} style={{ width: i <= step ? "100%" : "0%" }} />
              </span>
              <span className={cx("flex items-center gap-1 text-xs", i === step ? "font-medium text-text" : "text-muted")}>
                {i < step && <Check size={12} className="text-tone-green" />}
                {s}
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div key={step} className="anim-enter flex flex-col gap-4">
        {step === 0 && (
          <>
            <div className="flex items-end gap-3">
              <ProjectIcon letter={f.name.trim()[0]?.toUpperCase() || "P"} tone={f.tone} size={40} />
              <div className="flex-1">
                <Field label="Project name">
                  {(id) => (
                    <>
                      <Input id={id} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Student Portal" aria-invalid={!!((tried || f.name) && errors.name && f.name.length !== 1)} />
                      <FieldError>{(tried || f.name.length > 1) && errors.name}</FieldError>
                    </>
                  )}
                </Field>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-muted">Colour</span>
              {TONES.map((t) => (
                <button key={t} type="button" aria-label={t} aria-pressed={f.tone === t} onClick={() => setF({ ...f, tone: t })} className={cx("press size-6 rounded-md", TONE[t], f.tone === t && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Client">
                {(id) => (
                  <Select id={id} value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}>
                    {state.clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__new">+ New client…</option>
                  </Select>
                )}
              </Field>
              {f.clientId === "__new" ? (
                <Field label="New client name">{(id) => <><Input id={id} value={f.newClient} onChange={(e) => setF({ ...f, newClient: e.target.value })} placeholder="Organisation name" /><FieldError>{tried && errors.client}</FieldError></>}</Field>
              ) : (
                <div className="hidden sm:block" />
              )}
              <Field label="First version" hint="Releases number up from here: 1.1.0, 1.0.1, 2.0.0">{(id) => <><Input id={id} value={f.startVersion} onChange={(e) => setF({ ...f, startVersion: e.target.value })} /><FieldError>{errors.version}</FieldError></>}</Field>
              <Field label="First release target">{() => <DateInput label="First release target" value={f.targetDate} onChange={(v) => setF({ ...f, targetDate: v })} />}</Field>
            </div>
            <Field label="One-line description" optional>
              {(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What it is and who it's for" className="min-h-[60px]" />}
            </Field>
          </>
        )}

        {step === 1 && (
          <>
            <Field label="Project lead">
              {(id) => (
                <Select id={id} value={f.leadId} onChange={(e) => setF({ ...f, leadId: e.target.value })}>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.title}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div>
              <div className="mb-2 text-[13px] font-medium">Gate roles</div>
              <p className="mb-3 text-xs text-muted">Each role signs off one step of the release lifecycle. You can leave some empty and fill them later.</p>
              <div className="flex flex-col divide-y divide-line rounded-lg border border-line">
                {RACI_ROLES.map((r) => (
                  <div key={r} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <div className="min-w-[180px] flex-1">
                      <div className="text-sm font-medium">{r}</div>
                      <div className="text-xs text-muted">{RACI_DUTY[r]}</div>
                    </div>
                    <Select aria-label={r} value={f.roles[r] ?? ""} onChange={(e) => setF({ ...f, roles: { ...f.roles, [r]: e.target.value || null } })} className="h-7 w-48 text-[13px]">
                      <option value="">Assign later</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
            </div>
            {sod && sod.length > 0 && (
              <div className="anim-enter flex items-start gap-2 rounded-md bg-tone-orange-bg px-3 py-2.5 text-[13px] text-tone-orange">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                The Tech Lead would also approve as {sod.join(" and ")}, signing off their own work. Pick someone else if you can.
              </div>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <div className="rounded-lg border border-line p-4">
              <div className="flex items-start gap-3">
                <GitBranch size={18} className="mt-0.5 text-muted" />
                <div className="flex-1">
                  <div className="text-sm font-medium">Connect a GitHub repository</div>
                  <p className="text-xs text-muted">Obelion stays the PMO layer. Engineers keep working in GitHub; items that reach your chosen phase become GitHub issues, and their status syncs back.</p>
                </div>
                <Switch checked={f.gh.connected} onChange={(v) => setF({ ...f, gh: { ...f.gh, connected: v } })} label="Connect GitHub" />
              </div>
              {f.gh.connected && (
                <div className="anim-enter mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Repository" hint={state.integrations.github.connected ? `Connected as ${state.integrations.github.account}` : "Connect GitHub in Settings → Integrations first"}>
                    {(id) => <><Input id={id} value={f.gh.repo} onChange={(e) => setF({ ...f, gh: { ...f.gh, repo: e.target.value.trim() } })} placeholder={`${state.integrations.github.account || "owner"}/repository`} /><FieldError>{(tried || f.gh.repo.length > 2) && errors.repo}</FieldError></>}
                  </Field>
                  <Field label="Project board" optional>{(id) => <Input id={id} value={f.gh.board} onChange={(e) => setF({ ...f, gh: { ...f.gh, board: e.target.value } })} placeholder={`${prefix} Delivery`} />}</Field>
                  <Field label="Create issues when an item reaches">
                    {(id) => (
                      <Select id={id} value={f.gh.exportPhase ?? ""} onChange={(e) => setF({ ...f, gh: { ...f.gh, exportPhase: (e.target.value || null) as ItemPhase | null } })}>
                        <option value="">Only when I export manually</option>
                        {ITEM_PHASES.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="Issue code prefix">{(id) => <Input id={id} value={f.gh.prefix} onChange={(e) => setF({ ...f, gh: { ...f.gh, prefix: e.target.value.toUpperCase() } })} placeholder={prefix} />}</Field>
                </div>
              )}
            </div>
            <div>
              <div className="mb-2 text-[13px] font-medium">Project resources <span className="font-normal text-faint">optional</span></div>
              <p className="mb-3 text-xs text-muted">Shown on the project overview so anyone can find the brief, requirements and designs.</p>
              <div className="grid gap-3">
                <Input aria-label="Brief link" value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} placeholder="Brief or proposal link" />
                <Input aria-label="Requirements link" value={f.docs} onChange={(e) => setF({ ...f, docs: e.target.value })} placeholder="Requirements / BRD link" />
                <Input aria-label="Figma link" value={f.figma} onChange={(e) => setF({ ...f, figma: e.target.value })} placeholder="Figma link" />
              </div>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-3">
              <ProjectIcon letter={f.name.trim()[0]?.toUpperCase() || "P"} tone={f.tone} size={36} />
              <div>
                <div className="text-base font-semibold">{f.name}</div>
                <div className="text-muted">{f.clientId === "__new" ? f.newClient : byId(state.clients, f.clientId)?.name}</div>
              </div>
            </div>
            <ul className="flex flex-col gap-1.5 rounded-lg bg-callout px-4 py-3">
              <li>First release v{f.startVersion}, target {formatDate(f.targetDate)}, starting in Planning.</li>
              <li>Lead: {byId(state.users, f.leadId)?.name}. {RACI_ROLES.filter((r) => f.roles[r]).length} of {RACI_ROLES.length} gate roles assigned.</li>
              <li>{f.gh.connected ? `GitHub ${f.gh.repo}; issues created at ${f.gh.exportPhase ?? "manual export"}.` : "No GitHub repository yet. You can connect one later in the project's Setup tab."}</li>
              <li>{[f.brief, f.docs, f.figma].filter(Boolean).length} resource links.</li>
            </ul>
            <p className="text-xs text-muted">Next you'll land on the project. Add the vision and goals in Strategy, then backlog items.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
