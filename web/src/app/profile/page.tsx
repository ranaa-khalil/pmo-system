"use client";

import { api } from "@/lib/remote";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Page } from "@/components/shell";
import { Avatar, Button, Card, Field, Input, ProjectIcon, SectionTitle, Switch, Tag, TONE, cx } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { workload } from "@/lib/selectors";
import type { Tone } from "@/lib/types";

const TONES: Tone[] = ["purple", "blue", "green", "orange", "pink", "yellow"];
const PREFS_KEY = "obelion-pmo:notify";

export default function ProfilePage() {
  const { state, actions, toast } = useStore();
  const me = useMe();
  const [f, setF] = useState({ name: me.name, title: me.title, department: me.department, tone: me.tone });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [prefs, setPrefs] = useState({ approvals: true, mentions: true, digest: false, overdue: true });
  useEffect(() => {
    setF({ name: me.name, title: me.title, department: me.department, tone: me.tone });
  }, [me]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) setPrefs(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }, []);
  const setPref = (k: keyof typeof prefs, v: boolean) => {
    const next = { ...prefs, [k]: v };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const dirty = f.name !== me.name || f.title !== me.title || f.department !== me.department || f.tone !== me.tone;
  const wl = workload(state, me.id);
  const pwError = pw.next && pw.next.length < 8 ? "At least 8 characters" : pw.confirm && pw.next !== pw.confirm ? "Passwords don't match" : null;

  return (
    <Page crumbs={[{ label: "Profile" }]}>
      <div className="flex flex-wrap items-center gap-5">
        <Avatar name={f.name || me.name} tone={f.tone} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em]">{me.name}</h1>
          <p className="mt-1 text-[15px] text-muted">
            {me.title} · {me.department} · <Tag tone="purple">{me.role}</Tag>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="px-4 py-3.5"><div className="text-xs text-muted">Open items</div><div className="mt-1 text-2xl font-semibold">{wl.items.length}</div></Card>
        <Card className="px-4 py-3.5"><div className="text-xs text-muted">Open tasks</div><div className="mt-1 text-2xl font-semibold">{wl.tasks.length}</div></Card>
        <Card className="px-4 py-3.5"><div className="text-xs text-muted">Gate roles</div><div className="mt-1 text-2xl font-semibold">{wl.roles.length}</div></Card>
      </div>

      <section className="flex flex-col gap-4">
        <SectionTitle>Details</SectionTitle>
        <div className="grid grid-cols-1 max-w-2xl gap-4 sm:grid-cols-2">
          <Field label="Full name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Email" hint="Ask a workspace admin to change it">{(id) => <Input id={id} value={me.email} disabled />}</Field>
          <Field label="Job title">{(id) => <Input id={id} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
          <Field label="Department">{(id) => <Input id={id} value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />}</Field>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-muted">Avatar colour</span>
          {TONES.map((t) => (
            <button key={t} type="button" aria-label={t} aria-pressed={f.tone === t} onClick={() => setF({ ...f, tone: t })} className={cx("press size-6 rounded-full", TONE[t], f.tone === t && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} />
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="primary" disabled={!dirty || !f.name.trim()} onClick={() => actions.updateMe({ ...f, name: f.name.trim() })}>Save changes</Button>
          <Button disabled={!dirty} onClick={() => setF({ name: me.name, title: me.title, department: me.department, tone: me.tone })}>Discard</Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle hint="From each project's Users & roles view">My gate roles</SectionTitle>
        {wl.roles.length === 0 ? (
          <p className="text-sm text-muted">You don&apos;t hold a gate role on any project.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {wl.roles.map(({ project, role }) => (
              <li key={project.id + role}>
                <Link href={`/projects/${project.id}?tab=people`} className="press flex items-center gap-2 rounded-md border border-line px-2.5 py-1.5 text-[13px] hover:bg-hover">
                  <ProjectIcon letter={project.letter} tone={project.tone} />
                  {project.name} <span className="text-muted">· {role}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle>Notifications</SectionTitle>
        <ul className="max-w-2xl divide-y divide-line rounded-lg border border-line">
          {([
            ["approvals", "A gate waits for my approval", "Email and in-app"],
            ["mentions", "Someone comments on my items", "In-app"],
            ["overdue", "My tasks or items go overdue", "Daily, 8:00"],
            ["digest", "Daily PMO digest", "Email, 8:00"],
          ] as const).map(([k, label, hint]) => (
            <li key={k} className="flex items-center gap-3 px-4 py-3">
              <div className="flex-1">
                <div className="text-sm">{label}</div>
                <div className="text-xs text-muted">{hint}</div>
              </div>
              <Switch checked={prefs[k]} onChange={(v) => setPref(k, v)} label={label} />
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle>Password</SectionTitle>
        <form
          className="grid grid-cols-1 max-w-2xl gap-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            api("POST", "/v2/password", { current: pw.current, new: pw.next })
              .then(() => {
                toast("Password changed", { tone: "success" });
                setPw({ current: "", next: "", confirm: "" });
              })
              .catch((err: Error) => toast(err.message || "Current password is wrong", { tone: "error" }));
          }}
        >
          <Field label="Current">{(id) => <Input id={id} type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />}</Field>
          <Field label="New" hint={pwError ?? undefined}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />}</Field>
          <Field label="Confirm new">{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />}</Field>
          <div>
            <Button type="submit" disabled={!pw.current || !pw.next || !!pwError || pw.next !== pw.confirm}>Change password</Button>
          </div>
        </form>
      </section>
    </Page>
  );
}
