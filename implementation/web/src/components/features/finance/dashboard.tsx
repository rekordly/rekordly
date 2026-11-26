"use client";

// /dashboard: picks the right home for the workspace in view.
// Business and Personal get card dashboards; "All spaces" gets the owner overview.

import { useState } from "react";

import { Segmented } from "@/components/ui/page";
import { useActiveWorkspace } from "@/stores/workspace-store";

import { AllSpacesOverview } from "../personal/all-spaces-overview";
import { PersonalDashboard } from "../personal/personal-dashboard";
import { BusinessDashboard } from "./business-dashboard";
import { type DashboardPeriod } from "./dashboard-parts";

export function Dashboard() {
  const { mode, inScope } = useActiveWorkspace();
  const [period, setPeriod] = useState<DashboardPeriod>("1");
  const [shownId, setShownId] = useState("");
  const shown = inScope.find((workspace) => String(workspace.id) === shownId) ?? inScope[0];

  if (mode === "all") return <AllSpacesOverview />;

  if (!shown) return null;

  return (
    <div className="space-y-4">
      {inScope.length > 1 ? (
        <Segmented
          aria-label="Space"
          options={inScope.map((workspace) => ({ key: String(workspace.id), label: workspace.name }))}
          value={String(shown.id)}
          onChange={setShownId}
        />
      ) : null}
      {shown.kind === "personal" ? (
        <PersonalDashboard key={shown.id} workspace={shown} period={period} onPeriodChange={setPeriod} />
      ) : (
        <BusinessDashboard key={shown.id} workspace={shown} period={period} onPeriodChange={setPeriod} />
      )}
    </div>
  );
}
