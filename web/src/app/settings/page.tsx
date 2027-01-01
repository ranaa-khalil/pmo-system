"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Lock, Blocks, Bot, Building, GitBranch, MessageSquare, Monitor, Moon, Palette, PenTool, Play, Sparkles, Sun, Trash2, Workflow, Zap } from "lucide-react";
import { Page } from "@/components/shell";
import { Button, ConfirmButton, cx, EmptyState, Field, IconButton, Input, PageHeader, Progress, ProjectIcon, SectionTitle, Select, StatusTag, Switch, Tabs, Tag, Textarea } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { useTheme, type ThemePref } from "@/lib/theme";
import { can } from "@/lib/selectors";
import { formatDateTime } from "@/lib/dates";
import { GATE_KEEPER, ITEM_PHASES, ITEM_TYPES, RELEASE_PHASES, RULE_ACTIONS, RULE_TARGETS, RULE_TRIGGERS, type Rule } from "@/lib/types";

const TABS = ["workspace", "integrations", "automations", "lifecycle", "appearance"] as const;
type TabId = (typeof TABS)[number];

function SettingsView() {
  const search = useSearchParams();
  const router = useRouter();
  const raw = search.get("tab");
  const tab: TabId = (TABS as readonly string[]).includes(raw ?? "") ? (raw as TabId) : "workspace";
  useEffect(() => {
    if (raw === "reports") router.replace("/reports?tab=settings");
  }, [raw, router]);
  const me = useMe();
  const { fullState: fullStateForPerms } = useStore();
  if (!can(fullStateForPerms, me.id, "settings")) {
    return (
      <Page crumbs={[{ label: "Settings" }]}>
        <EmptyState icon={<Lock size={22} />} title="Only workspace admins can change settings" body="Ask your workspace owner or admin. Your own details are on your Profile." action={<Link href="/profile"><Button variant="secondary">Go to Profile</Button></Link>} />
      </Page>
    );
  }
  return (
    <Page crumbs={[{ label: "Settings" }]}>
      <PageHeader title="Settings" lead="Workspace, integrations, automations and how the app looks. Your own details are on your Profile." />
      <Tabs<TabId>
        label="Settings sections"
        value={tab}
        onChange={(t) => router.replace(t === "workspace" ? "/settings" : `/settings?tab=${t}`, { scroll: false })}
        tabs={[
          { id: "workspace", label: "Workspace", icon: <Building size={15} /> },
          { id: "integrations", label: "Integrations", icon: <Blocks size={15} /> },
          { id: "automations", label: "Automations", icon: <Zap size={15} /> },
          { id: "lifecycle", label: "Lifecycle", icon: <Workflow size={15} /> },
          { id: "appearance", label: "Appearance", icon: <Palette size={15} /> },
        ]}
        className="-mb-3"
      />
      <div key={tab} className="anim-enter">
        {tab === "workspace" && <Workspace />}
        {tab === "integrations" && <Integrations />}
        {tab === "automations" && <Automations />}
        {tab === "lifecycle" && <Lifecycle />}
        {tab === "appearance" && <Appearance />}
      </div>
    </Page>
  );
}

