"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  Building2,
  CheckSquare,
  ChevronRight,
  FileText,
  FolderKanban,
  Gavel,
  Home,
  Keyboard,
  LogOut,
  Menu as MenuIcon,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  SquareKanban,
  Sun,
  UserRound,
  UsersRound,
  Waypoints,
  X,
} from "lucide-react";
import { useMe, useStore } from "@/lib/store";
import { useReporting } from "@/lib/use-reporting";
import { alertsOf } from "@/lib/reporting";
import { useTheme } from "@/lib/theme";
import { formatDateTime } from "@/lib/dates";
import { areaLevel, byId, can, isTaskOverdue, isWorkspaceAdmin, needsYou, roleLabel } from "@/lib/selectors";
import { Avatar, IconButton, Kbd, Logo, Menu, MenuItem, Modal, PageSkeleton, ProjectIcon, Tag, cx } from "./ui";
import { CopilotPanel } from "./copilot-panel";
import { AnnouncementBanner, SupportBanner } from "./admin/banners";
import { useAdmin } from "@/lib/admin-store";
import { ProjectWizard } from "./project-wizard";

interface ShellApi {
  openNav: () => void;
  openKeys: () => void;
  openSearch: () => void;
  openCopilot: (projectId?: string | null) => void;
  newProject: () => void;
  /** Company Admins and Project Managers create projects. */
  canCreateProject: boolean;
}
const ShellCtx = createContext<ShellApi>({ openNav: () => {}, openKeys: () => {}, openSearch: () => {}, openCopilot: () => {}, newProject: () => {}, canCreateProject: false });
export const useShell = () => useContext(ShellCtx);

const COLLAPSE_KEY = "obelion-pmo:sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [copilot, setCopilot] = useState<{ open: boolean; projectId: string | null }>({ open: false, projectId: null });
  const [wizard, setWizard] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);
  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  }, []);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);
  // Reporting housekeeping: keep weekly snapshots and send scheduled reports that are due.
  const { actions: storeActions, ready: storeReady } = useStore();
  const rep = useReporting();
  const repRef = useRef(rep);
  repRef.current = rep;
  useEffect(() => {
    if (!storeReady) return;
    storeActions.captureSnapshots(repRef.current.systemThresholds);
    const t = window.setTimeout(() => storeActions.runSchedules(repRef.current.system), 400);
    const iv = window.setInterval(() => storeActions.runSchedules(repRef.current.system), 60000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(iv);
    };
  }, [storeReady, storeActions]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (!typing && !mod && e.key === "?") {
        e.preventDefault();
        setKeysOpen((o) => !o);
      }
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
      if (mod && e.key === "\\") {
        e.preventDefault();
        toggleCollapsed();
      }
      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setCopilot((c) => ({ ...c, open: !c.open }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);

  const shellMe = useMe();
  const canCreateProject = shellMe?.role === "Company Admin" || shellMe?.role === "Project Manager";
  const { toast: shellToast } = useStore();
  const api = useMemo<ShellApi>(
    () => ({
      openNav: () => setNavOpen(true),
      openKeys: () => setKeysOpen(true),
      openSearch: () => setSearchOpen(true),
      openCopilot: (projectId = null) => setCopilot({ open: true, projectId }),
      newProject: () => (canCreateProject ? setWizard(true) : shellToast("Only Company Admins and Project Managers can create projects", { tone: "error" })),
      canCreateProject,
    }),
    [canCreateProject, shellToast],
  );

  return (
    <ShellCtx.Provider value={api}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-bg focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="flex min-h-dvh">
        <aside
          className={cx("sticky top-0 hidden h-dvh shrink-0 border-r border-line bg-side transition-[width] duration-200 ease-out lg:block", collapsed ? "w-[60px]" : "w-60")}
          aria-label="Sidebar"
        >
          <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} />
        </aside>
        {navOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button aria-label="Close menu" className="anim-fade absolute inset-0 bg-overlay" onClick={() => setNavOpen(false)} />
            <aside className="anim-fade absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-line bg-side shadow-pop">
              <Sidebar collapsed={false} onToggle={() => setNavOpen(false)} mobile />
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <SupportBanner />
          <AnnouncementBanner />
          {children}
        </div>
      </div>
      {searchOpen && <CommandPalette onClose={() => setSearchOpen(false)} onNewProject={() => setWizard(true)} onCopilot={() => setCopilot({ open: true, projectId: null })} />}
      <CopilotPanel open={copilot.open} projectId={copilot.projectId} onClose={() => setCopilot((c) => ({ ...c, open: false }))} onScope={(pid) => setCopilot({ open: true, projectId: pid })} />
      <ProjectWizard open={wizard} onClose={() => setWizard(false)} />
      <ShortcutsSheet open={keysOpen} onClose={() => setKeysOpen(false)} />
      <Toasts />
    </ShellCtx.Provider>
  );
}

/* ── Sidebar ─────────────────────────────────── */

function NavLink({ href, icon, children, badge, exact, collapsed, tone }: { href: string; icon: ReactNode; children: ReactNode; badge?: ReactNode; exact?: boolean; collapsed: boolean; tone?: "alert" }) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      title={collapsed ? (typeof children === "string" ? children : undefined) : undefined}
      className={cx(
        "press group relative flex min-h-[30px] items-center gap-2.5 rounded-md text-sm",
        collapsed ? "justify-center px-0" : "px-2.5",
        active ? "bg-active font-medium text-text" : "text-muted hover:bg-hover hover:text-text",
      )}
    >
      <span className="flex w-4 shrink-0 justify-center">{icon}</span>
      {!collapsed && <span className="min-w-0 flex-1 truncate">{children}</span>}
      {!collapsed && badge}
      {collapsed && badge && tone === "alert" && <span className="absolute right-2 top-1.5 size-1.5 rounded-full bg-fill-red" aria-hidden="true" />}
    </Link>
  );
}

