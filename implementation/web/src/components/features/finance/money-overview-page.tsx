"use client";

import { ArrowDownLeft, ArrowUpRight, CalendarDots, ChartPieSlice, Plus, Receipt, Scales } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth } from "date-fns";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { CardFrame, KpiCard } from "@/components/ui/cards";
import { ListItemRow } from "@/components/ui/list-rows";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, listRecords, moneyKeys } from "@/lib/money";
import { subscriptionsApi, subscriptionsKeys } from "@/lib/subscriptions";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { MoneyTransaction } from "@/types/finance";

import { KpiRow, sumMinor } from "./dashboard-parts";
import { useCategoryOptions, WorkspaceGate, type WorkspaceInfo } from "./shared";

function MoneyOverview({ workspaceId, currency, isBusiness, income }: WorkspaceInfo & { income: boolean }) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const { isOn } = useWorkspaceModules(workspaceId);
  const showSubscriptions = !income && isOn("subscriptions");
  const heading = income ? "Income" : "Expenses";
  const direction = income ? "money_in" : "money_out";
  const fromDate = format(startOfMonth(new Date()), "yyyy-MM-dd");
  const summary = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "summary", fromDate],
    queryFn: () => financeApi.summary(workspaceId, { from_date: fromDate, currency }),
  });
  const subscriptions = useQuery({
    queryKey: subscriptionsKeys.list(workspaceId, 0),
    queryFn: () => subscriptionsApi.list(workspaceId, 0),
    enabled: showSubscriptions,
  });
  const recent = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "recent-money", direction],
    queryFn: () => listRecords<MoneyTransaction>(workspaceId, "transactions", { direction, status: "posted", limit: 8 }),
  });
  const categories = useCategoryOptions(workspaceId, direction);
  const bills = subscriptions.data;
  const sum = summary.data;
  const show = (minor?: string) => (sum ? formatMinorAmount(minor ?? "0", sum.currency, sum.currency_exponent) : "—");
  const topCategory = sum?.spending_by_category?.[0];
  const lastWeek = sumMinor((sum?.last_7_days ?? []).map((day) => (income ? day.income_minor : day.expense_minor)));

  return (
    <Page>
      <PageHeader
        title={heading}
        description={income ? (isBusiness ? "Money that isn't from a sale, like commission, grants or refunds." : "Salary, gigs and any other money you receive.") : "Recent spending and recurring payments."}
        actions={canWrite ? <AppButton label={income ? "Record income" : "Record expense"} startContent={<Plus />} onPress={() => router.push(income ? "/income/new" : "/expenses/new")} /> : undefined}
      />
      <KpiRow>
        <KpiCard tone="accent" icon={income ? ArrowDownLeft : ArrowUpRight} label={`${heading} this month`}
          value={show(income ? sum?.income_minor : sum?.expense_minor)} loading={summary.isPending} />
        <KpiCard icon={CalendarDots} label="Last month"
          value={show(income ? sum?.previous?.income_minor : sum?.previous?.expense_minor)} loading={summary.isPending} />
        {income
          ? <KpiCard icon={Scales} label="Left after spending" value={show(sum?.net_minor)} loading={summary.isPending} hint="Income minus expenses this month" />
          : <KpiCard icon={ChartPieSlice} label="Biggest category" value={topCategory ? show(topCategory.total_minor) : "—"} loading={summary.isPending} hint={topCategory?.category ?? "No spending yet this month"} />}
        {showSubscriptions
          ? <KpiCard icon={Receipt} label="Bills due this month" href="/subscriptions"
              value={bills ? formatMinorAmount(bills.due_this_month_minor, bills.currency, bills.currency_exponent) : "—"}
              loading={subscriptions.isPending} hint={bills ? `${formatMinorAmount(bills.paid_this_month_minor, bills.currency, bills.currency_exponent)} paid` : undefined} />
          : <KpiCard icon={Receipt} label="Last 7 days" value={show(lastWeek)} loading={summary.isPending} />}
      </KpiRow>

      <CardFrame>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <h2 className="text-base font-semibold">{income ? "Recent income" : "Recent expenses"}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-primary">
            {showSubscriptions && <Link className="hover:underline" href="/subscriptions">Bills & subscriptions</Link>}
            {income && !isBusiness && isOn("salary") && <Link className="hover:underline" href="/salary">Salary</Link>}
            {income && !isBusiness && isOn("gigs") && <Link className="hover:underline" href="/gigs">Gigs</Link>}
          </div>
        </div>
        {recent.isError ? <Alert status="error" description={recent.error.message} /> : recent.isPending ? (
          <div className="mt-4 h-32 animate-pulse rounded-xl bg-default" aria-label="Loading recent records" />
        ) : recent.data.length ? (
          <ul className="mt-3 divide-y divide-separator">
            {recent.data.map((record) => {
              const category = categories.find(({ key }) => key === String(record.category_id))?.label;
              return <ListItemRow key={record.id} tile={<Receipt size={18} />}
                title={record.counterparty_name || category || (income ? "Income" : "Expense")}
                description={[record.counterparty_name ? category : undefined, formatDate(record.effective_date)].filter(Boolean).join(" · ")}
                trailing={<span className="max-w-[45%] text-right text-sm font-semibold tabular [overflow-wrap:anywhere]">
                  {formatMinorAmount(record.amount_minor, record.currency, record.currency_exponent)}
                </span>} />;
            })}
          </ul>
        ) : <EmptyState icon={Receipt} title={income ? "No recent income" : "No recent expenses"} />}
      </CardFrame>
    </Page>
  );
}

function MoneyOverviewPage({ income }: { income: boolean }) {
  return <WorkspaceGate>{(workspace) => (
    <PermissionGuard permission="money.view"><MoneyOverview key={workspace.workspaceId} {...workspace} income={income} /></PermissionGuard>
  )}</WorkspaceGate>;
}

export function ExpensesPage() { return <MoneyOverviewPage income={false} />; }

export function IncomePage() { return <MoneyOverviewPage income />; }
