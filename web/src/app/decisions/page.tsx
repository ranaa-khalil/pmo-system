"use client";

import { AreaGate } from "@/components/area-gate";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Page } from "@/components/shell";
import { DecisionLog } from "@/components/decision-log";
import { PageHeader } from "@/components/ui";
import { useStore } from "@/lib/store";

function DecisionsView() {
  const { state } = useStore();
  const focus = useSearchParams().get("d");
  const current = state.decisions.filter((d) => !d.supersededBy).length;
  return (
    <Page crumbs={[{ label: "Decisions" }]} skeleton="table">
      <PageHeader title="Decisions" lead={`${state.decisions.length} recorded across all projects · ${current} current · gate sign-offs are added automatically`} />
      <DecisionLog focusId={focus} />
    </Page>
  );
}

export default function DecisionsPage() {
  return (
    <AreaGate area="decisions" title="Decisions">
      <Suspense>
        <DecisionsView />
      </Suspense>
    </AreaGate>
  );
}
