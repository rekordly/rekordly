"use client";

import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, ChartBar, DownloadSimple, MagnifyingGlass, PiggyBank, Tag } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppInput } from "@/components/ui/app-input";
import { HeaderActions } from "@/components/ui/actions-menu";

import { Page, PageHeader, Segmented } from "@/components/ui/page";

import { CardFrame, CardHeader, CardSkeleton, KpiCard, KpiRow, ProgressListCard } from "@/components/ui/cards";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { personalApi, personalKeys } from "@/lib/personal-finance";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const PERIODS = [
  { key: "1", label: "This month" },
  { key: "3", label: "3 months" },
  { key: "6", label: "6 months" },
  { key: "12", label: "12 months" },
] as const;

type Period = (typeof PERIODS)[number]["key"];

const REPORT_SECTIONS = [
  { key: "spending", label: "Spending" },
  { key: "accounts", label: "Accounts" },
  { key: "budgets", label: "Budgets" },
  { key: "loans", label: "Loans" },
  { key: "investments", label: "Investments" },
  { key: "assets", label: "Assets" },
] as const;

type ReportSection = (typeof REPORT_SECTIONS)[number]["key"];
type ReportRow = { id: number | string; name: string; detail?: string; amount: string; note?: string };

function ReportCards({ title, rows, loading, error }: { title: string; rows: ReportRow[]; loading: boolean; error: boolean }) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase();
  const visible = rows.filter(({ name, detail, note }) => [name, detail, note].join(" ").toLocaleLowerCase().includes(term));

  return <section aria-label={title} className="space-y-4">
    <CardFrame className="gap-3 sm:flex-row sm:items-center sm:justify-between">
      <CardHeader title={title} />
      <AppInput type="search" aria-label={`Search ${title.toLowerCase()}`} placeholder={`Search ${title.toLowerCase()}`}
        size="sm" startContent={<MagnifyingGlass />} containerClassName="sm:max-w-64"
        value={search} onChange={(event) => setSearch(event.target.value)} />
      {!loading && !error && !visible.length &&
        <p role="status" className="text-sm text-muted">{term ? "No results match your search." : "Nothing to show yet."}</p>}
    </CardFrame>
    {error && <Alert status="error" description={`Unable to load ${title.toLowerCase()}.`} />}
    {loading && <CardSkeleton lines={4} />}
    {!loading && !error && visible.length > 0 && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {visible.map(({ id, name, detail, amount, note }) => <CardFrame key={id}>
        <CardHeader title={name} />
        {detail && <p className="mt-1 text-sm text-muted capitalize">{detail}</p>}
        <p className="mt-3 break-words text-xl font-semibold tabular">{amount}</p>
        {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      </CardFrame>)}
    </div>}
  </section>;
}

type ComparisonMetric = { label: string; current: string; previous?: string };

