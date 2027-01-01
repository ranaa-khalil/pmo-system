"use client";

import { createPortal } from "react-dom";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Bug, Check, CircleDot, Info, Layers, PanelRightClose, Wrench, X, BookOpen, Sparkle } from "lucide-react";
import { formatDate } from "@/lib/dates";
import type { Tone } from "@/lib/types";
import { initials } from "@/lib/selectors";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ── Colour tones (whole class names so Tailwind can see them) ── */

export const TONE: Record<Tone, string> = {
  gray: "bg-tone-gray-bg text-tone-gray",
  red: "bg-tone-red-bg text-tone-red",
  orange: "bg-tone-orange-bg text-tone-orange",
  yellow: "bg-tone-yellow-bg text-tone-yellow",
  green: "bg-tone-green-bg text-tone-green",
  blue: "bg-tone-blue-bg text-tone-blue",
  purple: "bg-tone-purple-bg text-tone-purple",
  pink: "bg-tone-pink-bg text-tone-pink",
};
export const TONE_FILL: Record<Tone, string> = {
  gray: "bg-faint",
  red: "bg-fill-red",
  orange: "bg-fill-orange",
  yellow: "bg-fill-yellow",
  green: "bg-fill-green",
  blue: "bg-fill-blue",
  purple: "bg-fill-purple",
  pink: "bg-fill-pink",
};

/** One colour per status word, used everywhere. */
export const STATUS_TONE: Record<string, Tone> = {
  Todo: "gray", Pending: "gray", "In progress": "blue", Blocked: "red", Done: "green",
  Overdue: "orange", Approval: "purple", Missed: "red", "Due soon": "yellow", "On track": "green",
  Active: "green", "On hold": "yellow", Completed: "gray", Open: "orange", Mitigating: "yellow", Closed: "gray",
  Critical: "red", High: "orange", Medium: "yellow", Low: "gray",
  Healthy: "green", Degraded: "yellow", Down: "red",
  Risk: "orange", Issue: "red", Assumption: "blue", Dependency: "purple",
  Requirements: "gray", Design: "pink", Development: "blue", Testing: "yellow", "Ready for UAT": "green",
  Planning: "gray", "In Progress": "blue", UAT: "purple", "Pre-Release": "orange", Released: "green", "Post-Release": "gray",
  Epic: "purple", Feature: "blue", Story: "green", Bug: "red", Chore: "gray",
  Manual: "gray", Gate: "purple", AI: "blue", Client: "orange", Draft: "yellow", Sent: "green",
  Approved: "green", "Sent back": "orange", Superseded: "gray", Current: "green",
  "Client request": "orange", Internal: "gray", Copilot: "blue",
};

export function Tag({ tone = "gray", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cx("inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded px-2 text-xs font-medium", TONE[tone], className)}>
      {children}
    </span>
  );
}
export const StatusTag = ({ status, className }: { status: string; className?: string }) => <Tag tone={STATUS_TONE[status] ?? "gray"} className={className}>{status}</Tag>;

export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return <span aria-hidden="true" className={cx("inline-block size-2 shrink-0 rounded-full", TONE_FILL[tone], pulse && "anim-pulse")} />;
}

/* ── Buttons ── */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger" | "subtle"; size?: "xs" | "sm" | "md" };
export function Button({ variant = "secondary", size = "md", className, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "press inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium disabled:cursor-not-allowed",
        size === "xs" ? "h-6 px-2 text-xs" : size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]",
        variant === "primary" && "bg-accent text-on-accent shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-accent-hover disabled:bg-hover disabled:text-faint disabled:shadow-none",
        variant !== "primary" && "disabled:opacity-50",
        variant === "secondary" && "border border-line bg-bg text-text hover:bg-hover",
        variant === "ghost" && "text-muted hover:bg-hover hover:text-text",
        variant === "subtle" && "bg-hover text-text hover:bg-active",
        variant === "danger" && "border border-line bg-bg text-tone-red hover:border-tone-red-bg hover:bg-tone-red-bg",
        className,
      )}
    />
  );
}

