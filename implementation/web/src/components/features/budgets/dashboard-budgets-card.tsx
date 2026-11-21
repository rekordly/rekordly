"use client";

import { ChartBar } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { usePermission } from "@/components/auth/can";
import { ProgressListCard } from "@/components/ui/cards";
import { budgetKeys, budgetPlansApi } from "@/lib/budgets";
import { formatMinorAmount } from "@/lib/money";
import { useWorkspaceModules } from "@/lib/workspace-modules";

export function DashboardBudgetsCard({ workspaceId }: { workspaceId: number }) {
  const { isOn } = useWorkspaceModules(workspaceId);
  const canRead = usePermission(["money.view", "reports.view_basic"]);
  const visible = canRead && isOn("budgets");
  const lines = useQuery({
    queryKey: budgetKeys.dashboard(workspaceId),
    queryFn: () => budgetPlansApi.dashboard(workspaceId),
    enabled: visible,
  });
  if (!visible) return null;

  return (
    <ProgressListCard
      icon={ChartBar}
      title="Budgets"
      loading={lines.isPending}
      action={<Link href="/budgets" className="text-sm font-semibold hover:underline">All</Link>}
      empty={lines.isError ? "Could not load budgets." : "No active budget lines."}
      items={(lines.data ?? []).map((line) => ({
        key: `${line.budget_id}:${line.line_id}`,
        label: line.line_name,
        progress: line.usage_basis_points / 10000,
        detail: `${formatMinorAmount(line.spent_minor, line.currency, line.currency_exponent)} / ${formatMinorAmount(line.limit_minor, line.currency, line.currency_exponent)}`,
      }))}
    />
  );
}
