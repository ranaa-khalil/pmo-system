"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { StoreProvider, useStore } from "@/lib/store";
import { AdminProvider, useAdmin } from "@/lib/admin-store";
import { AdminShell } from "@/components/admin/shell";
import { ThemeProvider } from "@/lib/theme";
import { AppShell } from "@/components/shell";
import { ScrollReveal } from "@/components/scroll-reveal";
import { Skeleton } from "@/components/ui";

const PUBLIC = ["/login"];

function Loading() {
  return (
    <div className="flex min-h-dvh" aria-busy="true" aria-label="Loading">
      <div className="hidden w-60 shrink-0 flex-col gap-3 border-r border-line bg-side p-4 lg:flex">
        <Skeleton className="h-6 w-32" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-4 w-40" />
        ))}
      </div>
      <div className="flex-1" />
    </div>
  );
}

/**
 * Data and the session load from the server first. Screens render
 * only after they load, so server and browser output match, and anyone
 * not signed in is sent to the login page.
 */
function Gate({ children }: { children: ReactNode }) {
  const { ready: storeReady, session, fullState } = useStore();
  const sessionUser = fullState.users.find((u) => u.id === session);
  const isClient = sessionUser?.role === "Client";
  const admin = useAdmin();
  const ready = storeReady && admin.ready;
  const pathname = usePathname();
  const router = useRouter();
  const isPublic = PUBLIC.includes(pathname);
  const isPortal = pathname === "/portal" || pathname.startsWith("/portal/");
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  useEffect(() => {
    if (!ready) return;
    if (isPortal) {
      // Clients sign in on the same screen. Staff may open the portal only as a preview of a client.
      const preview = new URLSearchParams(window.location.search).get("as");
      if (!session) router.replace("/login?next=/portal");
      else if (!isClient && !preview) router.replace("/");
      return;
    }
    if (isAdmin) {
      // The platform admin console needs a platform admin session.
      if (!admin.me) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!session && !isPublic) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    if (session && isPublic) router.replace(isClient ? "/portal" : "/");
    // Clients never see the internal app.
    if (session && isClient && !isPublic) router.replace("/portal");
  }, [ready, session, isClient, admin.me, isPublic, isPortal, isAdmin, pathname, router]);

  if (!ready) return <Loading />;
  if (isAdmin) return admin.me ? <AdminShell>{children}</AdminShell> : <Loading />;
  // The client portal has its own sign-in and no staff chrome.
  if (isPortal) return <>{children}</>;
  if (isPublic) return session ? <Loading /> : <>{children}</>;
  if (!session || isClient) return <Loading />;
  return <AppShell>{children}</AppShell>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <StoreProvider>
        <AdminProvider>
          <ScrollReveal />
          <Gate>{children}</Gate>
        </AdminProvider>
      </StoreProvider>
    </ThemeProvider>
  );
}
