"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Info, LifeBuoy, TriangleAlert, X } from "lucide-react";
import { useAdmin } from "@/lib/admin-store";
import { useStore } from "@/lib/store";
import { cx } from "../ui";

/** Shown inside a workspace while a platform admin is in it for support. */
export function SupportBanner() {
  const admin = useAdmin();
  const { actions } = useStore();
  const router = useRouter();
  const s = admin.state.support;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(t);
  }, []);
  const left = s ? Math.ceil((new Date(s.expiresAt).getTime() - now) / 60000) : 0;
  const exit = (expired = false) => {
    if (!s) return;
    const tid = s.tenantId;
    // Leave the workspace first, then close the workspace session.
    router.replace(`/admin/tenants/${tid}`);
    window.setTimeout(() => {
      admin.actions.endSupport(expired);
      actions.signOut();
    }, 80);
  };
  useEffect(() => {
    if (s && left <= 0) exit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, s]);
  if (!s || !admin.me) return null;
  const t = admin.state.tenants.find((x) => x.id === s.tenantId);
  return (
    <div role="status" className="sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-1 bg-fill-orange px-4 py-1.5 text-[13px] text-white">
      <LifeBuoy size={14} className="shrink-0" />
      <span className="font-semibold">Support access</span>
      <span className="min-w-0 flex-1 truncate">
        {t?.name} · signed in as the Company Admin · {admin.me.name} · ends in {left} min · “{s.reason}”
      </span>
      <button type="button" onClick={() => exit(false)} className="rounded bg-white/20 px-2.5 py-0.5 font-medium hover:bg-white/30">
        Exit to admin
      </button>
    </div>
  );
}

/** Platform-wide announcement, set in Platform admin → Settings. */
export function AnnouncementBanner() {
  const admin = useAdmin();
  const a = admin.state.settings.announcement;
  const [hidden, setHidden] = useState(false);
  if (!a.on || !a.text.trim() || hidden) return null;
  const tone = { blue: "bg-tone-blue-bg text-tone-blue", orange: "bg-tone-orange-bg text-tone-orange", red: "bg-tone-red-bg text-tone-red" }[a.tone];
  return (
    <div role="status" className={cx("flex items-center gap-2.5 px-4 py-2 text-[13px]", tone)}>
      {a.tone === "blue" ? <Info size={15} className="shrink-0" /> : <TriangleAlert size={15} className="shrink-0" />}
      <span className="min-w-0 flex-1">{a.text}</span>
      <button type="button" aria-label="Hide announcement" onClick={() => setHidden(true)} className="rounded p-0.5 opacity-70 hover:opacity-100">
        <X size={14} />
      </button>
    </div>
  );
}
