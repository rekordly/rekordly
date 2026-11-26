"use client";

// Personal reports: one overview, no tabs.
//   KPIs → income vs spending (bars) + where the money went (donut)
//        → budgets + what you own and owe
//        → accounts + loans
// Every amount is exact (minor units); charts only use bounded positions.

import {
  Armchair,
  ArrowDownLeft,
  ArrowsLeftRight,
  ArrowUpRight,
  Bank,
  ChartBar,
  ChartPieSlice,
  DownloadSimple,
  HandCoins,
  PiggyBank,
  Scales,
  Target,
  TrendUp,
  Wallet,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { endOfMonth, format, parse, startOfMonth, subMonths } from "date-fns";
import Link from "next/link";
import { useState } from "react";

import { HeaderActions } from "@/components/ui/actions-menu";
import { Alert } from "@/components/ui/alert";
import { BarCompareCard, CardFrame, CardHeader, CardSkeleton, DonutCard, KpiCard, KpiRow, ProgressListCard, type Delta } from "@/components/ui/cards";
import { Page, PageHeader } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { FilterDropdown } from "@/components/ui/filter-dropdown";

import { change, compareLabel } from "../finance/dashboard-parts";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const PERIODS = [
  { key: "1", label: "This month" },
  { key: "3", label: "3 months" },
  { key: "6", label: "6 months" },
  { key: "12", label: "12 months" },
] as const;
type Period = (typeof PERIODS)[number]["key"];

const big = (value?: string | number | null) => {
  const raw = String(value ?? "0");
  return /^-?\d+$/.test(raw) ? BigInt(raw) : BigInt(0);
};

/** One row of the "own and owe" card: a label, an amount, and a bar against the largest row. */
function WorthRow({ label, minor, peak, show, owe = false }: { label: string; minor: bigint; peak: bigint; show: (minor: bigint) => string; owe?: boolean }) {
  const width = peak > BigInt(0) ? Number((minor * BigInt(1000)) / peak) / 10 : 0;
  return (
    <li className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="text-muted">{label}</span>
        <span className="font-semibold tabular">{owe && minor > BigInt(0) ? "−" : ""}{show(minor)}</span>
      </div>
      <div className="h-2 rounded-full bg-surface-secondary" aria-hidden="true">
        <div className={`h-full rounded-full ${owe ? "bg-danger" : "bg-primary"}`} style={{ width: `${Math.max(width, minor > BigInt(0) ? 2 : 0)}%` }} />
      </div>
    </li>
  );
}

function PersonalReportsContent({ workspaceId, currency, isBusiness }: WorkspaceInfo) {
  const [period, setPeriod] = useState<Period>("1");
  const months = Number(period);
  const now = new Date();
  const fromDate = format(startOfMonth(subMonths(now, months - 1)), "yyyy-MM-dd");
  const toDate = format(now, "yyyy-MM-dd");
  const prevEnd = endOfMonth(subMonths(startOfMonth(subMonths(now, months - 1)), 1));
  const prevFromDate = format(startOfMonth(subMonths(prevEnd, months - 1)), "yyyy-MM-dd");
  const prevToDate = format(prevEnd, "yyyy-MM-dd");
  const trendMonths = Math.max(months, 6);
  const trendFrom = format(startOfMonth(subMonths(now, trendMonths - 1)), "yyyy-MM-dd");

  const current = useQuery({
    queryKey: [...personalKeys.dashboard(workspaceId, fromDate, toDate), "report"],
    queryFn: () => personalApi.getDashboard(workspaceId, { from_date: fromDate, to_date: toDate, currency }),
    enabled: !isBusiness,
  });
  const previous = useQuery({
    queryKey: [...personalKeys.dashboard(workspaceId, prevFromDate, prevToDate), "report-prev"],
    queryFn: () => personalApi.getDashboard(workspaceId, { from_date: prevFromDate, to_date: prevToDate, currency }),
    enabled: !isBusiness,
  });
  const trend = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "summary", trendFrom],
    queryFn: () => financeApi.summary(workspaceId, { from_date: trendFrom, currency }),
    enabled: !isBusiness,
  });
  const budgets = useQuery({ queryKey: personalKeys.budgets(workspaceId), queryFn: () => personalApi.listBudgets(workspaceId), enabled: !isBusiness });
  const loans = useQuery({ queryKey: personalKeys.loans(workspaceId), queryFn: () => personalApi.listLoans(workspaceId), enabled: !isBusiness });
  const investments = useQuery({ queryKey: personalKeys.investments(workspaceId), queryFn: () => personalApi.listInvestments(workspaceId), enabled: !isBusiness });
  const assets = useQuery({ queryKey: personalKeys.assets(workspaceId), queryFn: () => personalApi.listAssets(workspaceId), enabled: !isBusiness });

  if (isBusiness) {
    return (
      <Page>
        <PageHeader title="Personal reports" />
        <Alert status="info" description="Switch to your Personal space to see these reports." />
      </Page>
    );
  }

  const d = current.data;
  const p = previous.data;
  const exp = d?.currency_exponent ?? 2;
  const code = d?.currency ?? currency;
  const show = (minor?: string | bigint) => formatMinorAmount(String(minor ?? "0"), code, exp);
  const loading = current.isPending;
  const delta = (now?: string, before?: string, goodWhen: Delta["goodWhen"] = "up"): Delta | undefined => {
    const percent = change(now, before);
    return percent === null ? undefined : { percent, label: compareLabel(months), goodWhen };
  };

  // KPIs
  const income = big(d?.income_minor);
  const saved = big(d?.net_income_minor);
  const savingsRate = income > BigInt(0) ? Number((saved * BigInt(1000)) / income) / 10 : null;

  // Bars: exact values scaled to a bounded position for drawing.
  const points = trend.data?.monthly ?? [];
  const peak = points.reduce((max, point) => {
    const top = big(point.income_minor) > big(point.expense_minor) ? big(point.income_minor) : big(point.expense_minor);
    return top > max ? top : max;
  }, BigInt(1));
  const scale = BigInt(10000);
  const position = (minor: string) => Number((big(minor) * scale) / peak);

  // This period vs the previous one, as grouped bars.
  const compareRows = [
    { label: "Income", now: d?.income_minor, before: p?.income_minor },
    { label: "Spending", now: d?.expense_minor, before: p?.expense_minor },
    { label: "Saved", now: d?.net_income_minor, before: p?.net_income_minor },
  ];
  const abs = (value: bigint) => (value < BigInt(0) ? -value : value);
  const comparePeak = compareRows.reduce((max, row) => {
    const top = abs(big(row.now)) > abs(big(row.before)) ? abs(big(row.now)) : abs(big(row.before));
    return top > max ? top : max;
  }, BigInt(1));
  const comparePosition = (minor?: string) => Number((big(minor) * scale) / comparePeak);

  // Own and owe
  const cash = (d?.accounts ?? []).filter((account) => account.is_active).reduce((sum, account) => sum + big(account.current_balance_minor), BigInt(0));
  const invested = (investments.data ?? []).reduce((sum, row) => sum + big(row.latest_manual_value_minor ?? row.cost_basis_minor), BigInt(0));
  const owned = (assets.data ?? []).filter((row) => row.status !== "disposed").reduce((sum, row) => sum + big(row.latest_manual_value_minor ?? row.acquisition_cost_minor), BigInt(0));
  const loanRows = loans.data ?? [];
  const lent = loanRows.filter(({ loan }) => loan.direction === "lent").reduce((sum, { loan }) => sum + big(loan.outstanding_principal_minor), BigInt(0));
  const borrowed = loanRows.filter(({ loan }) => loan.direction === "borrowed").reduce((sum, { loan }) => sum + big(loan.outstanding_principal_minor), BigInt(0));
  const worth = cash + invested + owned + lent - borrowed;
  const worthPeak = [cash, invested, owned, lent, borrowed].reduce((max, value) => (value > max ? value : max), BigInt(1));
  const worthLoading = loading || investments.isPending || assets.isPending || loans.isPending;

  const accounts = (d?.accounts ?? []).filter((account) => account.is_active);
  const investmentRows = investments.data ?? [];
  const assetRows = (assets.data ?? []).filter((row) => row.status !== "disposed");
  const activeLoans = loanRows.filter(({ loan }) => big(loan.outstanding_principal_minor) > BigInt(0));

  const exportCsv = () => {
    if (!d) return;
    const lines = [
      "Rekordly personal report",
      `Period,${d.from_date} to ${d.to_date}`,
      `Currency,${d.currency}`,
      "",
      "Metric,Value",
      `Income,"${show(d.income_minor)}"`,
      `Spending,"${show(d.expense_minor)}"`,
      `Saved,"${show(d.net_income_minor)}"`,
      `Money in,"${show(d.cash_inflow_minor)}"`,
      `Money out,"${show(d.cash_outflow_minor)}"`,
      `Cash balance,"${show(d.total_cash_balance_minor)}"`,
      `Net worth (estimate),"${show(worth)}"`,
      "",
      "Category,Spent",
      ...d.spending_by_category.map((row) => `"${row.category_name}","${show(row.total_minor)}"`),
      "",
      "Account,Balance",
      ...d.accounts.map((row) => `"${row.name}","${formatMinorAmount(row.current_balance_minor, row.currency, row.currency_exponent)}"`),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `rekordly-personal-report-${d.from_date}-to-${d.to_date}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Page>
      <PageHeader
        title="Reports"
        description={`${formatDate(fromDate)} – ${formatDate(toDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <FilterDropdown label="Period" ariaLabel="Personal report period" options={PERIODS} value={period} onChange={setPeriod} />
            <HeaderActions items={[{ key: "export", label: "Export CSV", icon: <DownloadSimple />, disabled: !d, onClick: exportCsv }]} />
          </div>
        }
      />

      {current.isError ? <Alert status="error" description="The report could not load. Try again." /> : null}

      <KpiRow>
        <KpiCard loading={loading} tone="accent" icon={ArrowDownLeft} label="Income" value={show(d?.income_minor)} delta={delta(d?.income_minor, p?.income_minor)} />
        <KpiCard loading={loading} icon={ArrowUpRight} label="Spending" value={show(d?.expense_minor)} delta={delta(d?.expense_minor, p?.expense_minor, "down")} />
        <KpiCard loading={loading} icon={PiggyBank} label={saved < BigInt(0) ? "Overspent" : "Saved"} value={show(saved < BigInt(0) ? -saved : saved)} hint={savingsRate !== null ? `${savingsRate}% of income` : "Income minus spending"} />
        <KpiCard loading={loading} icon={Wallet} label="Cash balance" value={show(d?.total_cash_balance_minor)} hint={`${accounts.length} account${accounts.length === 1 ? "" : "s"}`} />
      </KpiRow>

      <div className="grid items-start gap-4 lg:grid-cols-12">
        <BarCompareCard
          className="lg:col-span-8"
          loading={trend.isPending}
          icon={ChartBar}
          title="Income vs spending"
          action={<span className="text-[12px] text-muted">Last {trendMonths} months</span>}
          series={[
            { key: "income", label: "Income", color: "var(--primary)", total: show(trend.data?.income_minor) },
            { key: "expense", label: "Spending", color: "var(--foreground)", total: show(trend.data?.expense_minor) },
          ]}
          formatAxis={(value) => show((BigInt(Math.round(value)) * peak) / scale)}
          data={points.map((point) => ({
            label: format(parse(point.month, "yyyy-MM", new Date()), "MMM"),
            values: { income: position(point.income_minor), expense: position(point.expense_minor) },
            display: { income: show(point.income_minor), expense: show(point.expense_minor) },
          }))}
          empty="Record income or spending to see this chart."
        />
        <DonutCard
          className="lg:col-span-4"
          loading={loading}
          icon={ChartPieSlice}
          title="Spending by category"
          centerLabel="Spent"
          centerValue={show(d?.expense_minor)}
          formatMinor={(minor) => show(minor)}
          slices={(d?.spending_by_category ?? []).map((row) => ({
            key: String(row.category_id ?? row.category_name),
            label: row.category_name,
            minor: String(row.total_minor),
            display: show(row.total_minor),
          }))}
          empty="No spending in this period."
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-12">
        <BarCompareCard
          className="lg:col-span-6"
          loading={loading || previous.isPending}
          icon={ArrowsLeftRight}
          title="Period comparison"
          height={220}
          series={[
            { key: "now", label: `${formatDate(fromDate)} – ${formatDate(toDate)}`, color: "var(--primary)" },
            { key: "before", label: `${formatDate(prevFromDate)} – ${formatDate(prevToDate)}`, color: "var(--viz-other)" },
          ]}
          formatAxis={(value) => show((BigInt(Math.round(value)) * comparePeak) / scale)}
          data={compareRows.map((row) => ({
            label: row.label,
            values: { now: comparePosition(row.now), before: comparePosition(row.before) },
            display: { now: show(row.now), before: previous.isError ? "—" : show(row.before) },
          }))}
          empty="Nothing to compare yet."
        />
        <ProgressListCard
          className="lg:col-span-6"
          icon={Target}
          title="Budget vs actual"
          loading={budgets.isPending}
          action={<Link href="/budgets" className="text-[13px] font-semibold text-primary hover:underline">All budgets</Link>}
          empty="No budgets yet."
          items={(budgets.data ?? []).filter(({ budget }) => budget.status === "active").slice(0, 6).map((row) => ({
            key: String(row.budget.id),
            label: row.budget.name,
            progress: row.usage_basis_points / 10000,
            detail: `${formatMinorAmount(row.actual_spending_minor, row.budget.currency, row.budget.currency_exponent)} / ${formatMinorAmount(row.budget_amount_minor, row.budget.currency, row.budget.currency_exponent)}`,
          }))}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-12">
        {worthLoading ? <CardSkeleton className="lg:col-span-6" lines={6} /> : (
          <CardFrame className="lg:col-span-6">
            <CardHeader icon={Scales} title="What you own and owe" />
            <div className="mt-3">
              <p className="text-[12px] text-muted">Net worth (estimate)</p>
              <p className={`text-[26px] font-bold tracking-[-0.02em] tabular ${worth < BigInt(0) ? "text-danger" : ""}`}>{show(worth)}</p>
            </div>
            <ul className="mt-4 space-y-3">
              <WorthRow label="Cash in accounts" minor={cash} peak={worthPeak} show={show} />
              {invested > BigInt(0) ? <WorthRow label="Investments" minor={invested} peak={worthPeak} show={show} /> : null}
              {owned > BigInt(0) ? <WorthRow label="Things you own" minor={owned} peak={worthPeak} show={show} /> : null}
              {lent > BigInt(0) ? <WorthRow label="Owed to you" minor={lent} peak={worthPeak} show={show} /> : null}
              {borrowed > BigInt(0) ? <WorthRow label="You owe" minor={borrowed} peak={worthPeak} show={show} owe /> : null}
            </ul>
          </CardFrame>
        )}
        {accounts.length ? (
          <ProgressListCard
            className="lg:col-span-6"
            icon={Bank}
            title="Account balances"
            meaning="share"
            action={<Link href="/accounts" className="text-[13px] font-semibold text-primary hover:underline">All accounts</Link>}
            items={accounts.map((account) => ({
              key: String(account.id),
              label: account.name,
              progress: cash > BigInt(0) && big(account.current_balance_minor) > BigInt(0) ? Number((big(account.current_balance_minor) * BigInt(10000)) / cash) / 10000 : 0,
              detail: formatMinorAmount(account.current_balance_minor, account.currency, account.currency_exponent),
            }))}
          />
        ) : null}
      </div>

      {activeLoans.length || investmentRows.length || assetRows.length ? (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {activeLoans.length ? (
            <CardFrame>
              <CardHeader icon={HandCoins} title="Loans" action={<Link href="/loans" className="text-[13px] font-semibold text-primary hover:underline">All</Link>} />
              <ul className="mt-3 divide-y divide-separator">
                {activeLoans.slice(0, 5).map(({ loan }) => {
                  const paid = big(loan.principal_minor) - big(loan.outstanding_principal_minor);
                  const progress = big(loan.principal_minor) > BigInt(0) ? Number((paid * BigInt(1000)) / big(loan.principal_minor)) / 10 : 0;
                  return (
                    <li key={loan.id} className="space-y-1.5 py-3">
                      <div className="flex items-baseline justify-between gap-3 text-[13px]">
                        <span className="min-w-0 truncate font-semibold">{loan.counterparty_name} <span className="font-normal text-muted">· {loan.direction === "borrowed" ? "You owe" : "Owes you"}</span></span>
                        <span className="shrink-0 font-semibold tabular">{formatMinorAmount(loan.outstanding_principal_minor, loan.currency, loan.currency_exponent)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-surface-secondary" aria-hidden="true">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                      </div>
                      <p className="text-[12px] text-muted">{progress}% repaid</p>
                    </li>
                  );
                })}
              </ul>
            </CardFrame>
          ) : null}
          {investmentRows.length ? (
            <CardFrame>
              <CardHeader icon={TrendUp} title="Investments" action={<Link href="/investments" className="text-[13px] font-semibold text-primary hover:underline">All</Link>} />
              <ul className="mt-3 divide-y divide-separator">
                {investmentRows.slice(0, 5).map((row) => {
                  const value = big(row.latest_manual_value_minor ?? row.cost_basis_minor);
                  const gain = value - big(row.cost_basis_minor);
                  return (
                    <li key={row.id} className="flex items-center justify-between gap-3 py-3 text-[13px]">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{row.name}</span>
                        <span className={`block text-[12px] ${gain < BigInt(0) ? "text-danger" : gain > BigInt(0) ? "text-success" : "text-muted"}`}>
                          {gain === BigInt(0) ? "No change" : `${gain > BigInt(0) ? "+" : "−"}${formatMinorAmount(String(abs(gain)), row.currency, row.currency_exponent)}`}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular">{formatMinorAmount(String(value), row.currency, row.currency_exponent)}</span>
                    </li>
                  );
                })}
              </ul>
            </CardFrame>
          ) : null}
          {assetRows.length ? (
            <CardFrame>
              <CardHeader icon={Armchair} title="Personal assets" action={<Link href="/assets" className="text-[13px] font-semibold text-primary hover:underline">All</Link>} />
              <ul className="mt-3 divide-y divide-separator">
                {assetRows.slice(0, 5).map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-3 py-3 text-[13px]">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{row.name}</span>
                      <span className="block text-[12px] text-muted">{row.latest_valuation_date ? `Valued ${formatDate(row.latest_valuation_date)}` : "At cost"}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular">{formatMinorAmount(row.latest_manual_value_minor ?? row.acquisition_cost_minor, row.currency, row.currency_exponent)}</span>
                  </li>
                ))}
              </ul>
            </CardFrame>
          ) : null}
        </div>
      ) : null}

      {d ? <p className="text-[11px] text-muted">Values you entered for investments and assets are estimates. As of {formatDate(d.as_of)}.</p> : null}
    </Page>
  );
}

export function PersonalReportsPage() {
  return <WorkspaceGate>{(info) => <PersonalReportsContent {...info} />}</WorkspaceGate>;
}
