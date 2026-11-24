"use client";

import { DownloadSimple } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { EmptyState } from "@/components/ui/page";
import { HeaderActions } from "@/components/ui/actions-menu";

import { Page, PageHeader, SectionHeader, Segmented } from "@/components/ui/page";
import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, PiggyBank } from "@phosphor-icons/react";

import { CardFrame, CardHeader, KpiCard } from "@/components/ui/cards";

import { KpiRow } from "../finance/dashboard-parts";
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

function ReportTable({ title, rows, loading, error }: { title: string; rows: ReportRow[]; loading: boolean; error: boolean }) {
  return <DataView<ReportRow> selectable={false} title={title} rows={rows} rowKey={(row) => row.id} isLoading={loading} isError={error}
    searchPlaceholder={`Search ${title.toLowerCase()}`} getSearchText={(row) => [row.name, row.detail, row.note].filter(Boolean).join(" ")}
    empty={<EmptyState title={`No ${title.toLowerCase()} to show`} />}
    columns={[
      { key: "name", label: "Name", render: (row) => <span className="font-semibold">{row.name}</span> },
      { key: "details", label: "Details", render: (row) => row.detail ?? "—" },
      { key: "amount", label: "Amount", align: "right", render: (row) => <div>
        <span className="tabular font-semibold">{row.amount}</span>{row.note && <p className="text-xs text-muted">{row.note}</p>}
      </div> },
    ]}
    renderCard={(row) => <RecordCard icon={<PiggyBank />} title={row.name} reference={row.detail} amount={row.amount}
      meta={row.note ? [{ label: "Details", value: row.note }] : undefined} />} />;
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

      {/* 1. Cash movement & 2. Income vs Expense */}
      <div className="space-y-3">
        <SectionHeader
          title="Cash movement vs Income & Expense"
          description={d ? `${formatDate(d.from_date)} to ${formatDate(d.to_date)} · ${d.currency}` : "Selected period"}
        />
        <KpiRow>
          <KpiCard loading={loading} tone="accent" icon={ArrowsLeftRight} label="Net cash movement" value={show(d?.net_cash_movement_minor)} hint="Inflow minus outflow" />
          <KpiCard loading={loading} icon={ArrowDownLeft} label="Cash inflow" value={show(d?.cash_inflow_minor)} hint="All money that came in" />
          <KpiCard loading={loading} icon={ArrowUpRight} label="Cash outflow" value={show(d?.cash_outflow_minor)} hint="All money that went out" />
          <KpiCard loading={loading} icon={PiggyBank} label="Net income" value={show(d?.net_income_minor)} hint="Income minus expense" />
        </KpiRow>
      </div>

      {/* 3. Period Comparison */}
      <CardFrame className="gap-3">
        <CardHeader title="Period comparison" />
        <p className="text-xs text-muted">{formatDate(fromDate)} – {formatDate(toDate)} vs {formatDate(prevFromDate)} – {formatDate(prevToDate)}</p>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          {[
            { label: "Cash inflow", current: d?.cash_inflow_minor, previous: p?.cash_inflow_minor },
            { label: "Cash outflow", current: d?.cash_outflow_minor, previous: p?.cash_outflow_minor },
            { label: "Income", current: d?.income_minor, previous: p?.income_minor },
            { label: "Expenses", current: d?.expense_minor, previous: p?.expense_minor },
          ].map(({ label, current, previous }) => <div key={label} className="min-w-0 border-t border-border pt-2">
            <dt className="text-muted">{label}</dt>
            <dd className="tabular font-semibold">{show(current)}</dd>
            <dd className="text-xs text-muted">Previous {show(previous)}</dd>
          </div>)}
        </dl>
      </CardFrame>

      <Segmented aria-label="Report section" options={REPORT_SECTIONS} value={section} onChange={setSection} />
      {section === "spending" && <ReportTable title="Spending by category" loading={loading} error={currentDash.isError}
        rows={(d?.spending_by_category ?? []).map((row) => ({ id: row.category_id ?? row.category_name, name: row.category_name, amount: show(row.total_minor) }))} />}
      {section === "accounts" && <ReportTable title="Account balances" loading={loading} error={currentDash.isError}
        rows={(d?.accounts ?? []).map((row) => ({ id: row.id, name: row.name,
          detail: `${row.account_type.replace(/_/g, " ")}${row.is_active ? "" : " · Archived"}`,
          amount: formatMinorAmount(row.current_balance_minor, row.currency, row.currency_exponent),
        }))} />}
      {section === "budgets" && <ReportTable title="Budget vs actual" loading={budgets.isPending} error={budgets.isError}
        rows={(budgets.data ?? []).map(({ budget, ...row }) => ({
          id: budget.id, name: budget.name, detail: `${formatDate(budget.start_date)} – ${formatDate(budget.end_date)} · ${row.usage_percentage_formatted}`,
          amount: `${formatMinorAmount(row.actual_spending_minor, budget.currency, budget.currency_exponent)} of ${formatMinorAmount(row.budget_amount_minor, budget.currency, budget.currency_exponent)}`,
          note: `${formatMinorAmount(row.remaining_minor, budget.currency, budget.currency_exponent)} remaining`,
        }))} />}
      {section === "loans" && <ReportTable title="Loans" loading={loans.isPending} error={loans.isError}
        rows={(loans.data ?? []).map(({ loan, derived_status }) => ({
          id: loan.id, name: loan.counterparty_name, detail: `${loan.direction} · ${derived_status.replace(/_/g, " ")}`,
          amount: formatMinorAmount(loan.outstanding_principal_minor, loan.currency, loan.currency_exponent),
          note: `Original ${formatMinorAmount(loan.principal_minor, loan.currency, loan.currency_exponent)}`,
        }))} />}
      {section === "investments" && <ReportTable title="Investments" loading={investments.isPending} error={investments.isError}
        rows={(investments.data ?? []).map((row) => ({
          id: row.id, name: row.name,
          detail: `Cost ${formatMinorAmount(row.cost_basis_minor, row.currency, row.currency_exponent)} · Income ${formatMinorAmount(row.total_income_minor, row.currency, row.currency_exponent)}`,
          amount: row.latest_manual_value_minor ? formatMinorAmount(row.latest_manual_value_minor, row.currency, row.currency_exponent) : "Not valued",
          note: row.latest_valuation_date ? `Manual estimate · ${formatDate(row.latest_valuation_date)}` : undefined,
        }))} />}
      {section === "assets" && <ReportTable title="Personal assets" loading={assets.isPending} error={assets.isError}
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
