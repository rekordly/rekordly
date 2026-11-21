"use client";

import { Target } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { usePermission } from "@/components/auth/can";
import { ProgressListCard } from "@/components/ui/cards";
import { formatTargetValue, targetKeys, targetsApi } from "@/lib/targets";
import { useWorkspaceModules } from "@/lib/workspace-modules";

export function DashboardTargetsCard({ workspaceId }: { workspaceId: number }) {
  const { isOn } = useWorkspaceModules(workspaceId);
  const canRead = usePermission(["money.view", "reports.view_basic"]);
  const visible = canRead && isOn("budgets");
  const targets = useQuery({
    queryKey: targetKeys.list(workspaceId),
    queryFn: () => targetsApi.list(workspaceId),
    enabled: visible,
  });
  if (!visible) return null;

  const active = (targets.data?.targets ?? []).filter((target) => target.status === "active" && target.days_left > 0);
  return (
    <ProgressListCard
      icon={Target}
      title="Targets"
      meaning="share"
      loading={targets.isPending}
      action={<Link href="/budgets?tab=targets" className="text-sm font-semibold hover:underline">All</Link>}
      empty={targets.isError ? "Could not load targets." : "No active targets."}
      items={active.slice(0, 3).map((target) => ({
        key: String(target.id),
        label: target.name,
        progress: target.percent / 100,
        detail: `${formatTargetValue(target, target.achieved)} / ${formatTargetValue(target, target.amount_minor)}`,
      }))}
    />
  );
}