function Workspace() {
  const { state, actions } = useStore();
  const me = useMe();
  const [name, setName] = useState(state.workspace.name);
  useEffect(() => {
    setName(state.workspace.name);
  }, [state.workspace.name]);
  const usage = [
    ["Members", state.users.filter((u) => u.active).length, 25],
    ["Projects", state.projects.length, 50],
    ["Clients", state.clients.length, 50],
    ["Client portals", state.clients.filter((c) => c.portal.enabled).length, 20],
    ["AI calls this month", state.integrations.ai.used, state.integrations.ai.limit],
  ] as const;
  return (
    <div className="flex max-w-3xl flex-col gap-9">
      <section className="flex flex-col gap-4">
        <SectionTitle>Organisation</SectionTitle>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Workspace name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} className="w-72" />}</Field>
          <Button disabled={name === state.workspace.name || !name.trim()} onClick={() => actions.updateWorkspace({ name: name.trim() })}>Save</Button>
        </div>
        <p className="text-[13px] text-muted">Members and their roles are managed on the <Link href="/team" className="text-link hover:underline">Team</Link> page.</p>
      </section>
      <section className="flex flex-col gap-4">
        <SectionTitle right={<Tag tone="purple">Enterprise</Tag>}>Plan and usage</SectionTitle>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {usage.map(([label, used, limit]) => (
            <li key={label} className="flex flex-col gap-1.5 rounded-lg border border-line px-4 py-3">
              <div className="flex justify-between text-[13px]"><span className="text-muted">{label}</span><span className="tabular-nums">{used.toLocaleString()} / {limit.toLocaleString()}</span></div>
              <Progress value={used / limit} tone={used / limit > 0.8 ? "orange" : "blue"} label={label} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Integrations() {
  const { state, actions, toast } = useStore();
  const it = state.integrations;
  const [account, setAccount] = useState(it.github.account || "");
  const [channel, setChannel] = useState(it.slack.channel || "#pmo");
  const [team, setTeam] = useState(it.figma.team || "");

  const Card = ({ icon, name, desc, connected, children }: { icon: React.ReactNode; name: string; desc: string; connected: boolean; children: React.ReactNode }) => (
    <section className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 items-center justify-center rounded-lg bg-side">{icon}</span>
        <div className="flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold">{name}{connected ? <Tag tone="green">Connected</Tag> : <Tag tone="gray">Not connected</Tag>}</div>
          <p className="text-[13px] text-muted">{desc}</p>
        </div>
      </div>
      {children}
    </section>
  );

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <p className="text-[13px] text-muted">Connect once here; each project then chooses its own repository, board or channel in its Setup tab.</p>
      <Card icon={<GitBranch size={18} />} name="GitHub" desc="Engineers keep working in GitHub. Items become issues at the phase each project chooses, and status syncs back." connected={it.github.connected}>
        {it.github.connected ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-muted">Organisation</span><code className="rounded bg-side px-1.5">{it.github.account}</code>
              <span className="flex-1" />
              <ConfirmButton size="sm" variant="ghost" danger title="Disconnect GitHub?" body="Every project stops syncing issues until you reconnect. Repositories and issue numbers aren't touched." confirm="Disconnect" onConfirm={() => actions.setIntegration("github", { connected: false })}>Disconnect</ConfirmButton>
            </div>
            <ul className="divide-y divide-line rounded-lg border border-line text-[13px]">
              {state.projects.map((p) => (
                <li key={p.id} className="flex items-center gap-2.5 px-3 py-2">
                  <ProjectIcon letter={p.letter} tone={p.tone} />
                  <span className="w-44 truncate">{p.name}</span>
                  {p.github.connected ? <><code className="flex-1 truncate text-muted">{p.github.repo}</code><span className="text-xs text-muted">{p.github.lastSync ? `synced ${formatDateTime(p.github.lastSync)}` : ""}</span></> : <span className="flex-1 text-muted">No repository</span>}
                  <Link href={`/projects/${p.id}?tab=setup`} className="text-link hover:underline">{p.github.connected ? "Configure" : "Connect"}</Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); actions.setIntegration("github", { connected: true, account }); toast(`Connected to GitHub ${account}`, { tone: "success" }); }}>
            <Field label="Organisation or user">{(id) => <Input id={id} value={account} onChange={(e) => setAccount(e.target.value)} placeholder="your-org" className="w-56" />}</Field>
            <Button type="submit" variant="primary" disabled={!account.trim()}>Connect GitHub</Button>
          </form>
        )}
      </Card>

      <Card icon={<MessageSquare size={18} />} name="Slack" desc="Posts the daily PMO digest — items by status, open RAID, releases shipped — and gate requests to a channel." connected={it.slack.connected}>
        {it.slack.connected ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-muted">Posting to</span><code className="rounded bg-side px-1.5">{it.slack.channel}</code>
            <span className="flex-1" />
            <Button size="sm" onClick={() => toast(`Digest sent to ${it.slack.channel}`)}><Play size={12} /> Send digest now</Button>
            <ConfirmButton size="sm" variant="ghost" danger title="Disconnect Slack?" body="Digests and gate alerts stop posting to Slack." confirm="Disconnect" onConfirm={() => actions.setIntegration("slack", { connected: false })}>Disconnect</ConfirmButton>
          </div>
        ) : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); actions.setIntegration("slack", { connected: true, channel }); toast(`Slack connected · ${channel}`, { tone: "success" }); }}>
            <Field label="Channel">{(id) => <Input id={id} value={channel} onChange={(e) => setChannel(e.target.value)} className="w-56" />}</Field>
            <Button type="submit" variant="primary">Connect Slack</Button>
          </form>
        )}
      </Card>

      <Card icon={<PenTool size={18} />} name="Figma" desc="Shows design files under each project's Resources and keeps links from going stale." connected={it.figma.connected}>
        {it.figma.connected ? (
          <div className="flex items-center gap-2 text-[13px]"><span className="text-muted">Team</span><code className="rounded bg-side px-1.5">{it.figma.team}</code><span className="flex-1" /><ConfirmButton size="sm" variant="ghost" danger title="Disconnect Figma?" body="Design links stay, but previews stop loading." confirm="Disconnect" onConfirm={() => actions.setIntegration("figma", { connected: false })}>Disconnect</ConfirmButton></div>
        ) : (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); actions.setIntegration("figma", { connected: true, team }); toast("Figma connected", { tone: "success" }); }}>
            <Field label="Figma team">{(id) => <Input id={id} value={team} onChange={(e) => setTeam(e.target.value)} placeholder="Team name" className="w-56" />}</Field>
            <Button type="submit" variant="primary" disabled={!team.trim()}>Connect Figma</Button>
          </form>
        )}
      </Card>

      <Card icon={<Sparkles size={18} />} name="AI" desc="Powers Copilot, quick capture and drafting. Nothing is written without a person confirming it." connected={it.ai.connected}>
        <div className="flex flex-col gap-2 text-[13px]">
          <div className="flex items-center gap-2"><span className="text-muted">Model</span><code className="rounded bg-side px-1.5">{it.ai.model}</code><span className="flex-1" /><span className="tabular-nums">{it.ai.used.toLocaleString()} of {it.ai.limit.toLocaleString()} calls this month</span></div>
          <Progress value={it.ai.used / it.ai.limit} tone={it.ai.used / it.ai.limit > 0.8 ? "orange" : "purple"} label="AI usage" />
          <p className="text-xs text-muted">The same counter shows in Copilot, so nobody runs out without warning.</p>
        </div>
      </Card>
    </div>
  );
}

