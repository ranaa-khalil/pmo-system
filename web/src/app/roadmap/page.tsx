"use client";

import { AreaGate } from "@/components/area-gate";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Page } from "@/components/shell";
import { Button, ProjectIcon, cx } from "@/components/ui";
import { useStore } from "@/lib/store";
import { formatDate, monthShort, parseISO, todayISO } from "@/lib/dates";
import { byId, isShipped, milestoneState, releaseDaysLate } from "@/lib/selectors";

type Marker = { key: string; x: number; label: string; kind: "milestone" | "release"; state: string; date: string; level: number };

const DOT: Record<string, string> = {
  Done: "bg-faint",
  Missed: "bg-fill-red",
  "Due soon": "bg-fill-yellow",
  "On track": "bg-fill-green",
  Late: "bg-fill-red",
  Planned: "bg-fill-blue",
  Released: "bg-faint",
};

export default function RoadmapPage() {
  return (
    <AreaGate area="plan" title="Roadmap">
      <Roadmap />
    </AreaGate>
  );
}

function Roadmap() {
  const { state } = useStore();
  const today = todayISO();
  const [zoom, setZoom] = useState<"month" | "quarter">("month");
  const mw = zoom === "month" ? 96 : 44; // px per month
  const scroller = useRef<HTMLDivElement>(null);

  const { start, months } = useMemo(() => {
    const dates = [today, ...state.milestones.map((m) => m.date), ...state.releases.map((r) => r.targetDate)].sort();
    const s = parseISO(dates[0]!);
    const e = parseISO(dates[dates.length - 1]!);
    const startD = new Date(s.getFullYear(), s.getMonth(), 1);
    const count = (e.getFullYear() - startD.getFullYear()) * 12 + (e.getMonth() - startD.getMonth()) + 2;
    return { start: startD, months: count };
  }, [state.milestones, state.releases, today]);

  const xOf = (iso: string) => {
    const d = parseISO(iso);
    const m = (d.getFullYear() - start.getFullYear()) * 12 + (d.getMonth() - start.getMonth());
    const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return (m + (d.getDate() - 0.5) / dim) * mw;
  };
  const todayX = xOf(today);
  const width = months * mw;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, todayX - el.clientWidth / 2 + 110);
  }, [todayX, zoom]);

  const rows = state.projects.map((p) => {
    const raw: Omit<Marker, "level">[] = [
      ...state.milestones
        .filter((m) => m.projectId === p.id)
        .map((m) => ({ key: m.id, x: xOf(m.date), label: m.title, kind: "milestone" as const, state: milestoneState(m, today), date: m.date })),
      ...state.releases
        .filter((r) => r.projectId === p.id)
        .map((r) => ({
          key: r.id,
          x: xOf(r.targetDate),
          label: `v${r.version}`,
          kind: "release" as const,
          state: isShipped(r) ? "Released" : releaseDaysLate(r) > 0 ? "Late" : "Planned",
          date: r.targetDate,
        })),
    ].sort((a, b) => a.x - b.x);
    // Stagger labels that would collide.
    const lastX: number[] = [];
    const markers: Marker[] = raw.map((m) => {
      let level = 0;
      while (lastX[level] !== undefined && m.x - lastX[level]! < 150) level++;
      lastX[level] = m.x;
      return { ...m, level };
    });
    const levels = Math.max(1, ...markers.map((m) => m.level + 1));
    return { p, markers, height: markers.length ? 20 + levels * 34 + 8 : 56 };
  });

  return (
    <Page width="wide" crumbs={[{ label: "Roadmap" }]} skeleton="table">
      <div>
        <h1 className="text-[32px] font-bold leading-tight tracking-[-0.02em] sm:text-4xl">Roadmap</h1>
        <p className="mt-2 text-base text-muted">
          Milestones and release targets across all {state.projects.length} projects, {monthShort(start.getMonth())} {start.getFullYear()} onward.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Zoom">
            {(["month", "quarter"] as const).map((z) => (
              <button
                key={z}
                type="button"
                aria-pressed={zoom === z}
                onClick={() => setZoom(z)}
                className={cx("h-7 rounded px-2.5 text-[13px]", zoom === z ? "bg-active font-medium" : "text-muted hover:text-text")}
              >
                {z === "month" ? "Months" : "Quarters"}
              </button>
            ))}
          </div>
          <Button
            onClick={() => {
              const el = scroller.current;
              if (el) el.scrollTo({ left: Math.max(0, todayX - el.clientWidth / 2 + 110), behavior: "smooth" });
            }}
          >
            Jump to today
          </Button>
          <div className="flex-1" />
          <Legend dot="bg-fill-green" diamond>On track</Legend>
          <Legend dot="bg-fill-yellow" diamond>Due soon</Legend>
          <Legend dot="bg-fill-red" diamond>Missed</Legend>
          <Legend dot="bg-faint" diamond>Done</Legend>
          <Legend dot="bg-fill-blue">Release target</Legend>
        </div>

        <div ref={scroller} className="overflow-x-auto rounded-lg border border-line">
          <div style={{ width: width + 220 }} className="relative">
            {/* Header */}
            <div className="sticky top-0 z-10 flex border-b border-line bg-bg text-xs text-muted">
              <div className="sticky left-0 z-10 w-[220px] shrink-0 border-r border-line bg-bg px-3.5 py-2.5">Project</div>
              {Array.from({ length: months }, (_, i) => {
                const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
                const isNow = d.getFullYear() === parseISO(today).getFullYear() && d.getMonth() === parseISO(today).getMonth();
                const showLabel = zoom === "month" || d.getMonth() % 3 === 0;
                return (
                  <div key={i} style={{ width: mw }} className={cx("shrink-0 border-r border-line px-1.5 py-2.5 whitespace-nowrap", isNow && "font-semibold text-text")}>
                    {showLabel && (zoom === "quarter" ? `Q${Math.floor(d.getMonth() / 3) + 1} ’${String(d.getFullYear()).slice(2)}` : d.getMonth() === 0 || i === 0 ? `${monthShort(d.getMonth())} ’${String(d.getFullYear()).slice(2)}` : monthShort(d.getMonth()))}
                  </div>
                );
              })}
            </div>

            {rows.map(({ p, markers, height }) => {
              const client = byId(state.clients, p.clientId);
              return (
                <div key={p.id} className="flex border-b border-line last:border-b-0">
                  <Link href={`/projects/${p.id}`} className="sticky left-0 z-[5] flex w-[220px] shrink-0 items-center gap-2.5 border-r border-line bg-bg px-3.5 py-3 hover:bg-side">
                    <ProjectIcon letter={p.letter} tone={p.tone} size={22} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted">{client?.name}</span>
                    </span>
                  </Link>
                  <div className="relative shrink-0" style={{ width, height }}>
                    {/* month gridlines */}
                    {Array.from({ length: months }, (_, i) => (
                      <div key={i} className="absolute inset-y-0 border-r border-line/60" style={{ left: (i + 1) * mw - 1 }} aria-hidden="true" />
                    ))}
                    <div className="absolute inset-y-0 w-0.5 bg-fill-red/70" style={{ left: todayX }} aria-hidden="true" />
                    {markers.length === 0 ? (
                      <div className="sticky left-[236px] flex h-full w-max items-center gap-1 pl-4 text-[13px] text-muted">
                        No milestones yet ·{" "}
                        <Link href={`/projects/${p.id}?tab=milestones`} className="text-link hover:underline">
                          Add one
                        </Link>
                      </div>
                    ) : (
                      markers.map((m) => (
                        <div
                          key={m.key}
                          className="absolute flex -translate-x-1/2 flex-col items-center gap-1"
                          style={{ left: m.x, top: 12 + m.level * 34 }}
                          title={`${m.label} · ${formatDate(m.date)} · ${m.state}`}
                        >
                          <span className={cx("size-2.5", m.kind === "milestone" ? "rotate-45" : "rounded-full", DOT[m.state])} aria-hidden="true" />
                          <span className={cx("whitespace-nowrap text-[11px]", m.state === "Missed" || m.state === "Late" ? "font-medium text-tone-red" : "text-muted")}>
                            {m.label}
                            {(m.state === "Missed" || m.state === "Late") && ` · ${m.state.toLowerCase()}`}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-[13px] text-muted">The red line is today, {formatDate(today)}. Diamonds are milestones; dots are release targets.</p>
      </div>
    </Page>
  );
}

function Legend({ dot, diamond, children }: { dot: string; diamond?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
      <span className={cx("size-2.5", diamond ? "rotate-45" : "rounded-full", dot)} aria-hidden="true" />
      {children}
    </span>
  );
}