export function IconButton({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx("press relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted after:absolute after:-inset-1 after:content-[''] hover:bg-hover hover:text-text disabled:opacity-40", className)}
    />
  );
}

/* ── Identity ── */

export function Avatar({ name, tone = "gray", size: asked = 24, ring }: { name: string; tone?: Tone; size?: number; ring?: boolean }) {
  const size = Math.max(20, asked);
  return (
    <span
      aria-hidden="true"
      title={name}
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", TONE[tone], ring && "ring-2 ring-bg")}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
    >
      {initials(name)}
    </span>
  );
}

export function ProjectIcon({ letter, tone, size = 18 }: { letter: string; tone: Tone; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cx("inline-flex shrink-0 items-center justify-center font-semibold", TONE[tone])}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), borderRadius: Math.max(4, size * 0.22) }}
    >
      {letter}
    </span>
  );
}

/** Obelion PMO wordmark; swaps to the dark-background version in dark mode. */
export function Logo({ height = 30, className, markOnly }: { height?: number; className?: string; markOnly?: boolean }) {
  if (markOnly) {
    return (
      <span className={cx("inline-flex shrink-0", className)} style={{ height, width: height }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/mark-light.svg" alt="Obelion PMO" width={height} height={height} className="block dark:hidden" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/mark-dark.svg" alt="Obelion PMO" width={height} height={height} className="hidden dark:block" />
      </span>
    );
  }
  const width = Math.round((height * 450) / 96);
  return (
    <span className={cx("inline-flex shrink-0", className)} style={{ height, width }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-light.svg" alt="Obelion PMO" width={width} height={height} className="block dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-dark.svg" alt="Obelion PMO" width={width} height={height} className="hidden dark:block" />
    </span>
  );
}

/* ── Page structure ── */

export function PageHeader({ eyebrow, title, lead, icon, actions }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; icon?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {icon}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          {eyebrow && <div className="mb-1.5 text-[13px] text-muted">{eyebrow}</div>}
          <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em] sm:text-[34px]">{title}</h1>
          {lead && <p className="mt-1.5 text-[15px] text-muted">{lead}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ children, right, hint }: { children: ReactNode; right?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line pb-2.5">
      <h2 className="text-lg font-semibold">{children}</h2>
      {hint && <span className="text-[13px] text-muted">{hint}</span>}
      <span className="flex-1" />
      {right}
    </div>
  );
}

export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx("rounded-lg border border-line bg-bg", className)}>
      {children}
    </div>
  );
}

/* ── Tabs with a sliding underline ── */

export interface TabDef<T extends string> {
  id: T;
  label: string;
  count?: number;
  group?: string;
  icon?: ReactNode;
}

export function Tabs<T extends string>({ tabs, value, onChange, label, className, size = "md" }: { tabs: TabDef<T>[]; value: T; onChange: (v: T) => void; label: string; className?: string; size?: "sm" | "md" }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
    if (el) setBar({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, tabs.length]);

  return (
    <div ref={wrap} role="tablist" aria-label={label} className={cx("no-scrollbar relative flex items-end gap-0.5 overflow-x-auto border-b border-line", className)}>
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <div key={t.id} className="flex shrink-0 items-end">
            <button
              role="tab"
              type="button"
              data-tab={t.id}
              aria-selected={on}
              onClick={() => onChange(t.id)}
              className={cx(
                "flex items-center gap-1.5 rounded-t-md px-2.5 transition-colors",
                size === "sm" ? "pb-2 pt-1 text-[13px]" : "pb-2.5 pt-1.5 text-sm",
                on ? "font-medium text-text" : "text-muted hover:text-text",
              )}
            >
              {t.icon && <span className={cx("flex shrink-0 transition-colors", on ? "text-text" : "text-faint")}>{t.icon}</span>}
              {t.label}
              {t.count !== undefined && <span className={cx("text-xs tabular-nums", on ? "text-muted" : "text-faint")}>{t.count}</span>}
            </button>
          </div>
        );
      })}
      {bar && <span aria-hidden="true" className="absolute bottom-0 h-0.5 rounded-full bg-text transition-all duration-200 ease-out" style={{ left: bar.left, width: bar.width }} />}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md bg-hover p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx("press flex h-7 items-center gap-1.5 rounded px-2.5 text-[13px]", value === o.id ? "bg-bg font-medium text-text shadow-card" : "text-muted hover:text-text")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx("press h-7 shrink-0 rounded-full border px-2.5 text-[13px]", on ? "border-text bg-text text-bg" : "border-line text-muted hover:bg-hover hover:text-text")}
    >
      {children}
    </button>
  );
}

