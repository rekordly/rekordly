"use client";

// Personal home.
// Row 1: cash balance | this week's spending | four tiles (saved first).
// Row 2: budgets + where your money went | recent records.
// Row 3: cash flow (income vs expenses) | cash by account + loans due soon.

import { GetStarted } from "../get-started";
import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, ChartLineUp, HandCoins, PiggyBank, Tag, WarningCircle, Plus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, parse, startOfMonth, subMonths } from "date-fns";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { DashboardBudgetsCard } from "@/components/features/budgets/dashboard-budgets-card";
import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { usePermission } from "@/components/auth/can";
import { Alert } from "@/components/ui/alert";
import { BalanceHeroCard, CardFrame, CardHeader, CardSkeleton, CashFlowCard, KpiCard, ProgressListCard } from "@/components/ui/cards";
import { PageHeader, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthorizedWorkspace } from "@/types/auth";

import { CashByAccountCard, KpiRow, PeriodSelect, RecentRecordsTable, WeekChartCard, type DashboardPeriod } from "../finance/dashboard-parts";

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export function PersonalDashboard({
  workspace,
  period,
  onPeriodChange,
}: {
  workspace: AuthorizedWorkspace;
  period: DashboardPeriod;
  onPeriodChange: (period: DashboardPeriod) => void;
}) {
  const router = useRouter();
  const firstName = useAuthStore((state) => state.user?.display_name?.trim().split(/\s+/)[0]);
  const months = Number(period);
  const fromDate = format(startOfMonth(subMonths(new Date(), months - 1)), "yyyy-MM-dd");
  const toDate = format(new Date(), "yyyy-MM-dd");
  const trendMonths = Math.max(months, 6);
  const trendFrom = format(startOfMonth(subMonths(new Date(), trendMonths - 1)), "yyyy-MM-dd");

  const dash = useQuery({
    queryKey: personalKeys.dashboard(workspace.id, fromDate, toDate),
    queryFn: () => personalApi.getDashboard(workspace.id, { from_date: fromDate, to_date: toDate, currency: workspace.base_currency }),
  });
  // Monthly trend and the seven-day series come from the shared summary report.
  const trend = useQuery({
    queryKey: [...moneyKeys.workspace(workspace.id), "summary", trendFrom],
    queryFn: () => financeApi.summary(workspace.id, { from_date: trendFrom, currency: workspace.base_currency }),
  });

  const d = dash.data;
  const loading = dash.isPending;
  const currency = d?.currency ?? workspace.base_currency;
  const exponent = d?.currency_exponent ?? 2;
  const show = (value?: string) => formatMinorAmount(value ?? "0", currency, exponent);
  const periodWord = months === 1 ? "this month" : `in ${months} months`;

  const canWrite = usePermission("money.create");
  const saved = BigInt(d?.net_income_minor ?? 0);
  const earned = BigInt(d?.income_minor ?? 0);
  const hasIncome = earned > BigInt(0);
  const savingsRate = hasIncome ? Number(saved * BigInt(10000) / earned) / 10000 : 0;
  const categories = d?.spending_by_category ?? [];
  const categoryTotal = categories.reduce((sum, category) => sum + BigInt(category.total_minor), BigInt(0));
  const points = trend.data?.monthly ?? [];
  const chartPeak = points.reduce((max, point) => {
    const income = BigInt(point.income_minor);
    const expense = BigInt(point.expense_minor);
    return income > max ? (income > expense ? income : expense) : (expense > max ? expense : max);
  }, BigInt(1));
  // Recharts receives a bounded unitless position. Labels use the original exact amounts.
  const chartScale = BigInt(10000);
  const chartPosition = (value: string) => {
    const minor = BigInt(value);
    const position = Number(minor * chartScale / chartPeak);
    return position === 0 && minor !== BigInt(0) ? (minor < BigInt(0) ? -1 : 1) : position;
  };

  return (
    <div className="mx-auto w-full max-w-[1320px] space-y-5">
      <PageHeader
        title={firstName ? `${greeting()}, ${firstName}` : "Home"}
        description={`Here is your money ${months === 1 ? "this month" : `over the last ${months} months`}.`}
        actions={canWrite && <HeaderActions primary={<AppButton label="Record expense" startContent={<Plus />} onPress={() => router.push("/expenses/new")} />}
          items={[{ key: "income", label: "Record income", icon: <ArrowDownLeft />, onClick: () => router.push("/income/new") }]} />}
      />

      <GetStarted workspace={workspace} />

      <PeriodSelect value={period} onChange={onPeriodChange} />

      {dash.isError ? <Alert status="error" description={`Unable to load ${workspace.name}.`} /> : null}
      {d && d.needs_review_count > 0 ? (
        <Alert
          status="warning"
          description={`${d.needs_review_count} record${d.needs_review_count === 1 ? "" : "s"} need a category or are still drafts. Drafts do not count in these totals.`}
        />
      ) : null}

      {/* Row 1: cash | this week | four tiles */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
        <BalanceHeroCard
          className="xl:col-span-4"
          loading={loading}
          label="Cash balance"
          value={show(d?.total_cash_balance_minor)}
          caption="Across your accounts, right now"
          actions={[
            { label: "Money in", icon: ArrowDownLeft, onPress: () => router.push("/income/new") },
            { label: "Money out", icon: ArrowUpRight, onPress: () => router.push("/expenses/new") },
          ]}
        />

        <WeekChartCard
          className="xl:col-span-3"
          title="This week's spending"
          days={trend.data?.last_7_days}
          pick="expense_minor"
          currency={currency}
          exponent={exponent}
          loading={trend.isPending}
          emptyText="No spending recorded in the last 7 days"
        />

        <KpiRow layout="bento" className="md:col-span-2 xl:col-span-5">
          <KpiCard
            loading={loading}
            tone="accent"
            icon={PiggyBank}
            label={saved < 0 ? "Overspent" : "Saved"}
            value={show(d?.net_income_minor)}
            hint={hasIncome ? `${Math.round(savingsRate * 100)}% of your income` : "Income minus spending"}
          />
          <KpiCard loading={loading} icon={ArrowDownLeft} label="Income" value={show(d?.income_minor)} hint={`Earned ${periodWord}`} />
          <KpiCard loading={loading} icon={ArrowUpRight} label="Spending" value={show(d?.expense_minor)} hint={`Spent ${periodWord}`} />
          <KpiCard
            loading={loading}
            icon={ArrowsLeftRight}
            label="Net cash movement"
            value={show(d?.net_cash_movement_minor)}
            hint={d ? `${show(d.cash_inflow_minor)} in · ${show(d.cash_outflow_minor)} out` : undefined}
          />
        </KpiRow>
      </div>

      {/* Row 2: budgets + where money went | recent records */}
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4">
          <DashboardBudgetsCard workspaceId={workspace.id} />
          <ProgressListCard
            className="flex-1"
            loading={loading}
            icon={Tag}
            title="Where your money went"
            meaning="share"
            action={<Link href="/reports" className="text-[13px] font-semibold hover:underline">Reports</Link>}
            empty="Spending by category shows here once you record expenses."
            items={categories.slice(0, 5).map((category) => ({
              key: category.category_name,
              label: category.category_name,
              progress: categoryTotal > BigInt(0) ? Number(BigInt(category.total_minor) * chartScale / categoryTotal) / 10000 : 0,
              detail: show(category.total_minor),
            }))}
          />
        </div>
        <div className="min-w-0 xl:col-span-2">
          <RecentRecordsTable workspace={workspace} />
        </div>
      </div>

      {/* Row 3: six-month trend | accounts + loans */}
      <div className="grid gap-4 xl:grid-cols-3">
        <CashFlowCard
          className="xl:col-span-2"
          loading={trend.isPending}
          icon={ChartLineUp}
          title="Cash flow"
          action={<span className="text-[12px] text-muted">Last {trendMonths} months</span>}
          income={{ value: show(trend.data?.income_minor) }}
          expenses={{ value: show(trend.data?.expense_minor) }}
          formatAxis={(value) => show(String(BigInt(Math.round(value)) * chartPeak / chartScale))}
          data={points.map((point) => ({
            label: format(parse(point.month, "yyyy-MM", new Date()), "MMM"),
            income: chartPosition(point.income_minor),
            expense: chartPosition(point.expense_minor),
            incomeDisplay: show(point.income_minor),
            expenseDisplay: show(point.expense_minor),
          }))}
        />
        <div className="flex flex-col gap-4">
          <CashByAccountCard accounts={d?.accounts} currency={currency} loading={loading} />
          {loading ? (
            <CardSkeleton lines={4} />
          ) : (
            <CardFrame tone="ink" className="flex-1">
              <CardHeader
                icon={HandCoins}
                title="Loans due soon"
                tone="ink"
                action={<Link href="/loans" className="text-[13px] font-semibold hover:underline">All loans</Link>}
              />
              {d?.upcoming_loans.length ? (
                <ul className="mt-4 space-y-2">
                  {d.upcoming_loans.slice(0, 4).map((item) => (
                    <li key={item.loan.id} className="flex items-center justify-between gap-3 rounded-xl bg-ink-foreground/5 px-3 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold">{item.loan.counterparty_name}</span>
                        <span className="block text-[12px] text-ink-muted">{item.loan.due_date ? `Due ${formatDate(item.loan.due_date)}` : "No due date"}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="text-[13px] font-bold tabular">
                          {formatMinorAmount(item.loan.outstanding_principal_minor, item.loan.currency, item.loan.currency_exponent)}
                        </span>
                        <StatusPill tone={item.derived_status === "overdue" ? "danger" : "warning"}>{item.derived_status}</StatusPill>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-[13px] text-ink-muted">Nothing due in the next 14 days.</p>
              )}
            </CardFrame>
          )}
        </div>
      </div>

      {d ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          <WarningCircle className="size-3.5 shrink-0" aria-hidden="true" />
          {d.basis_note} As of {formatDate(d.as_of)}.
        </p>
      ) : null}
    </div>
  );
}
