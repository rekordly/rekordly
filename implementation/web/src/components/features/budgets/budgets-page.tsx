"use client";

import { ChartBar, Plus } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { EmptyState, Page, PageHeader, Segmented, StatusPill } from "@/components/ui/page";
import { budgetKeys, budgetPlansApi, type BudgetPlan } from "@/lib/budgets";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { BudgetProgressBar } from "./budget-progress-bar";
import { TargetsPanel } from "./targets-panel";

const tabs = [{ key: "budgets", label: "Budgets" }, { key: "targets", label: "Targets" }] as const;
type Tab = (typeof tabs)[number]["key"];
const tabOptions = [...tabs];
const repeatText: Record<BudgetPlan["repeat"], string> = {
  none: "", weekly: "Repeats weekly", monthly: "Repeats monthly", quarterly: "Repeats quarterly", yearly: "Repeats yearly",
};

function PlanCard({ plan, canWrite }: { plan: BudgetPlan; canWrite: boolean }) {
  const money = (amount: string) => formatMinorAmount(amount, plan.currency, plan.currency_exponent);
  const planLeft = BigInt(plan.left_minor);
  return (
    <article className="min-w-0 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="break-words text-lg font-semibold">{plan.name}</h2>
            {plan.status !== "active" && <StatusPill>{plan.status === "draft" ? "Draft" : "Completed"}</StatusPill>}
          </div>
          <p className="mt-1 text-sm text-muted">
            {formatDate(plan.start_date)} – {formatDate(plan.end_date)}
            {plan.repeat !== "none" && ` · ${repeatText[plan.repeat]}`}
          </p>
        </div>
        {canWrite && (plan.status === "draft" || plan.status === "active") && (
          <Link className="rounded-full bg-surface-secondary px-4 py-2 text-sm font-medium hover:underline" href={`/budgets/${plan.id}/edit`}>
            {plan.status === "draft" ? "Review draft" : "Edit plan"}
          </Link>
        )}
      </div>
      <ul className="divide-y divide-separator">
        {plan.lines.map((line, index) => {
          const left = BigInt(line.left_minor);
          const over = left < BigInt(0);
          return (
            <li key={line.id || `legacy-${index}`} className="grid min-w-0 items-center gap-2 py-3 sm:grid-cols-[minmax(8rem,1fr)_minmax(5rem,1fr)_minmax(10rem,1fr)] sm:gap-4">
              <div className="min-w-0">
                <p className="break-words font-medium">{line.name}</p>
                <p className="text-sm text-muted">{money(line.limit_minor)} limit</p>
              </div>
              <BudgetProgressBar label={line.name} percent={line.usage_basis_points / 100} over={over} />
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm sm:justify-end">
                <span className="text-muted">{money(line.spent_minor)} spent</span>
                {over ? <StatusPill tone="danger">{money((-left).toString())} over</StatusPill> : <span className="font-semibold">{money(line.left_minor)} left</span>}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-4 text-sm">
        <span className="font-semibold">Total · {money(plan.limit_minor)}</span>
        <span className="text-muted">{money(plan.spent_minor)} spent</span>
        <span className={planLeft < BigInt(0) ? "font-semibold text-danger" : "font-semibold"}>
          {money((planLeft < BigInt(0) ? -planLeft : planLeft).toString())} {planLeft < BigInt(0) ? "over" : "left"}
        </span>
      </div>
    </article>
  );
}

function Plans({ workspaceId, canWrite }: { workspaceId: number; canWrite: boolean }) {
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const plans = useQuery({
    queryKey: budgetKeys.list(workspaceId, before),
    queryFn: () => budgetPlansApi.list(workspaceId, before),
    placeholderData: keepPreviousData,
  });
  const next = plans.data?.next_before_id;

  return (
    <section className="grid gap-4">
      {plans.isPending && <div className="h-44 animate-pulse rounded-2xl bg-surface" aria-label="Loading budgets" />}
      {plans.isError && <Alert status="error" description={plans.error.message} />}
      {plans.data?.plans.length === 0 && <EmptyState icon={ChartBar} title="No budget plans yet" description="Set spending limits for the things you pay for most." />}
      <div className={`grid gap-4 ${plans.isPlaceholderData ? "opacity-60" : ""}`}>
        {plans.data?.plans.map((plan) => <PlanCard key={plan.id} plan={plan} canWrite={canWrite} />)}
      </div>
      {(next || cursors.length > 1) && (
        <div className="flex justify-end gap-2">
          <AppButton label="Previous" variant="ghost" isDisabled={cursors.length === 1 || plans.isPlaceholderData} onPress={() => setCursors(cursors.slice(0, -1))} />
          <AppButton label="Next" variant="secondary" isDisabled={!next || plans.isPlaceholderData} onPress={() => { if (next) setCursors([...cursors, next]); }} />
        </div>
      )}
    </section>
  );
}

function BudgetsContent({ workspaceId, currency, isBusiness, initialTab }: WorkspaceInfo & { initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(isBusiness ? initialTab : "budgets");
  const canWrite = usePermission("money.create");
  return (
    <Page>
      <PageHeader
        title={isBusiness ? "Budgets & targets" : "Budgets"}
        actions={tab === "budgets" && canWrite ? (
          <Link className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground" href="/budgets/new">
            <Plus size={16} aria-hidden="true" /> Add plan
          </Link>
        ) : undefined}
      />
      {isBusiness && <Segmented aria-label="Budget view" options={tabOptions} value={tab} onChange={setTab} />}
      {tab === "budgets" ? <Plans workspaceId={workspaceId} canWrite={canWrite} /> :
        <TargetsPanel workspaceId={workspaceId} currency={currency} canWrite={canWrite} />}
    </Page>
  );
}

export function BudgetsPage({ initialTab }: { initialTab: Tab }) {
  return <WorkspaceGate>{(workspace) => (
    <BudgetsContent key={`${workspace.workspaceId}:${initialTab}`} {...workspace} initialTab={initialTab} />
  )}</WorkspaceGate>;
}