function PeriodComparisonCard({ metrics, currentDates, previousDates, show, loading, previousError }: {
  metrics: ComparisonMetric[];
  currentDates: string;
  previousDates: string;
  show: (value: string) => string;
  loading: boolean;
  previousError: boolean;
}) {
  if (loading) return <CardSkeleton lines={6} />;
  const magnitude = (value?: string) => {
    const amount = BigInt(value ?? 0);
    return amount < BigInt(0) ? -amount : amount;
  };
  const peak = metrics.flatMap(({ current, previous }) => [current, previous])
    .reduce((max, value) => magnitude(value) > max ? magnitude(value) : max, BigInt(1));

  return <CardFrame>
    <CardHeader icon={ChartBar} title="Period comparison" />
    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
      <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full bg-primary" aria-hidden="true" />{currentDates}</span>
      {metrics.some(({ previous }) => previous !== undefined) &&
        <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full bg-muted" aria-hidden="true" />{previousDates}</span>}
    </div>
    {previousError && <p role="status" className="mt-3 text-sm text-muted">The previous period could not be loaded.</p>}
    <ul className="mt-5 grid gap-x-6 gap-y-5 sm:grid-cols-2">
      {metrics.map(({ label, current, previous }) => <li key={label} className="min-w-0">
        <h3 className="text-sm font-medium">{label}</h3>
        {[{ label: "Current period", value: current, fill: "bg-primary" }, { label: "Previous period", value: previous, fill: "bg-muted" }]
          .map(({ label, value, fill }) => value !== undefined && <div key={label} className="mt-2">
            <p className="mb-1 text-xs text-muted tabular"><span className="sr-only">{label} </span>{show(value)}</p>
            <div aria-hidden="true" className="h-1.5 rounded-full bg-surface-secondary">
              <div className={`h-full rounded-full ${fill}`} style={{ width: `${Number(magnitude(value) * BigInt(10000) / peak) / 100}%` }} />
            </div>
          </div>)}
      </li>)}
    </ul>
  </CardFrame>;
}

function PersonalReportsContent({ workspaceId, currency, isBusiness }: WorkspaceInfo) {
  const [section, setSection] = useState<ReportSection>("spending");
  const [period, setPeriod] = useState<Period>("1");
  const months = Number(period);
  const now = new Date();
  const fromDate = format(startOfMonth(subMonths(now, months - 1)), "yyyy-MM-dd");
  const toDate = format(now, "yyyy-MM-dd");

  const prevEnd = endOfMonth(subMonths(startOfMonth(subMonths(now, months - 1)), 1));
  const prevStart = startOfMonth(subMonths(prevEnd, months - 1));
  const prevFromDate = format(prevStart, "yyyy-MM-dd");
  const prevToDate = format(prevEnd, "yyyy-MM-dd");

  const currentDash = useQuery({
    queryKey: [...personalKeys.dashboard(workspaceId, fromDate, toDate), "report"],
    queryFn: () => personalApi.getDashboard(workspaceId, { from_date: fromDate, to_date: toDate, currency }),
    enabled: !isBusiness,
  });

  const previousDash = useQuery({
    queryKey: [...personalKeys.dashboard(workspaceId, prevFromDate, prevToDate), "report-prev"],
    queryFn: () => personalApi.getDashboard(workspaceId, { from_date: prevFromDate, to_date: prevToDate, currency }),
    enabled: !isBusiness,
  });

  const budgets = useQuery({
    queryKey: personalKeys.budgets(workspaceId),
    queryFn: () => personalApi.listBudgets(workspaceId),
    enabled: !isBusiness,
  });

  const loans = useQuery({
    queryKey: personalKeys.loans(workspaceId),
    queryFn: () => personalApi.listLoans(workspaceId),
    enabled: !isBusiness,
  });

  const investments = useQuery({
    queryKey: personalKeys.investments(workspaceId),
    queryFn: () => personalApi.listInvestments(workspaceId),
    enabled: !isBusiness,
  });

  const assets = useQuery({
    queryKey: personalKeys.assets(workspaceId),
    queryFn: () => personalApi.listAssets(workspaceId),
    enabled: !isBusiness,
  });

  if (isBusiness) {
    return (
      <Page>
        <PageHeader title="Personal reports" description="Switch to your Personal space to view Personal reports." />
        <Alert status="info" description="Personal reports are strictly separated from Business books." />
      </Page>
    );
  }

  const d = currentDash.data;
  const p = previousDash.data;
  const exp = d?.currency_exponent ?? 2;
  const show = (val?: string) => formatMinorAmount(val ?? "0", d?.currency ?? currency, exp);
  const loading = currentDash.isPending;
  const categories = d?.spending_by_category ?? [];
  const categoryTotal = categories.reduce((sum, row) => sum + BigInt(row.total_minor), BigInt(0));
  const metrics = d ? [
    { label: "Cash inflow", current: d.cash_inflow_minor, previous: p?.cash_inflow_minor },
    { label: "Cash outflow", current: d.cash_outflow_minor, previous: p?.cash_outflow_minor },
    { label: "Income", current: d.income_minor, previous: p?.income_minor },
    { label: "Expenses", current: d.expense_minor, previous: p?.expense_minor },
  ] : [];

  const exportCsv = () => {
    if (!d) return;
    const lines: string[] = [
      `Rekordly Personal Finance Report`,
      `Period,${d.from_date} to ${d.to_date}`,
      `As Of,${d.as_of}`,
      `Currency,${d.currency}`,
      `Basis,"${d.basis_note}"`,
      ``,
      `Section,Metric,Value`,
      `Cash Movement,Came In,"${show(d.cash_inflow_minor)}"`,
      `Cash Movement,Went Out,"${show(d.cash_outflow_minor)}"`,
      `Cash Movement,Net Cash Movement,"${show(d.net_cash_movement_minor)}"`,
      `Income vs Expense,Income,"${show(d.income_minor)}"`,
      `Income vs Expense,Expense,"${show(d.expense_minor)}"`,
      `Income vs Expense,Net Income,"${show(d.net_income_minor)}"`,
      ``,
      `Spending by Category,Category,Amount`,
      ...d.spending_by_category.map((c) => `Category,"${c.category_name}","${show(c.total_minor)}"`),
      ``,
      `Accounts,Name,Balance`,
      ...d.accounts.map((a) => `Account,"${a.name} (${a.account_type})","${formatMinorAmount(a.current_balance_minor, a.currency, a.currency_exponent)}"`),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rekordly-personal-report-${d.from_date}-to-${d.to_date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Page>
      <PageHeader
        title="Personal reports"
        description="How your money moved this period."
        actions={<HeaderActions items={[{ key: "export", label: "Export CSV", icon: <DownloadSimple />, disabled: !d, onClick: exportCsv }]} /> }
      />

      <Segmented size="sm" aria-label="Report period" options={PERIODS} value={period} onChange={setPeriod} />

      {currentDash.isError ? (
        <Alert status="error" description="Unable to load Personal report figures. Please retry." />
      ) : null}

      <KpiRow>
        <KpiCard loading={loading} tone="accent" icon={ArrowsLeftRight} label="Net cash movement" value={d ? show(d.net_cash_movement_minor) : "—"} hint="Inflow minus outflow" />
        <KpiCard loading={loading} icon={ArrowDownLeft} label="Cash inflow" value={d ? show(d.cash_inflow_minor) : "—"} hint="All money that came in" />
        <KpiCard loading={loading} icon={ArrowUpRight} label="Cash outflow" value={d ? show(d.cash_outflow_minor) : "—"} hint="All money that went out" />
        <KpiCard loading={loading} icon={PiggyBank} label="Net income" value={d ? show(d.net_income_minor) : "—"} hint="Income minus expenses" />
      </KpiRow>

      <Segmented aria-label="Report section" options={REPORT_SECTIONS} value={section} onChange={setSection} />
      {section === "spending" && !currentDash.isError && <div className="grid items-start gap-4 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-3">
          <PeriodComparisonCard metrics={metrics} show={show} loading={loading} previousError={previousDash.isError}
            currentDates={`${formatDate(fromDate)} – ${formatDate(toDate)}`}
            previousDates={`${formatDate(prevFromDate)} – ${formatDate(prevToDate)}`} />
        </div>
        <ProgressListCard className="xl:col-span-2" icon={Tag} title="Spending by category" meaning="share" loading={loading}
          empty="No spending recorded for this period."
          items={categories.map((category) => ({
            key: String(category.category_id ?? category.category_name),
            label: category.category_name,
            detail: show(category.total_minor),
            progress: categoryTotal > BigInt(0) ? Number(BigInt(category.total_minor) * BigInt(10000) / categoryTotal) / 10000 : 0,
          }))} />
      </div>}
      {section === "accounts" && <ReportCards title="Account balances" loading={loading} error={currentDash.isError}
        rows={(d?.accounts ?? []).map((row) => ({ id: row.id, name: row.name,
          detail: `${row.account_type.replace(/_/g, " ")}${row.is_active ? "" : " · Archived"}`,
          amount: formatMinorAmount(row.current_balance_minor, row.currency, row.currency_exponent),
        }))} />}
      {section === "budgets" && <ReportCards title="Budget vs actual" loading={budgets.isPending} error={budgets.isError}
        rows={(budgets.data ?? []).map(({ budget, ...row }) => ({
          id: budget.id, name: budget.name, detail: `${formatDate(budget.start_date)} – ${formatDate(budget.end_date)} · ${row.usage_percentage_formatted}`,
          amount: `${formatMinorAmount(row.actual_spending_minor, budget.currency, budget.currency_exponent)} of ${formatMinorAmount(row.budget_amount_minor, budget.currency, budget.currency_exponent)}`,
          note: `${formatMinorAmount(row.remaining_minor, budget.currency, budget.currency_exponent)} remaining`,
        }))} />}
      {section === "loans" && <ReportCards title="Loans" loading={loans.isPending} error={loans.isError}
        rows={(loans.data ?? []).map(({ loan, derived_status }) => ({
          id: loan.id, name: loan.counterparty_name, detail: `${loan.direction} · ${derived_status.replace(/_/g, " ")}`,
          amount: formatMinorAmount(loan.outstanding_principal_minor, loan.currency, loan.currency_exponent),
          note: `Original ${formatMinorAmount(loan.principal_minor, loan.currency, loan.currency_exponent)}`,
        }))} />}
      {section === "investments" && <ReportCards title="Investments" loading={investments.isPending} error={investments.isError}
        rows={(investments.data ?? []).map((row) => ({
          id: row.id, name: row.name,
          detail: `Cost ${formatMinorAmount(row.cost_basis_minor, row.currency, row.currency_exponent)} · Income ${formatMinorAmount(row.total_income_minor, row.currency, row.currency_exponent)}`,
          amount: row.latest_manual_value_minor ? formatMinorAmount(row.latest_manual_value_minor, row.currency, row.currency_exponent) : "Not valued",
          note: row.latest_valuation_date ? `Manual estimate · ${formatDate(row.latest_valuation_date)}` : undefined,
        }))} />}
      {section === "assets" && <ReportCards title="Personal assets" loading={assets.isPending} error={assets.isError}
        rows={(assets.data ?? []).map((row) => ({
          id: row.id, name: row.name, detail: `${row.status} · Cost ${formatMinorAmount(row.acquisition_cost_minor, row.currency, row.currency_exponent)}`,
          amount: row.disposal_proceeds_minor ? formatMinorAmount(row.disposal_proceeds_minor, row.currency, row.currency_exponent)
            : row.latest_manual_value_minor ? formatMinorAmount(row.latest_manual_value_minor, row.currency, row.currency_exponent) : "Not valued",
          note: row.disposal_proceeds_minor ? "Disposal proceeds" : row.latest_valuation_date ? `Manual estimate · ${formatDate(row.latest_valuation_date)}` : undefined,
        }))} />}

      {d ? (
        <p className="text-[11px] text-muted">
          {d.basis_note} Manual valuations are user-entered estimates with as-of dates, not live market prices. As of {formatDate(d.as_of)}.
        </p>
      ) : null}
    </Page>
  );
}

export function PersonalReportsPage() {
  return (
    <WorkspaceGate>
      {(info) => <PersonalReportsContent {...info} />}
    </WorkspaceGate>
  );
}