function Sidebar({ collapsed, onToggle, mobile }: { collapsed: boolean; onToggle: () => void; mobile?: boolean }) {
  const { state, fullState, actions } = useStore();
  const admin = useAdmin();
  const me = useMe();
  const sees = (a: Parameters<typeof areaLevel>[2]) => areaLevel(fullState, me.id, a) !== "none";
  const router = useRouter();
  const { resolved, pref, setPref } = useTheme();
  const { newProject, openKeys, canCreateProject } = useShell();
  const [projectsOpen, setProjectsOpen] = useState(true);
  const needs = useMemo(() => needsYou(state, me.id).length, [state, me.id]);
  const overdueTasks = state.tasks.filter((t) => t.assigneeId === me.id && isTaskOverdue(t)).length;
  const openTasks = state.tasks.filter((t) => t.assigneeId === me.id && t.status !== "Done").length;
  const activeProjects = state.projects.filter((p) => p.status !== "Completed");

  const section = (label: string) =>
    collapsed ? <div className="mx-auto my-2 h-px w-6 bg-line" aria-hidden="true" /> : <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium uppercase tracking-wide text-faint">{label}</div>;

  return (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className={cx("flex h-12 shrink-0 items-center gap-1", collapsed ? "justify-center px-1" : "pl-3 pr-1.5")}>
        {!collapsed && (
          <Link href="/" aria-label="Obelion PMO home" className="flex-1 rounded-md">
            <Logo height={28} />
          </Link>
        )}
        <IconButton label={mobile ? "Close menu" : collapsed ? "Expand sidebar (⌘\\)" : "Collapse sidebar (⌘\\)"} onClick={onToggle} className="size-7">
          {mobile ? <X size={16} /> : collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </IconButton>
      </div>

      <div className={cx("flex flex-1 flex-col gap-0.5 overflow-y-auto pb-2", collapsed ? "px-2" : "px-2")}>
        <NavLink href="/" exact collapsed={collapsed} icon={<Home size={16} />} tone="alert" badge={needs > 0 && <span title={`${needs} waiting on you across all projects: approvals, blockers and overdue work`} className="rounded-full bg-tone-red-bg px-1.5 text-[11px] font-semibold tabular-nums text-tone-red">{needs}</span>}>
          Home
        </NavLink>
        <NavLink href="/tasks" collapsed={collapsed} icon={<CheckSquare size={16} />} badge={openTasks > 0 && <span title={`${openTasks} open task${openTasks === 1 ? "" : "s"}${overdueTasks ? `, ${overdueTasks} overdue` : ""}`} className="text-[11px] tabular-nums text-faint">{openTasks}</span>}>
          Tasks
        </NavLink>
        {sees("work") && (
          <NavLink href="/work" collapsed={collapsed} icon={<SquareKanban size={16} />}>
            Work board
          </NavLink>
        )}
        {sees("plan") && (
          <NavLink href="/roadmap" collapsed={collapsed} icon={<Waypoints size={16} />}>
            Roadmap
          </NavLink>
        )}

        {(sees("decisions") || sees("reports")) && section("Govern")}
        {sees("decisions") && (
          <NavLink href="/decisions" collapsed={collapsed} icon={<Gavel size={16} />}>
            Decisions
          </NavLink>
        )}
        {sees("reports") && (
          <NavLink href="/reports" collapsed={collapsed} icon={<FileText size={16} />}>
            Reports
          </NavLink>
        )}

        {section("Organisation")}
        <NavLink href="/projects" exact collapsed={collapsed} icon={<FolderKanban size={16} />}>
          All projects
        </NavLink>
        {sees("clients") && (
          <NavLink href="/clients" collapsed={collapsed} icon={<Building2 size={16} />}>
            Clients
          </NavLink>
        )}
        {sees("users") && (
          <NavLink href="/team" collapsed={collapsed} icon={<UsersRound size={16} />}>
            Users
          </NavLink>
        )}

        {collapsed ? (
          <>
            <div className="mx-auto my-2 h-px w-6 bg-line" aria-hidden="true" />
            {activeProjects.map((p) => (
              <NavLink key={p.id} href={`/projects/${p.id}`} collapsed icon={<ProjectIcon letter={p.letter} tone={p.tone} />}>
                {p.name}
              </NavLink>
            ))}
            {canCreateProject && (
              <button type="button" title="New project" aria-label="New project" onClick={newProject} className="press mx-auto mt-1 flex size-[30px] items-center justify-center rounded-md text-muted hover:bg-hover hover:text-text">
                <Plus size={15} />
              </button>
            )}
          </>
        ) : (
          <>
            <div className="group flex items-center pb-1 pl-2.5 pr-1 pt-4">
              <button type="button" onClick={() => setProjectsOpen((o) => !o)} aria-expanded={projectsOpen} className="flex flex-1 items-center gap-1 text-left text-[11px] font-medium uppercase tracking-wide text-faint hover:text-muted">
                Projects
                <ChevronRight size={12} className={cx("transition-transform duration-200", projectsOpen && "rotate-90")} />
              </button>
              {canCreateProject && (
                <IconButton label="New project" onClick={newProject} className="size-6 opacity-70 group-hover:opacity-100">
                  <Plus size={14} />
                </IconButton>
              )}
            </div>
            <div className={cx("grid transition-[grid-template-rows] duration-200 ease-out", projectsOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
              <div className="flex flex-col gap-0.5 overflow-hidden">
                {activeProjects.map((p) => (
                  <NavLink key={p.id} href={`/projects/${p.id}`} collapsed={false} icon={<ProjectIcon letter={p.letter} tone={p.tone} />}>
                    {p.name}
                  </NavLink>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <div className={cx("shrink-0 border-t border-line p-2")}>
        {can(fullState, me.id, "settings") && (
          <NavLink href="/settings" collapsed={collapsed} icon={<Settings size={16} />}>
            Settings
          </NavLink>
        )}
        <Menu
          up
          trigger={({ toggle, open }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-haspopup="menu"
              title={collapsed ? me.name : undefined}
              className={cx("press mt-1 flex w-full items-center gap-2.5 rounded-md py-1.5 text-left hover:bg-hover", collapsed ? "justify-center px-0" : "px-2")}
            >
              <Avatar name={me.name} tone={me.tone} size={26} />
              {!collapsed && (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{me.name}</span>
                  <span className="block truncate text-xs text-muted">{roleLabel(fullState, me)}</span>
                </span>
              )}
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="px-2.5 pb-2 pt-1.5">
                <div className="text-sm font-medium">{me.name}</div>
                <div className="text-xs text-muted">{me.email}</div>
                <div className="mt-1.5">
                  <Tag tone="purple">{me.role}</Tag>
                </div>
              </div>
              <div className="my-1 h-px bg-line" />
              <MenuItem icon={<UserRound size={15} />} onClick={() => { close(); router.push("/profile"); }}>Profile</MenuItem>
              {can(fullState, me.id, "settings") && <MenuItem icon={<Settings size={15} />} onClick={() => { close(); router.push("/settings"); }}>Settings</MenuItem>}
              <MenuItem icon={<Keyboard size={15} />} hint="?" onClick={() => { close(); openKeys(); }}>Keyboard shortcuts</MenuItem>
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
              <MenuItem icon={<LogOut size={15} />} onClick={() => { close(); const sup = admin.state.support; if (sup) { router.replace(`/admin/tenants/${sup.tenantId}`); window.setTimeout(() => { admin.actions.endSupport(); actions.signOut(); }, 80); return; } actions.signOut(); router.replace("/login"); }}>{admin.state.support ? "End support access" : "Sign out"}</MenuItem>
            </>
          )}
        </Menu>
        <span className="sr-only">Current theme: {resolved}</span>
      </div>
    </nav>
  );
}

/* ── Page frame: header + slow skeleton + content ── */

export function Page({
  crumbs,
  actions,
  children,
  width = "default",
  skeleton = "default",
  projectId = null,
}: {
  crumbs: { label: string; href?: string }[];
  actions?: ReactNode;
  children: ReactNode;
  width?: "default" | "wide" | "full";
  skeleton?: "default" | "table" | "board" | "project";
  projectId?: string | null;
}) {
  const { openNav, openSearch, openCopilot } = useShell();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setLoading(false), 650);
    return () => window.clearTimeout(t);
  }, []);
  const max = width === "wide" ? "max-w-[1200px]" : width === "full" ? "max-w-none" : "max-w-[1040px]";

  return (
    <>
      <header className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b border-transparent bg-bg/85 px-3 backdrop-blur-md sm:px-4">
        <IconButton label="Open menu" onClick={openNav} className="lg:hidden">
          <MenuIcon size={18} />
        </IconButton>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm text-muted">
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-0.5">
              {i > 0 && <ChevronRight size={14} className="shrink-0 text-faint" aria-hidden="true" />}
              {c.href ? (
                <Link href={c.href} className="truncate rounded px-1.5 py-0.5 transition-colors hover:bg-hover hover:text-text">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate px-1.5 text-text">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        <button
          type="button"
          onClick={openSearch}
          className="press hidden h-8 w-56 items-center gap-2 rounded-md border border-line bg-side px-2.5 text-[13px] text-faint hover:border-faint hover:text-muted md:flex"
        >
          <Search size={14} />
          <span className="flex-1 text-left">Search or jump to…</span>
          <Kbd>⌘K</Kbd>
        </button>
        <IconButton label="Search" onClick={openSearch} className="md:hidden">
          <Search size={17} />
        </IconButton>
        <button type="button" onClick={() => openCopilot(projectId)} title="Ask Copilot · ⌘J" className="press flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted hover:bg-hover hover:text-text">
          <Sparkles size={15} className="text-tone-purple" />
          <span className="hidden sm:inline">Copilot</span>
        </button>
        <ThemeButton />
        <Notifications />
        {actions && <div className="ml-1 hidden shrink-0 items-center gap-2 sm:flex">{actions}</div>}
      </header>
      <main id="main" className={cx("mx-auto flex w-full flex-col gap-8 px-5 pb-24 pt-6 sm:px-10 sm:pt-8", max)}>
        {actions && <div className="-mb-4 flex flex-wrap gap-2 sm:hidden">{actions}</div>}
        {loading ? <PageSkeleton variant={skeleton} /> : <div className="anim-enter flex flex-col gap-8">{children}</div>}
      </main>
    </>
  );
}

/* ── Notifications ───────────────────────────── */

function Notifications() {
  const { state, actions } = useStore();
  const me = useMe();
  const router = useRouter();
  const needs = needsYou(state, me.id);
  const others = state.activity.filter((a) => a.actorId !== me.id).slice(0, 8);
  const rep = useReporting();
  const alertsFor = rep.mine.some((t) => (t.replaces ?? t.id) === "sys-exceptions");
  const alerts = useMemo(() => (alertsFor ? alertsOf(rep.ctx(), state.reportSettings.alerts) : []), [rep, alertsFor, state.reportSettings.alerts]);
  const unread = others.filter((a) => !state.readNotificationsAt || a.at > state.readNotificationsAt).length + needs.filter((n) => n.kind === "Approval").length + alerts.length;

  return (
    <Menu
      align="right"
      trigger={({ toggle, open }) => (
        <button type="button" onClick={toggle} aria-expanded={open} title={unread ? `Notifications · ${unread} unread` : "Notifications"} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} className="press relative flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-text">
          <Bell size={16} />
          {unread > 0 && <span title={`${unread} unread`} className="anim-pop absolute right-1.5 top-1.5 size-2 rounded-full bg-accent ring-2 ring-bg" />}
        </button>
      )}
    >
      {(close) => (
        <div className="w-[min(360px,calc(100vw-24px))]">
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <span className="text-sm font-semibold">Notifications</span>
            <button type="button" className="text-xs text-link hover:underline" onClick={() => actions.markNotificationsRead()}>
              Mark all read
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {alerts.map((a) => (
              <button key={a.key} type="button" onClick={() => { close(); router.push(a.href); }} className="flex w-full gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-hover">
                <Tag tone={a.kind === "projectRed" ? "red" : "orange"} className="mt-0.5">Alert</Tag>
                <span className="min-w-0 flex-1 text-[13px]">
                  <span className="block font-medium">{a.text}</span>
                  <span className="block text-muted">{a.kind === "projectRed" ? "Project breached" : "Gate waiting too long"}</span>
                </span>
              </button>
            ))}
            {needs
              .filter((n) => n.kind === "Approval")
              .map((n) => (
                <button key={n.key} type="button" onClick={() => { close(); router.push(n.href); }} className="flex w-full gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-hover">
                  <Tag tone="purple" className="mt-0.5">Gate</Tag>
                  <span className="min-w-0 flex-1 text-[13px]">
                    <span className="block font-medium">{n.title}</span>
                    <span className="block text-muted">{n.subtitle}</span>
                  </span>
                </button>
              ))}
            {others.map((a) => {
              const u = byId(state.users, a.actorId);
              const p = byId(state.projects, a.projectId);
              const isNew = !state.readNotificationsAt || a.at > state.readNotificationsAt;
              return (
                <button key={a.id} type="button" onClick={() => { close(); if (p) router.push(`/projects/${p.id}`); }} className="flex w-full gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-hover">
                  <Avatar name={u?.name ?? a.actorId.replace(/^client:/, "")} tone={u?.tone ?? "orange"} size={22} />
                  <span className="min-w-0 flex-1 text-[13px]">
                    <span className="font-medium">{u?.name ?? `${a.actorId.replace(/^client:/, "")} (client)`}</span> {a.text}
                    <span className="block text-xs text-muted">
                      {p?.name}
                      {p && " · "}
                      {formatDateTime(a.at)}
                    </span>
                  </span>
                  {isNew && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="New" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Menu>
  );
}

/* ── ⌘K: search and commands ─────────────────── */

function CommandPalette({ onClose, onNewProject, onCopilot }: { onClose: () => void; onNewProject: () => void; onCopilot: () => void }) {
  const { state } = useStore();
  const router = useRouter();
  const { setPref, resolved } = useTheme();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  type Row = { group: string; label: string; run: () => void; hint?: string };
  const results = useMemo<Row[]>(() => {
    const go = (href: string) => () => router.push(href);
    const all: Row[] = [
      { group: "Actions", label: "New project", run: onNewProject },
      { group: "Actions", label: "Ask Copilot", run: onCopilot, hint: "⌘J" },
      { group: "Actions", label: resolved === "dark" ? "Switch to light mode" : "Switch to dark mode", run: () => setPref(resolved === "dark" ? "light" : "dark") },
      ...([["Home", "/"], ["Tasks", "/tasks"], ["Work board", "/work", "work"], ["Roadmap", "/roadmap", "plan"], ["Decisions", "/decisions", "decisions"], ["Reports", "/reports", "reports"], ["All projects", "/projects"], ["Clients", "/clients", "clients"], ["Users", "/team", "users"], ...(can(state, state.currentUserId, "settings") ? [["Settings", "/settings"]] : []), ["Profile", "/profile"]] as string[][]).filter(([, , area]) => !area || areaLevel(state, state.currentUserId, area as Parameters<typeof areaLevel>[2]) !== "none").map(([l, h]) => ({ group: "Pages", label: l!, run: go(h!) })),
      ...state.projects.map((p) => ({ group: "Projects", label: p.name, run: go(`/projects/${p.id}`) })),
      ...state.items.map((i) => ({ group: "Backlog", label: `${i.code} ${i.title}`, run: go(`/projects/${i.projectId}?tab=backlog&item=${i.id}`) })),
      ...state.releases.map((r) => ({ group: "Releases", label: `${byId(state.projects, r.projectId)?.name} v${r.version} ${r.name}`, run: go(`/projects/${r.projectId}?tab=releases&release=${r.id}`) })),
      ...state.decisions.map((d) => ({ group: "Decisions", label: `#${d.number} ${d.title}`, run: go(`/decisions?d=${d.id}`) })),
      ...state.tasks.map((t) => ({ group: "Tasks", label: t.title, run: go("/tasks") })),
      ...state.clients.map((c) => ({ group: "Clients", label: c.name, run: go(`/clients/${c.id}`) })),
      ...state.users.map((u) => ({ group: "Users", label: u.name, run: go("/team") })),
    ];
    const needle = q.trim().toLowerCase();
    return (needle ? all.filter((r) => r.label.toLowerCase().includes(needle)) : all.slice(0, 14)).slice(0, 40);
  }, [q, state, router, onNewProject, onCopilot, setPref, resolved]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const run = (r: Row) => {
    r.run();
    onClose();
  };
  let lastGroup = "";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search">
      <button aria-label="Close search" className="anim-fade absolute inset-0 bg-overlay" onClick={onClose} />
      <div className="anim-scale relative w-full max-w-[620px] overflow-hidden rounded-lg border border-line bg-bg shadow-pop">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(results.length - 1, s + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              }
              if (e.key === "Enter" && results[sel]) run(results[sel]);
            }}
            placeholder="Search projects, items, releases, decisions, people…"
            aria-label="Search"
            className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul ref={listRef} className="max-h-[52vh] overflow-y-auto p-1.5" role="listbox" aria-label="Results">
          {results.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">No matches for “{q}”</li>}
          {results.map((r, i) => {
            const header = r.group !== lastGroup;
            lastGroup = r.group;
            return (
              <li key={r.group + r.label + i} role="option" aria-selected={i === sel}>
                {header && <div className="px-3 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-faint">{r.group}</div>}
                <button
                  type="button"
                  data-i={i}
                  onMouseMove={() => setSel(i)}
                  onClick={() => run(r)}
                  className={cx("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors", i === sel && "bg-hover")}
                >
                  <span className="min-w-0 flex-1 truncate">{r.label}</span>
                  {r.hint && <Kbd>{r.hint}</Kbd>}
                  {i === sel && <span className="text-xs text-faint">↵</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ── Toasts ──────────────────────────────────── */

export function Toasts() {
  const { toasts, dismissToast } = useStore();
  return (
    <div aria-live="polite" data-print-hide className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} className={cx("anim-toast pointer-events-auto flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm shadow-pop", t.tone === "error" ? "bg-fill-red text-white" : "bg-text text-bg")}>
          {t.tone === "success" && <span className="anim-pop size-1.5 rounded-full bg-fill-green" aria-hidden="true" />}
          <span>{t.text}</span>
          {t.undo && (
            <button
              type="button"
              className="font-semibold underline-offset-2 hover:underline"
              onClick={() => {
                t.undo!();
                dismissToast(t.id);
              }}
            >
              Undo
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Keyboard shortcuts sheet (press ?) ─────── */

const SHORTCUTS: { group: string; keys: [string, string][] }[] = [
  { group: "Anywhere", keys: [["⌘ K", "Search or run a command"], ["⌘ J", "Ask Copilot"], ["⌘ \\", "Collapse or expand the sidebar"], ["?", "Show this sheet"], ["Esc", "Close a panel or dialog"]] },
  { group: "Lists (Backlog, Work, Decisions)", keys: [["↑ ↓  or  j k", "Move between rows"], ["Enter", "Open the row"], ["x", "Select the row for bulk changes"]] },
  { group: "Quick capture on Home", keys: [["Enter", "Add what you typed"]] },
];

function ShortcutsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts">
      <div className="flex flex-col gap-5">
        {SHORTCUTS.map((g) => (
          <section key={g.group} className="flex flex-col gap-1">
            <h3 className="pb-1 text-xs font-medium text-muted">{g.group}</h3>
            {g.keys.map(([k, what]) => (
              <div key={k + what} className="flex items-center justify-between gap-4 border-b border-line py-1.5 text-sm last:border-b-0">
                <span>{what}</span>
                <span className="flex gap-1">{k.split("  or  ").map((x) => <Kbd key={x}>{x}</Kbd>)}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}

/** Header theme switch: cycles light → dark → match system. */
export function ThemeButton() {
  const { pref, resolved, setPref } = useTheme();
  const next = pref === "light" ? "dark" : pref === "dark" ? "system" : "light";
  const label = pref === "system" ? `Theme: matching system (${resolved})` : `Theme: ${pref}`;
  return (
    <IconButton label={`${label}. Switch to ${next === "system" ? "match system" : next}`} title={`${label} · click for ${next === "system" ? "match system" : next}`} onClick={() => setPref(next)}>
      <span key={pref} className="anim-pop inline-flex">{pref === "light" ? <Sun size={17} /> : pref === "dark" ? <Moon size={17} /> : <Monitor size={17} />}</span>
    </IconButton>
  );
}
