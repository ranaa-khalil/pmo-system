"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** useState that remembers its value in this browser (filters, views, toggles). */
export function usePersistentState<T>(key: string, initial: T, opts: { skipRestore?: boolean } = {}): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef(false);
  useEffect(() => {
    loaded.current = false;
    if (!opts.skipRestore) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const saved = JSON.parse(raw);
          // Merge saved objects over the defaults; anything else (a tab id, a number) is used as it is.
          const isObj = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x);
          setValue((isObj(initial) && isObj(saved) ? { ...(initial as object), ...saved } : saved) as T);
        }
      } catch {
        /* ignore */
      }
    }
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [key],
  );
  return [value, set];
}

/** ↑/↓ (or j/k) moves through rows, Enter opens, x toggles selection. Ignores typing in fields. */
export function useListKeys<T extends { id: string }>(rows: T[], onOpen: (id: string) => void, onToggle?: (id: string) => void) {
  const [cursor, setCursor] = useState<number>(-1);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("dialog[open], [role=dialog]")) return;
      const n = rowsRef.current.length;
      if (!n) return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        setCursor((c) => Math.min(n - 1, c + 1));
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        setCursor((c) => Math.max(0, c - 1));
      } else if (e.key === "Enter") {
        setCursor((c) => {
          const r = rowsRef.current[c];
          if (r) onOpen(r.id);
          return c;
        });
      } else if (e.key === "x" && onToggle) {
        setCursor((c) => {
          const r = rowsRef.current[c];
          if (r) onToggle(r.id);
          return c;
        });
      } else if (e.key === "Escape") setCursor(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen, onToggle]);
  useEffect(() => {
    if (cursor < 0) return;
    document.querySelector(`[data-row-index="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  return { cursor, setCursor };
}