function Automations() {
  const { state, actions, toast } = useStore();
  const [rule, setRule] = useState<Omit<Rule, "id" | "enabled">>({ trigger: RULE_TRIGGERS[0], action: RULE_ACTIONS[0], target: RULE_TARGETS[0] });
  const [words, setWords] = useState("");
  const parse = () => {
    const t = words.toLowerCase();
    const trigger = RULE_TRIGGERS.find((x) => t.includes(x.split(" ")[1]!.toLowerCase())) ?? (/approv|gate|wait/.test(t) ? "Approval waits more than 2 days" : /block/.test(t) ? "Item enters Blocked" : /overdue|late/.test(t) ? "Task goes overdue" : /kpi/.test(t) ? "KPI falls off target" : /back/.test(t) ? "Item sent back a phase" : "Release advances a phase");
    const action = /task|follow/.test(t) ? "Create a follow-up task" : /brief|digest/.test(t) ? "Flag in the daily briefing" : "Notify a role";
    const target = /admin/.test(t) ? "Company Admin" : /owner|assignee/.test(t) ? "Item owner" : /pm|project manager|manager/.test(t) ? "Project Manager" : "Gate owner";
    setRule({ trigger, action, target });
    actions.useAi(1);
  };
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="flex flex-col gap-3">
        <SectionTitle hint="Watches the backlog around the clock" right={<Button size="sm" onClick={() => toast("Sweep done · 0 new actions")}><Play size={12} /> Scan now</Button>}>Officer rules</SectionTitle>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {state.rules.map((r) => (
            <li key={r.id} className="group flex items-center gap-3 px-4 py-3">
              <Bot size={16} className="text-muted" />
              <div className="flex-1 text-sm">
                When <strong className="font-medium">{r.trigger.toLowerCase()}</strong>, {r.action.toLowerCase()} → <strong className="font-medium">{r.target.toLowerCase()}</strong>
              </div>
              <IconButton label="Delete rule" className="size-7 opacity-0 group-hover:opacity-100" onClick={() => actions.deleteRule(r.id)}><Trash2 size={14} /></IconButton>
              <Switch checked={r.enabled} onChange={(v) => actions.updateRule(r.id, { enabled: v })} label="Rule on" />
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">New rules start switched off, so nothing runs until someone decides it should. Digest: nightly 23:00, weekly Friday 23:05.</p>
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle>New rule</SectionTitle>
        <div className="flex flex-col gap-3 rounded-lg border border-line p-4">
          <div className="flex gap-2">
            <Textarea value={words} onChange={(e) => setWords(e.target.value)} placeholder="Describe it: “When an approval sits for 2 days, notify the gate owner”" className="min-h-[44px]" />
            <Button onClick={parse} disabled={!words.trim()} className="self-start"><Sparkles size={13} /> Draft</Button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="When">{(id) => <Select id={id} value={rule.trigger} onChange={(e) => setRule({ ...rule, trigger: e.target.value as Rule["trigger"] })}>{RULE_TRIGGERS.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
            <Field label="Then">{(id) => <Select id={id} value={rule.action} onChange={(e) => setRule({ ...rule, action: e.target.value as Rule["action"] })}>{RULE_ACTIONS.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
            <Field label="For">{(id) => <Select id={id} value={rule.target} onChange={(e) => setRule({ ...rule, target: e.target.value as Rule["target"] })}>{RULE_TARGETS.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          </div>
          <Button variant="primary" className="self-start" onClick={() => { actions.addRule({ ...rule, enabled: false }); setWords(""); }}>Create rule</Button>
        </div>
      </section>
    </div>
  );
}

function Lifecycle() {
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section className="flex flex-col gap-3">
        <SectionTitle hint="Each backlog item walks these on its own">Item phases</SectionTitle>
        <ol className="flex flex-wrap items-center gap-1.5 text-sm">
          {ITEM_PHASES.map((p, i) => <li key={p} className="flex items-center gap-1.5"><StatusTag status={p} />{i < ITEM_PHASES.length - 1 && <span className="text-faint">→</span>}</li>)}
        </ol>
        <p className="text-[13px] text-muted">From Testing, an item can be sent back to Development with a reason. Once an item is Ready for UAT, its release drives what happens next.</p>
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle hint="The V-cycle every release walks">Release phases and gate-keepers</SectionTitle>
        <ol className="divide-y divide-line rounded-lg border border-line">
          {RELEASE_PHASES.map((p, i) => (
            <li key={p} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span className="w-5 text-xs tabular-nums text-muted">{i + 1}</span>
              <span className="w-32 font-medium">{p}</span>
              <span className="flex-1 text-[13px] text-muted">{GATE_KEEPER[p] ? `${GATE_KEEPER[p]} approves leaving it` : "Final phase: monitoring and measurement"}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle>Item types</SectionTitle>
        <div className="flex flex-wrap gap-2">{ITEM_TYPES.map((t) => <StatusTag key={t} status={t} />)}</div>
        <p className="text-[13px] text-muted">Epics contain features and stories; bugs and chores stand alone.</p>
      </section>
    </div>
  );
}

function Appearance() {
  const { pref, setPref } = useTheme();
  const options: { id: ThemePref; label: string; icon: React.ReactNode }[] = [
    { id: "light", label: "Light", icon: <Sun size={18} /> },
    { id: "dark", label: "Dark", icon: <Moon size={18} /> },
    { id: "system", label: "Match system", icon: <Monitor size={18} /> },
  ];
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <SectionTitle>Theme</SectionTitle>
      <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={pref === o.id} onClick={() => setPref(o.id)} className={cx("press flex flex-col items-center gap-2 rounded-lg border px-3 py-5 text-sm", pref === o.id ? "border-accent bg-tone-blue-bg/30 font-medium" : "border-line text-muted hover:bg-hover")}>
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-[13px] text-muted">Shortcuts: ⌘K search · ⌘J Copilot · ⌘\ collapse the sidebar.</p>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsView />
    </Suspense>
  );
}
