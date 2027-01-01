"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BarChart3, ChevronRight, FileClock, Gauge, Layers, LayoutGrid, LogOut, Menu as MenuIcon, Monitor, Moon, Settings, ShieldCheck, Sun, Users, X } from "lucide-react";
import { useAdmin } from "@/lib/admin-store";
import { useTheme } from "@/lib/theme";
import { IconButton, Logo, Menu, MenuItem, Tag, cx } from "../ui";
import { ThemeButton, Toasts } from "../shell";

const NavCtx = createContext<{ openNav: () => void }>({ openNav: () => {} });

export function AdminShell({ children }: { children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setNavOpen(false), [pathname]);
  return (
    <NavCtx.Provider value={{ openNav: () => setNavOpen(true) }}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-bg focus:px-3 focus:py-2">Skip to content</a>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-line bg-side lg:block" aria-label="Sidebar">
          <AdminNav />
        </aside>
        {navOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button aria-label="Close menu" className="anim-fade absolute inset-0 bg-overlay" onClick={() => setNavOpen(false)} />
            <aside className="anim-fade absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-line bg-side shadow-pop">
              <AdminNav onClose={() => setNavOpen(false)} />
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
      <Toasts />
    </NavCtx.Provider>
  );
}

function Item({ href, icon, children, exact, badge }: { href: string; icon: ReactNode; children: ReactNode; exact?: boolean; badge?: ReactNode }) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cx("press flex min-h-[30px] items-center gap-2.5 rounded-md px-2.5 text-sm", active ? "bg-active font-medium text-text" : "text-muted hover:bg-hover hover:text-text")}>
      <span className="flex w-4 justify-center">{icon}</span>
      <span className="flex-1">{children}</span>
      {badge}
    </Link>
  );
}

function AdminNav({ onClose }: { onClose?: () => void }) {
  const admin = useAdmin();
  const router = useRouter();
  const { pref, setPref } = useTheme();
  const me = admin.me!;
  const attention = admin.state.tenants.filter((t) => t.status === "Suspended" || (t.status === "Trial" && t.trialEndsAt)).length;
  return (
    <nav aria-label="Platform admin" className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 pl-3 pr-1.5">
        <Link href="/admin" aria-label="Platform admin home" className="flex-1"><Logo height={28} /></Link>
        {onClose && <IconButton label="Close menu" onClick={onClose} className="size-7"><X size={16} /></IconButton>}
      </div>
      <div className="px-3 pb-2">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-tone-purple-bg px-2 py-1 text-xs font-semibold text-tone-purple"><ShieldCheck size={13} /> Platform admin</span>
      </div>
      <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <Item href="/admin" exact icon={<Gauge size={16} />}>Overview</Item>
        <Item href="/admin/tenants" icon={<LayoutGrid size={16} />} badge={<span title={`${admin.state.tenants.length} tenants${attention ? `, ${attention} on trial or suspended` : ""}`} className="text-[11px] tabular-nums text-faint">{admin.state.tenants.length}</span>}>Tenants</Item>
        <Item href="/admin/plans" icon={<Layers size={16} />}>Plans</Item>
        <Item href="/admin/reporting" icon={<BarChart3 size={16} />}>Reporting</Item>
        <Item href="/admin/people" icon={<Users size={16} />}>Users</Item>
        <Item href="/admin/audit" icon={<FileClock size={16} />}>Audit log</Item>
        <Item href="/admin/settings" icon={<Settings size={16} />}>Settings</Item>
      </div>
      <div className="shrink-0 border-t border-line p-2">
        <Menu
          up
          trigger={({ toggle, open }) => (
            <button type="button" onClick={toggle} aria-expanded={open} aria-haspopup="menu" className="press flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-hover">
              <span className="flex size-[26px] items-center justify-center rounded-full bg-tone-purple-bg text-xs font-semibold text-tone-purple">{me.name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{me.name}</span>
                <span className="block truncate text-xs text-muted">{me.role}</span>
              </span>
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="px-2.5 pb-2 pt-1.5">
                <div className="text-sm font-medium">{me.name}</div>
                <div className="text-xs text-muted">{me.email}</div>
                <div className="mt-1.5"><Tag tone="purple">{me.role}</Tag></div>
              </div>
              <div className="my-1 h-px bg-line" />
              <div className="px-2.5 py-1 text-xs text-muted">Theme</div>
              <div className="grid grid-cols-3 gap-1 px-1.5 pb-1.5">
                {([["light", <Sun key="s" size={14} />, "Light"], ["dark", <Moon key="m" size={14} />, "Dark"], ["system", <Monitor key="y" size={14} />, "Auto"]] as const).map(([id, icon, label]) => (
                  <button key={id} type="button" onClick={() => setPref(id)} aria-pressed={pref === id} className={cx("press flex flex-col items-center gap-1 rounded-md py-1.5 text-xs", pref === id ? "bg-active font-medium text-text" : "text-muted hover:bg-hover")}>
                    {icon}
                    {label}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-line" />
              <MenuItem icon={<LogOut size={15} />} onClick={() => { close(); admin.actions.signOut(); router.replace("/login"); }}>Sign out</MenuItem>
            </>
          )}
        </Menu>
      </div>
    </nav>
  );
}

export function AdminPage({ crumbs, actions, children, width = "default" }: { crumbs: { label: string; href?: string }[]; actions?: ReactNode; children: ReactNode; width?: "default" | "wide" }) {
  const { openNav } = useContext(NavCtx);
  return (
    <>
      <header className="sticky top-0 z-20 flex h-12 items-center gap-2 bg-bg/85 px-3 backdrop-blur-md sm:px-4">
        <IconButton label="Open menu" onClick={openNav} className="lg:hidden"><MenuIcon size={18} /></IconButton>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm text-muted">
          <Link href="/admin" className="hidden items-center gap-1 rounded px-1.5 py-0.5 text-tone-purple hover:bg-hover sm:flex"><ShieldCheck size={14} /> Platform admin</Link>
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight size={14} className={cx("shrink-0 text-faint", i === 0 && "hidden sm:block")} aria-hidden="true" />
              {c.href ? <Link href={c.href} className="truncate rounded px-1.5 py-0.5 hover:bg-hover hover:text-text">{c.label}</Link> : <span className="truncate px-1.5 text-text">{c.label}</span>}
            </span>
          ))}
        </nav>
        <ThemeButton />
        {actions && <div className="ml-1 hidden shrink-0 items-center gap-2 sm:flex">{actions}</div>}
      </header>
      <main id="main" className={cx("mx-auto flex w-full flex-col gap-8 px-5 pb-24 pt-6 sm:px-10 sm:pt-8", width === "wide" ? "max-w-[1200px]" : "max-w-[1040px]")}>
        {actions && <div className="-mb-4 flex flex-wrap gap-2 sm:hidden">{actions}</div>}
        <div className="anim-enter flex flex-col gap-8">{children}</div>
      </main>
    </>
  );
}
