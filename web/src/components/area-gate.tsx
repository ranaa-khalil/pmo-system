"use client";

import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { Page } from "@/components/shell";
import { EmptyState } from "@/components/ui";
import { useMe, useStore } from "@/lib/store";
import { areaLevel } from "@/lib/selectors";
import type { PermArea } from "@/lib/types";

/** Shows the page only when the person's role includes the area. */
export function AreaGate({ area, title, children }: { area: PermArea; title: string; children: ReactNode }) {
  const { fullState } = useStore();
  const me = useMe();
  if (areaLevel(fullState, me.id, area) === "none") {
    return (
      <Page crumbs={[{ label: title }]}>
        <EmptyState icon={<Lock size={22} />} title={`Your role doesn't include ${title}`} body="Ask a Company Admin if you need access." />
      </Page>
    );
  }
  return <>{children}</>;
}