/* ── Feedback blocks ── */

export function Callout({ tone = "orange", icon, children, action }: { tone?: Tone; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  const iconTone = tone === "orange" ? "text-tone-orange" : tone === "red" ? "text-tone-red" : tone === "green" ? "text-tone-green" : tone === "purple" ? "text-tone-purple" : "text-tone-blue";
  return (
    <div role="note" className="anim-enter flex flex-wrap items-start gap-3 rounded-lg bg-callout px-4 py-3.5">
      {icon && <span className={cx("mt-0.5 shrink-0", iconTone)}>{icon}</span>}
      <div className="min-w-[220px] flex-1 text-sm leading-relaxed">{children}</div>
      {action}
    </div>
  );
}

export function StatCard({ label, value, unit, caption, tone, onClick, href }: { label: ReactNode; value: ReactNode; unit?: string; caption?: ReactNode; tone?: "red" | "green"; onClick?: () => void; href?: string }) {
  const inner = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className={cx("mt-1 text-2xl font-semibold tabular-nums", tone === "red" && "text-tone-red", tone === "green" && "text-tone-green")}>
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-muted">{unit}</span>}
      </div>
      {caption && <div className="mt-0.5 truncate text-xs text-muted">{caption}</div>}
    </>
  );
  const cls = "block rounded-lg border border-line px-4 py-3.5 text-left";
  if (href) return <a href={href} className={cx(cls, "lift hover:border-faint")}>{inner}</a>;
  if (onClick) return <button type="button" onClick={onClick} className={cx(cls, "lift w-full hover:border-faint")}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

export function Progress({ value, tone = "blue", label, className }: { value: number; tone?: Tone; label?: string; className?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className={cx("h-1.5 overflow-hidden rounded-full bg-tone-gray-bg", className)}>
      <div className={cx("anim-grow h-full rounded-full transition-[width] duration-500 ease-out", TONE_FILL[tone])} style={{ width: `${Math.max(2, value * 100)}%` }} />
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="anim-fade flex flex-col items-center gap-2 rounded-lg border border-dashed border-line px-6 py-10 text-center">
      {icon && <div className="mb-1 text-faint">{icon}</div>}
      <div className="text-sm font-medium">{title}</div>
      {body && <p className="max-w-md text-[13px] text-muted">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PropertyList({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-y-0.5 text-sm sm:grid-cols-[150px_minmax(0,1fr)]">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="py-1.5 text-muted">{r.label}</dt>
          <dd className="flex min-h-8 min-w-0 items-center py-1">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ── Skeletons (slow shimmer) ── */

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" className={cx("skeleton", className)} style={style} />;
}

export function PageSkeleton({ variant = "default" }: { variant?: "default" | "table" | "board" | "project" }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-7">
      {variant === "project" && <Skeleton className="size-12 rounded-xl" />}
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-[min(520px,90%)]" />
      </div>
      {variant === "project" && (
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex gap-6">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-48" />
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-4 border-b border-line pb-3">
        {[64, 80, 72, 90, 60].map((w, i) => (
          <Skeleton key={i} className="h-4" style={{ width: w }} />
        ))}
      </div>
      {variant === "board" ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[0, 1, 2, 3].map((c) => (
            <div key={c} className="flex flex-col gap-2.5">
              <Skeleton className="h-5 w-24" />
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-20 w-full rounded-lg" />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <>
          {variant !== "table" && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[84px] rounded-lg" />
              ))}
            </div>
          )}
          <div className="flex flex-col gap-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-4 flex-[3]" />
                <Skeleton className="h-4 flex-1" />
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ── Form controls ── */

const fieldCls =
  "h-8 rounded-md border border-line bg-bg px-2.5 text-sm text-text placeholder:text-faint transition-[border-color,box-shadow] duration-150 hover:border-faint focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_14%,transparent)] focus:outline-none disabled:opacity-60";
const widthOf = (c?: string) => (c && /(^|\s)w-/.test(c) ? "" : "w-full");

export function Field({ label, hint, children, optional }: { label: string; hint?: string; optional?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
        {optional && <span className="ml-1 font-normal text-faint">optional</span>}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(fieldCls, widthOf(props.className), props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(fieldCls, "h-auto min-h-[76px] py-2 leading-relaxed", widthOf(props.className), props.className)} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cx(fieldCls, widthOf(className), "cursor-pointer pr-7", className)}>
      {children}
    </select>
  );
}

/** Looks like text until hovered — for quick edits in tables. */
export function InlineSelect({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={cx("inline-select h-7 max-w-full cursor-pointer rounded border border-transparent bg-transparent px-1.5 text-sm text-text transition-colors hover:bg-hover focus:border-line focus:bg-bg focus:outline-none", className)}
    >
      {children}
    </select>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-50", checked ? "bg-accent" : "bg-tone-gray-bg")}
    >
      <span className={cx("inline-block size-4 rounded-full bg-white shadow transition-transform duration-200 ease-out", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, className }: { checked: boolean; onChange: () => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={cx(
        "press inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors",
        checked ? "border-accent bg-accent text-on-accent" : "border-faint hover:border-muted",
        className,
      )}
    >
      {checked && <Check size={12} strokeWidth={3} className="anim-pop" />}
    </button>
  );
}

/* ── Overlays ── */

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cx("m-auto rounded-xl border border-line bg-bg p-0 text-text shadow-pop backdrop:bg-overlay", wide ? "w-[min(720px,calc(100vw-32px))]" : "w-[min(520px,calc(100vw-32px))]")}
    >
      {open && (
        <>
          <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
            <h2 className="flex-1 text-base font-semibold">{title}</h2>
            <IconButton label="Close" onClick={onClose} className="size-7">
              <X size={16} />
            </IconButton>
          </div>
          <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

/** Side panel that slides in from the right (item details, Copilot). */
export function Drawer({ open, onClose, title, children, footer, width = 560, label }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number; label?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  // Portal to <body>: an animated (transformed) page would otherwise trap the
  // fixed overlay inside the content area and leave the sidebar/header unshaded.
  return createPortal(
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={label ?? (typeof title === "string" ? title : "Details")}>
      <button aria-label="Close panel" className="anim-fade absolute inset-0 bg-overlay/60" onClick={onClose} />
      <aside className="anim-drawer absolute inset-y-0 right-0 flex w-full flex-col border-l border-line bg-bg shadow-pop" style={{ maxWidth: width }}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">{title}</div>
          <IconButton label="Close panel" onClick={onClose} className="size-7">
            <PanelRightClose size={16} />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

/** Small dropdown menu anchored to its trigger. */
export function Menu({ trigger, children, align = "left", up }: { trigger: (p: { open: boolean; toggle: () => void }) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div
          role="menu"
          className={cx(
            "anim-scale absolute z-50 min-w-[220px] rounded-lg border border-line bg-bg p-1 shadow-pop",
            align === "right" ? "right-0" : "left-0",
            up ? "bottom-full mb-1.5" : "top-full mt-1.5",
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, onClick, danger, hint }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; hint?: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cx("flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-hover", danger ? "text-tone-red" : "text-text")}
    >
      {icon && <span className="flex w-4 justify-center text-muted">{icon}</span>}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-xs text-faint">{hint}</span>}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-side px-1 font-sans text-[11px] text-muted">{children}</kbd>;
}

/* ── Help: plain-language tooltips for product terms ── */

export const GLOSSARY: Record<string, string> = {
  gate: "A checkpoint between release phases. The named gate-keeper approves it once every readiness check passes.",
  "gate-keeper": "The role that approves a release leaving its current phase, e.g. QA Lead approves leaving Testing.",
  raid: "Risks, assumptions, issues and dependencies: anything that could stop the project, scored by severity × probability.",
  drift: "A release that is past its target date or carrying unfinished, blocked or unagreed work.",
  chain: "Vision → objectives → KPIs → milestones → releases → items. Every link should connect, so all work traces back to why it exists.",
  scope: "A snapshot of the items the client agreed to. Anything added or dropped after it is flagged before UAT.",
  sod: "Separation of duties: one person shouldn't approve their own work at more than one gate.",
  health: "A 0–100% score from overdue work, blockers, open high risks and KPIs off target.",
  evidence: "A link to the proof a check needs, such as a signed UAT document or a test report.",
};

/** Small ⓘ with a hover/focus tooltip that explains a term. */
export function Hint({ term, text, side = "top" }: { term?: keyof typeof GLOSSARY | string; text?: string; side?: "top" | "bottom" }) {
  const body = text ?? (term ? GLOSSARY[term] : "");
  if (!body) return null;
  return (
    <span className="group/hint relative inline-flex align-middle">
      <button type="button" aria-label={body} className="inline-flex size-5 items-center justify-center rounded text-faint transition-colors hover:text-muted focus-visible:text-muted">
        <Info size={13} />
      </button>
      <span
        role="tooltip"
        className={cx(
          "anim-fade pointer-events-none absolute left-1/2 z-50 hidden w-64 max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-md bg-text px-2.5 py-2 text-xs font-normal normal-case leading-relaxed tracking-normal text-bg shadow-pop group-focus-within/hint:block group-hover/hint:block",
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
        )}
      >
        {body}
      </span>
    </span>
  );
}

/** Tooltip wrapper for any element (counts, avatars, icons). */
export function Tip({ text, children, className }: { text: string; children: ReactNode; className?: string }) {
  return (
    <span className={cx("group/tip relative inline-flex", className)}>
      {children}
      <span role="tooltip" className="anim-fade pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-text px-2 py-1 text-xs font-normal text-bg shadow-pop group-hover/tip:block">
        {text}
      </span>
    </span>
  );
}

/* ── Priority & type as quiet icons (colour is kept for problems) ── */

const PRIORITY_BARS: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
export function PriorityIcon({ priority, showLabel }: { priority: string; showLabel?: boolean }) {
  const n = PRIORITY_BARS[priority] ?? 0;
  const critical = priority === "Critical";
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted" title={`${priority} priority`} aria-label={`${priority} priority`}>
      <span aria-hidden="true" className="inline-flex h-3 items-end gap-[2px]">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cx("w-[3px] rounded-[1px]", i <= n ? (critical ? "bg-tone-red" : "bg-muted") : "bg-tone-gray-bg")} style={{ height: 3 + i * 2.25 }} />
        ))}
      </span>
      {showLabel && <span className={critical ? "text-tone-red" : undefined}>{priority}</span>}
    </span>
  );
}

const TYPE_ICON: Record<string, (p: { size: number }) => ReactNode> = {
  Epic: ({ size }) => <Layers size={size} />,
  Feature: ({ size }) => <Sparkle size={size} />,
  Story: ({ size }) => <BookOpen size={size} />,
  Bug: ({ size }) => <Bug size={size} />,
  Chore: ({ size }) => <Wrench size={size} />,
};
/** Item type as an icon; only Bugs carry colour. */
export function TypeIcon({ type, size = 14 }: { type: string; size?: number }) {
  const I = TYPE_ICON[type] ?? (({ size: s }: { size: number }) => <CircleDot size={s} />);
  return (
    <span title={type} aria-label={type} className={cx("inline-flex shrink-0", type === "Bug" ? "text-tone-red" : type === "Epic" ? "text-tone-purple" : "text-faint")}>
      <I size={size} />
    </span>
  );
}

/** One signal per item: Blocked beats Overdue beats nothing. */
export function SignalTag({ blocked, overdue }: { blocked?: boolean; overdue?: boolean }) {
  if (blocked) return <Tag tone="red">Blocked</Tag>;
  if (overdue) return <Tag tone="orange">Overdue</Tag>;
  return null;
}

/* ── Date field that reads the same as the rest of the app (10 Dec 2026) ── */

export function DateInput({ value, onChange, label, className, min }: { value: string; onChange: (v: string) => void; label: string; className?: string; min?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className={cx("relative inline-flex", className ?? "w-full")}>
      <button
        type="button"
        aria-label={`${label}: ${value ? formatDate(value) : "not set"}. Change date`}
        onClick={() => {
          const el = ref.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
        className={cx(fieldCls, "flex w-full items-center justify-between gap-2 text-left", !value && "text-faint")}
      >
        <span className="truncate">{value ? formatDate(value) : "Pick a date"}</span>
        <CalendarGlyph />
      </button>
      <input ref={ref} type="date" tabIndex={-1} aria-hidden="true" value={value} min={min} onChange={(e) => onChange(e.target.value)} className="pointer-events-none absolute inset-0 opacity-0" />
    </span>
  );
}
function CalendarGlyph() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-faint">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

/* ── Confirm before actions that are hard to take back ── */

export function ConfirmModal({ open, title, body, confirm, danger, onConfirm, onClose }: { open: boolean; title: string; body: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            autoFocus
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-muted">{body}</div>
    </Modal>
  );
}

/** Button that asks first. */
export function ConfirmButton({ title, body, confirm, danger, onConfirm, children, ...btn }: Omit<BtnProps, "onClick" | "title"> & { title: string; body: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button {...btn} onClick={() => setOpen(true)}>{children}</Button>
      <ConfirmModal open={open} title={title} body={body} confirm={confirm} danger={danger} onConfirm={onConfirm} onClose={() => setOpen(false)} />
    </>
  );
}

/** Field-level message shown as you type. */
export function FieldError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="anim-fade text-xs text-tone-red">{children}</p>;
}

/** Brief “Saved” tick that appears after a change and fades out. */
export function SavedTick({ signal }: { signal: unknown }) {
  const [show, setShow] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setShow(true);
    const t = window.setTimeout(() => setShow(false), 1400);
    return () => window.clearTimeout(t);
  }, [signal]);
  return (
    <span aria-live="polite" className={cx("inline-flex items-center gap-1 text-xs transition-opacity duration-300", show ? "text-tone-green opacity-100" : "text-faint opacity-100")}>
      {show ? <><Check size={12} /> Saved</> : "Changes save as you go"}
    </span>
  );
}

/** Edge fade that tells you a row scrolls sideways. */
export function ScrollFade({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);
  return (
    <div className="relative">
      <div ref={ref} className={cx("overflow-x-auto", className)}>{children}</div>
      <div aria-hidden="true" className={cx("pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-bg to-transparent transition-opacity", edges.left ? "opacity-100" : "opacity-0")} />
      <div aria-hidden="true" className={cx("pointer-events-none absolute inset-y-0 right-0 w-14 bg-gradient-to-l from-bg to-transparent transition-opacity", edges.right ? "opacity-100" : "opacity-0")} />
    </div>
  );
}
