"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Eye, EyeOff, Lock, ShieldCheck, Waypoints } from "lucide-react";
import { api, login } from "@/lib/remote";
import { useAdmin } from "@/lib/admin-store";
import { Button, Field, FieldError, Input, Logo } from "@/components/ui";

function LoginForm() {
  const admin = useAdmin();
  const router = useRouter();
  const next = useSearchParams().get("next") || "/";
  const resetToken = useSearchParams().get("reset_token");
  const [mode, setMode] = useState<"signin" | "forgot" | "sent" | "reset" | "resetDone">(resetToken ? "reset" : "signin");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  // A platform admin who is already signed in goes straight to the admin panel.
  useEffect(() => {
    if (admin.ready && admin.me) router.replace("/admin");
  }, [admin.ready, admin.me, router]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState<{ email?: boolean; password?: boolean }>({});
  const emailErr = !email.trim() ? "Enter your work email" : !/^\S+@\S+\.\S+$/.test(email.trim()) ? "That doesn't look like an email address" : null;
  const pwErr = !password ? "Enter your password" : null;

  const submit = (e?: React.FormEvent, as?: { email: string; password: string }) => {
    e?.preventDefault();
    const creds = as ?? { email, password };
    if (!as && (emailErr || pwErr)) {
      setTouched({ email: true, password: true });
      return;
    }
    setBusy(true);
    setError(null);
    void (async () => {
      // One sign-in for everyone: the server says whether this is a platform admin, a team member or a client.
      const r = await login(creds.email, creds.password);
      if ("error" in r) {
        setBusy(false);
        setError(r.error);
        return;
      }
      const target = r.kind === "admin" ? (next.startsWith("/admin") ? next : "/admin") : r.kind === "portal" ? "/portal" : next.startsWith("/admin") || next.startsWith("/portal") ? "/" : next;
      window.location.replace(target);
    })();
  };

  return (
    <div className="grid grid-cols-1 min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-side p-10 lg:flex">
        <Logo height={34} />
        <div className="anim-enter max-w-md">
          <h1 className="text-[40px] font-bold leading-[1.1] tracking-[-0.02em]">Make what was agreed provable.</h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Obelion PMO carries one chain from a project&apos;s vision to a signed-off release, and records every decision along the way.
          </p>
          <ul className="stagger mt-8 flex flex-col gap-3 text-sm">
            <li className="flex items-center gap-3"><ShieldCheck size={18} className="text-tone-green" /> Gates that can&apos;t be passed without evidence</li>
            <li className="flex items-center gap-3"><Waypoints size={18} className="text-tone-blue" /> Vision → KPIs → releases → work, traced</li>
            <li className="flex items-center gap-3"><Lock size={18} className="text-tone-purple" /> Decisions superseded, never edited away</li>
          </ul>
        </div>
        <p className="text-xs text-faint">© 2026 Obelion · Project Management Office</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="anim-enter w-full max-w-[380px]">
          <div className="mb-8 lg:hidden">
            <Logo height={30} />
          </div>

          {mode === "signin" && (
            <>
              <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
              <p className="mt-1.5 text-sm text-muted">Sign in to Obelion PMO. Platform admins go to the admin panel; everyone else to their workspace.</p>
              <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
                <Field label="Work email">
                  {(id) => (
                    <>
                      <Input id={id} type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => email && setTouched((t) => ({ ...t, email: true }))} placeholder="you@company.com" aria-invalid={!!(touched.email && emailErr)} className={touched.email && emailErr ? "h-10 border-tone-red" : "h-10"} />
                      <FieldError>{touched.email && emailErr}</FieldError>
                    </>
                  )}
                </Field>
                <Field label="Password">
                  {(id) => (
                    <div className="relative">
                      <Input id={id} type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 pr-10" />
                      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-text">
                        {show ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                      <FieldError>{touched.password && pwErr}</FieldError>
                    </div>
                  )}
                </Field>
                {error && <p role="alert" className="anim-enter rounded-md bg-tone-red-bg px-3 py-2 text-[13px] text-tone-red">{error}</p>}
                <Button type="submit" variant="primary" className="h-10 text-sm" disabled={busy}>
                  {busy ? "Signing in…" : "Sign in"}
                </Button>
                <button type="button" onClick={() => setMode("forgot")} className="self-center text-[13px] text-link hover:underline">
                  Forgot password?
                </button>
              </form>
              <p className="mt-4 text-center text-[13px] text-muted">One sign-in for your team, your clients and Obelion staff.</p>

            </>
          )}

          {mode === "reset" && (
            <>
              <h2 className="text-2xl font-semibold tracking-tight">Set a new password</h2>
              <p className="mt-1.5 text-sm text-muted">At least 8 characters. You&apos;ll sign in with it next.</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newPw.length < 8) return setError("Use at least 8 characters.");
                  if (newPw !== newPw2) return setError("The two passwords don't match.");
                  setBusy(true);
                  setError(null);
                  api("POST", "/auth/reset-password", { token: resetToken, new_password: newPw })
                    .then(() => setMode("resetDone"))
                    .catch((err: Error) => setError(err.message || "This link has expired. Ask for a new one."))
                    .finally(() => setBusy(false));
                }}
                className="mt-7 flex flex-col gap-4"
              >
                <Field label="New password">{(id) => <Input id={id} type="password" autoComplete="new-password" autoFocus value={newPw} onChange={(e) => setNewPw(e.target.value)} className="h-10" />}</Field>
                <Field label="Repeat new password">{(id) => <Input id={id} type="password" autoComplete="new-password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} className="h-10" />}</Field>
                {error && <p role="alert" className="anim-enter rounded-md bg-tone-red-bg px-3 py-2 text-[13px] text-tone-red">{error}</p>}
                <Button type="submit" variant="primary" className="h-10 text-sm" disabled={busy}>{busy ? "Saving…" : "Save password"}</Button>
                <button type="button" onClick={() => setMode("forgot")} className="self-center text-[13px] text-link hover:underline">Send a new link</button>
              </form>
            </>
          )}

          {mode === "resetDone" && (
            <div className="anim-enter">
              <h2 className="text-2xl font-semibold tracking-tight">Password saved</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">Sign in with your new password.</p>
              <Button className="mt-6" variant="primary" onClick={() => { setMode("signin"); window.history.replaceState(null, "", "/login"); }}>Sign in</Button>
            </div>
          )}

          {mode === "forgot" && (
            <>
              <h2 className="text-2xl font-semibold tracking-tight">Reset your password</h2>
              <p className="mt-1.5 text-sm text-muted">We&apos;ll email you a link that works for 30 minutes.</p>
              <form onSubmit={(e) => { e.preventDefault(); void api("POST", "/auth/forgot-password", { email: email.trim() }).catch(() => null).finally(() => setMode("sent")); }} className="mt-7 flex flex-col gap-4">
                <Field label="Work email">{(id) => <Input id={id} type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="h-10" />}</Field>
                <Button type="submit" variant="primary" className="h-10 text-sm" disabled={!email}>Send reset link</Button>
                <button type="button" onClick={() => setMode("signin")} className="self-center text-[13px] text-link hover:underline">Back to sign in</button>
              </form>
            </>
          )}

          {mode === "sent" && (
            <div className="anim-enter">
              <h2 className="text-2xl font-semibold tracking-tight">Check your email</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">If {email} has an account, a reset link is on its way. It works for 30 minutes.</p>
              <Button className="mt-6" onClick={() => setMode("signin")}>Back to sign in</Button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
