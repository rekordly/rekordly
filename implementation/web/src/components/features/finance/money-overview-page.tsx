"use client";

import { ArrowDownLeft, ArrowUpRight, CalendarDots, HandCoins, Plus, Receipt } from "@phosphor-icons/react";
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
import { assetsApi, assetsKeys } from "@/lib/assets";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, listRecords, moneyKeys } from "@/lib/money";
import { subscriptionsApi, subscriptionsKeys } from "@/lib/subscriptions";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { MoneyTransaction } from "@/types/finance";

import { KpiRow } from "./dashboard-parts";
import { useCategoryOptions, WorkspaceGate, type WorkspaceInfo } from "./shared";

function MoneyOverview({ workspaceId, currency, isBusiness, income }: WorkspaceInfo & { income: boolean }) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const { isOn } = useWorkspaceModules(workspaceId);
  const showSubscriptions = !income && isOn("subscriptions");
  const showRent = income && isOn("assets");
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
  const assets = useQuery({
    queryKey: assetsKeys.list(workspaceId, "active", 0, ""),
    queryFn: () => assetsApi.list(workspaceId, "active", 0, ""),
    enabled: showRent,
  });
  const recent = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "recent-money", direction],
    queryFn: () => listRecords<MoneyTransaction>(workspaceId, "transactions", { direction, status: "posted", limit: 8 }),
  });
  const categories = useCategoryOptions(workspaceId, direction);
  const bills = subscriptions.data;

  return (
    <Page>
      <PageHeader
        title={heading}
        description={income ? (isBusiness ? "Money that isn't from a sale, like rent, commission or grants." : "Salary, gigs, rent and any other money you receive.") : "Recent spending and recurring payments."}
        actions={canWrite ? <AppButton label={income ? "Record income" : "Record expense"} startContent={<Plus />} onPress={() => router.push(income ? "/income/new" : "/expenses/new")} /> : undefined}
      />
      <KpiRow>
        <KpiCard tone="accent" icon={income ? ArrowDownLeft : ArrowUpRight} label={`${heading} this month`}
          value={summary.data ? formatMinorAmount(income ? summary.data.income_minor : summary.data.expense_minor, summary.data.currency, summary.data.currency_exponent) : "—"}
          loading={summary.isPending} />
        {showSubscriptions && <KpiCard icon={CalendarDots} label="Recurring bills due this month"
          value={bills ? formatMinorAmount(bills.due_this_month_minor, bills.currency, bills.currency_exponent) : "—"}
          loading={subscriptions.isPending} />}
        {showSubscriptions && <KpiCard icon={Receipt} label="Recurring bills paid this month"
          value={bills ? formatMinorAmount(bills.paid_this_month_minor, bills.currency, bills.currency_exponent) : "—"}
          loading={subscriptions.isPending} />}
        {showRent && <KpiCard icon={HandCoins} label="Rent earned this year" href="/income/rent"
          value={assets.data ? formatMinorAmount(assets.data.totals.rent_this_year_minor, assets.data.totals.currency, assets.data.totals.currency_exponent) : "—"}
          loading={assets.isPending} />}
      </KpiRow>

      <CardFrame>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <h2 className="text-base font-semibold">{income ? "Recent income" : "Recent expenses"}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-primary">
            {showSubscriptions && <Link className="hover:underline" href="/subscriptions">Bills & subscriptions</Link>}
            {income && !isBusiness && isOn("salary") && <Link className="hover:underline" href="/salary">Salary</Link>}
            {income && !isBusiness && isOn("gigs") && <Link className="hover:underline" href="/gigs">Gigs</Link>}
            {showRent && <Link className="hover:underline" href="/income/rent">Rental income</Link>}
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
