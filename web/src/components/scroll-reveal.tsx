"use client";

import { useEffect } from "react";

/** Shows a scrollbar only while its element is scrolling, then hides it again. */
export function ScrollReveal() {
  useEffect(() => {
    const timers = new WeakMap<Element, number>();
    const onScroll = (e: Event) => {
      const el = e.target === document ? document.documentElement : (e.target as Element);
      if (!(el instanceof Element)) return;
      el.classList.add("is-scrolling");
      const t = timers.get(el);
      if (t) window.clearTimeout(t);
      timers.set(el, window.setTimeout(() => el.classList.remove("is-scrolling"), 900));
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
  return null;
}
