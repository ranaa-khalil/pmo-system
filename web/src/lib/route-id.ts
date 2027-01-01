"use client";

import { usePathname } from "next/navigation";

/**
 * The id from the address (/projects/<id>, /clients/<id>, ...).
 * The live site is a static build with one shell page per dynamic route, so the
 * id always comes from the real address, never from the build-time placeholder.
 */
export function useRouteId(): { id: string } {
  const path = usePathname() || (typeof window !== "undefined" ? window.location.pathname : "");
  const parts = path.replace(/\/+$/, "").split("/");
  return { id: decodeURIComponent(parts[parts.length - 1] || "") };
}
