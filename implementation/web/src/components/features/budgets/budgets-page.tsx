"use client";

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { HeaderActions } from "@/components/ui/actions-menu";

// Budgets: spending limits per plan. A table on large screens, compact cards on
// phones; tap a plan to see each line's limit, spending and what's left.

import { ChartBar, CheckCircle, Coins, Plus, Wallet, WarningCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { PickerDrawer } from "@/components/ui/form-kit";
import { budgetKeys, budgetPlansApi, type BudgetPlan } from "@/lib/budgets";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { BudgetProgressBar } from "./budget-progress-bar";

const repeatText: Record<BudgetPlan["repeat"], string> = {
  none: "", weekly: "Repeats weekly", monthly: "Repeats monthly", quarterly: "Repeats quarterly", yearly: "Repeats yearly",
};
const statusLabel: Record<BudgetPlan["status"], string> = { draft: "Draft", active: "Active", completed: "Completed", archived: "Archived" };
const statusTone = (status: BudgetPlan["status"]) => (status === "active" ? "success" : status === "draft" ? "warning" : "neutral") as "success" | "warning" | "neutral";

const big = (value: string) => (/^-?\d+$/.test(value) ? BigInt(value) : BigInt(0));
const planMoney = (plan: BudgetPlan, minor: string | bigint) => formatMinorAmount(String(minor), plan.currency, plan.currency_exponent);
/** Spent as a percent of the limit, from minor units (no floats on money). */
const usedPercent = (spent: string, limit: string) => {
  const cap = big(limit);
  return cap > BigInt(0) ? Number((big(spent) * BigInt(10000)) / cap) / 100 : 0;
};

function LeftAmount({ plan, left }: { plan: BudgetPlan; left: string }) {
  const value = big(left);
  return value < BigInt(0)
    ? <StatusPill tone="danger">{planMoney(plan, -value)} over</StatusPill>
    : <span className="tabular font-semibold">{planMoney(plan, value)} left</span>;
}

function PlanCard({ plan, onOpen }: { plan: BudgetPlan; onOpen: () => void }) {
  const over = big(plan.left_minor) < BigInt(0);
  return (
    <button type="button" onClick={onOpen} className="w-full cursor-pointer rounded-2xl border border-border bg-surface p-4 text-left transition-colors hover:bg-surface-secondary">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">{plan.name}</p>
          <p className="mt-0.5 text-[12px] text-muted">{formatDate(plan.start_date)} – {formatDate(plan.end_date)}</p>
        </div>
        <StatusPill tone={statusTone(plan.status)}>{statusLabel[plan.status]}</StatusPill>
      </div>
      <div className="mt-3">
        <BudgetProgressBar label={plan.name} percent={usedPercent(plan.spent_minor, plan.limit_minor)} over={over} />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <span className="text-muted">{planMoney(plan, plan.spent_minor)} of {planMoney(plan, plan.limit_minor)}</span>
        <LeftAmount plan={plan} left={plan.left_minor} />
      </div>
    </button>
  );
}

function PlanSheet({ plan, canWrite, onClose }: { plan: BudgetPlan; canWrite: boolean; onClose: () => void }) {
  const router = useRouter();
  const editable = canWrite && (plan.status === "draft" || plan.status === "active");
  const items = plan.lines.map((line, index) => ({
    id: String(index),
    label: line.name,
    description: `${planMoney(plan, line.spent_minor)} spent of ${planMoney(plan, line.limit_minor)}`,
  }));
  return (
    <PickerDrawer
      isOpen onOpenChange={(open) => { if (!open) onClose(); }}
      title={plan.name}
      description={`${formatDate(plan.start_date)} – ${formatDate(plan.end_date)}${plan.repeat !== "none" ? ` · ${repeatText[plan.repeat]}` : ""}`}
      searchPlaceholder="Search budget lines" emptyText="No budget lines yet."
      items={items}
      renderReadOnlyItem={(item) => {
        const line = plan.lines[Number(item.id)];
        return <div className="space-y-2 rounded-xl px-2 py-2.5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-secondary text-sm font-bold">
              {item.label.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("")}
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold">{item.label}</p>
              <p className="text-xs text-muted">{item.description}</p>
            </div>
            <LeftAmount plan={plan} left={line.left_minor} />
          </div>
          <BudgetProgressBar label={line.name} percent={line.usage_basis_points / 100} over={big(line.left_minor) < BigInt(0)} />
        </div>;
      }}
      footer={<div className="space-y-3">
        <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
          <span>Total {planMoney(plan, plan.limit_minor)}</span>
          <LeftAmount plan={plan} left={plan.left_minor} />
        </div>
        {editable && <AppButton label={plan.status === "draft" ? "Review draft" : "Edit plan"} onPress={() => router.push(`/budgets/${plan.id}/edit`)} />}
      </div>}
    />
  );
}

function BudgetsContent({ workspaceId, currency }: WorkspaceInfo) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [cursors, setCursors] = useState([0]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [openPlan, setOpenPlan] = useState<BudgetPlan | null>(null);
  const before = cursors.at(-1) ?? 0;
  const plans = useQuery({
    queryKey: budgetKeys.list(workspaceId, before),
    queryFn: () => budgetPlansApi.list(workspaceId, before),
    placeholderData: keepPreviousInScope(budgetKeys.all(workspaceId)),
  });
  const rows = plans.data?.plans ?? [];
  const next = plans.data?.next_before_id;

  // Totals over active plans in the workspace currency on this page.
  const active = rows.filter((plan) => plan.status === "active" && plan.currency === currency);
  const sum = (pick: (plan: BudgetPlan) => string) => active.reduce((total, plan) => total + big(pick(plan)), BigInt(0));
  const limit = sum((plan) => plan.limit_minor);
  const spent = sum((plan) => plan.spent_minor);
  const exponent = active[0]?.currency_exponent ?? 2;
  const overLines = active.flatMap((plan) => plan.lines).filter((line) => big(line.left_minor) < BigInt(0)).length;
  const show = (minor: bigint) => formatMinorAmount(String(minor), currency, exponent);
  const left = limit - spent;

  return (
    <Page>
      <PageHeader
        title="Budgets"
        description="Spending limits for the things you pay for most."
        actions={<HeaderActions primary={canWrite ? <AppButton startContent={<Plus weight="bold" />} label="Add plan" onPress={() => router.push("/budgets/new")} /> : undefined} />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={Coins} label="Budgeted" value={show(limit)} loading={plans.isPending} hint={`${active.length} active plan${active.length === 1 ? "" : "s"}`} />
        <KpiCard icon={Wallet} label="Spent" value={show(spent)} loading={plans.isPending} hint={limit > BigInt(0) ? `${Math.round(usedPercent(String(spent), String(limit)))}% of budget` : undefined} />
        <KpiCard icon={CheckCircle} label={left < BigInt(0) ? "Over budget" : "Left to spend"} value={show(left < BigInt(0) ? -left : left)} loading={plans.isPending} />
        <KpiCard icon={WarningCircle} label="Lines over limit" value={String(overLines)} loading={plans.isPending} hint={overLines ? "Review these first" : "All within limits"} />
      </KpiRow>


      <DataView<BudgetPlan>
        title="Budget plans"
        rows={rows.filter((plan) => statusFilter === "all" || plan.status === statusFilter)}
        isError={plans.isError}
        filters={<FilterDropdown label="Status" value={statusFilter} onChange={setStatusFilter} options={[
          { key: "all", label: "All" }, ...Object.entries(statusLabel).map(([key, label]) => ({ key, label })),
        ]} />}
        rowKey={(plan) => plan.id}
        isLoading={plans.isPending}
        searchPlaceholder="Search plans"
        getSearchText={(plan) => `${plan.name} ${plan.lines.map((line) => line.name).join(" ")}`}
        onRowClick={setOpenPlan}
        columns={[
          { key: "name", label: "Plan", render: (plan) => <span className="font-medium">{plan.name}</span> },
          { key: "period", label: "Period", render: (plan) => <span className="text-muted">{formatDate(plan.start_date)} – {formatDate(plan.end_date)}</span> },
          { key: "progress", label: "Used", render: (plan) => <div className="min-w-32"><BudgetProgressBar label={plan.name} percent={usedPercent(plan.spent_minor, plan.limit_minor)} over={big(plan.left_minor) < BigInt(0)} /></div> },
          { key: "limit", label: "Limit", align: "right", render: (plan) => <span className="tabular">{planMoney(plan, plan.limit_minor)}</span> },
          { key: "spent", label: "Spent", align: "right", render: (plan) => <span className="tabular">{planMoney(plan, plan.spent_minor)}</span> },
          { key: "left", label: "Left", align: "right", render: (plan) => <LeftAmount plan={plan} left={plan.left_minor} /> },
          { key: "status", label: "Status", render: (plan) => <StatusPill tone={statusTone(plan.status)}>{statusLabel[plan.status]}</StatusPill> },
        ]}
        renderCard={(plan) => <PlanCard plan={plan} onOpen={() => setOpenPlan(plan)} />}
        empty={
          <EmptyState
            icon={ChartBar}
            title={rows.length ? "No plans match this status" : "No budget plans yet"}
            description={rows.length ? "Change the status filter." : "Set spending limits for the things you pay for most."}
            action={canWrite && !rows.length ? <Link className="text-sm font-medium text-primary hover:underline" href="/budgets/new">Add your first plan</Link> : undefined}
          />
        }
      />

      {(next || cursors.length > 1) && (
        <div className="flex justify-end gap-2">
          <AppButton label="Previous" variant="ghost" isDisabled={cursors.length === 1 || plans.isPlaceholderData} onPress={() => setCursors(cursors.slice(0, -1))} />
          <AppButton label="Next" variant="secondary" isDisabled={!next || plans.isPlaceholderData} onPress={() => { if (next) setCursors([...cursors, next]); }} />
        </div>
      )}

      {openPlan ? <PlanSheet plan={openPlan} canWrite={canWrite} onClose={() => setOpenPlan(null)} /> : null}
    </Page>
  );
}

export function BudgetsPage() {
  return <WorkspaceGate>{(workspace) => <BudgetsContent key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
