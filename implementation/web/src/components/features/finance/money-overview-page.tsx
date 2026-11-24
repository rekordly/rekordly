"use client";

import { HeaderActions } from "@/components/ui/actions-menu";

import { ArrowDownLeft, ArrowUpRight, CalendarDots, ChartPieSlice, Eye, Plus, Receipt, Scales } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth } from "date-fns";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { EmptyState, Page, PageHeader, Segmented } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { MoneyTransaction, Purchase, SupplierBill } from "@/types/finance";

import { KpiRow, sumMinor } from "./dashboard-parts";
import { StatusBadge, useCategoryOptions, useRecords, WorkspaceGate, type WorkspaceInfo } from "./shared";

function MoneyOverview({ workspaceId, currency, isBusiness, income }: WorkspaceInfo & { income: boolean }) {
  const router = useRouter();
  const showSavedBill = useSearchParams().get("view") === "bills";
  const [status, setStatus] = useState("all");
  const canWrite = usePermission("money.create");
  const { isOn } = useWorkspaceModules(workspaceId);
  const canViewPurchases = usePermission("purchases.view");
  const showDocuments = !income && isBusiness && canViewPurchases && (
    isOn("purchases") || showSavedBill
  );
  const [view, setView] = useState<"payments" | "bills" | "stock">(showSavedBill ? "bills" : "payments");
  const heading = income ? "Income" : "Expenses";
  const direction = income ? "money_in" : "money_out";
  const fromDate = format(startOfMonth(new Date()), "yyyy-MM-dd");
  const summary = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "summary", fromDate],
    queryFn: () => financeApi.summary(workspaceId, { from_date: fromDate, currency }),
  });
  const records = useRecords<MoneyTransaction>("transactions", workspaceId, { direction, status: status === "all" ? undefined : status });
  const categories = useCategoryOptions(workspaceId, direction);
  const sum = summary.data;
  const show = (minor?: string) => (sum ? formatMinorAmount(minor ?? "0", sum.currency, sum.currency_exponent) : "—");
  const topCategory = sum?.spending_by_category?.[0];
  const lastWeek = sumMinor((sum?.last_7_days ?? []).map((day) => (income ? day.income_minor : day.expense_minor)));

  const base = income ? "/income" : "/expenses";
  const path = (record: MoneyTransaction) => `${base}/${record.id}`;
  const categoryName = (record: MoneyTransaction) => categories.find(({ key }) => key === String(record.category_id))?.label;
  const title = (record: MoneyTransaction) => {
    const purpose = record.purpose !== "other" ? record.purpose : undefined;
    if (income) return record.counterparty_name || purpose || categoryName(record) || "Income";
    return purpose || categoryName(record) || "Expense";
  };
  const amount = (record: MoneyTransaction) => formatMinorAmount(record.amount_minor, record.currency, record.currency_exponent);

  const recordActions = (record: MoneyTransaction) => <AppRowActions items={[
    { key: "view", label: income ? "View income" : "View expense", icon: <Eye />, href: path(record) },
  ]} />;

  return (
    <Page>
      <PageHeader
        title={heading}
        description={income ? (isBusiness ? "Money that isn't from a sale, like commission, grants or refunds." : "Salary, gigs and any other money you receive.") : "Recent spending and recurring payments."}
        actions={<HeaderActions primary={canWrite ? <AppButton label={income ? "Record income" : "Record expense"} startContent={<Plus />} onPress={() => router.push(income ? "/income/new" : "/expenses/new")} /> : undefined} />}
      />
      <KpiRow>
        <KpiCard tone="accent" icon={income ? ArrowDownLeft : ArrowUpRight} label={`${heading} this month`}
          value={show(income ? sum?.income_minor : sum?.expense_minor)} loading={summary.isPending} />
        <KpiCard icon={CalendarDots} label="Last month"
          value={show(income ? sum?.previous?.income_minor : sum?.previous?.expense_minor)} loading={summary.isPending} />
        {income
          ? <KpiCard icon={Scales} label="Left after spending" value={show(sum?.net_minor)} loading={summary.isPending} hint="Income minus expenses this month" />
          : <KpiCard icon={ChartPieSlice} label="Biggest category" value={topCategory ? show(topCategory.total_minor) : "—"} loading={summary.isPending} hint={topCategory?.category ?? "No spending yet this month"} />}
        <KpiCard icon={Receipt} label="Last 7 days" value={show(lastWeek)} loading={summary.isPending} />
      </KpiRow>

      {showDocuments && <Segmented aria-label="Expense records" value={view} onChange={setView}
        options={[
          { key: "payments", label: "Expense payments" },
          { key: "bills", label: "Supplier bills" },
          { key: "stock", label: "Stock purchases" },
        ]} />}
      {showDocuments && view !== "payments" ? (
        <ExpenseDocuments key={view} workspaceId={workspaceId} currency={currency} bills={view === "bills"} />
      ) : <DataView
        title={heading}
        rows={records.rows} rowKey={(row) => row.id} server={records.controls}
        isLoading={records.isPending} isError={records.isError}
        searchPlaceholder={income ? "Search income" : "Search expenses"}
        onRowClick={(row) => router.push(path(row))}
        filters={<FilterDropdown label="Status" value={status} onChange={setStatus} options={[
            { key: "all", label: "All" }, { key: "posted", label: "Posted" },
            { key: "draft", label: "Draft" }, { key: "voided", label: "Voided" },
            { key: "reversed", label: "Reversed" },
          ]} />}
        toolbarActions={<div className="flex flex-wrap gap-3 text-sm font-medium text-primary">
          {income && !isBusiness && isOn("salary") && <Link href="/salary">Salary</Link>}
          {income && !isBusiness && isOn("gigs") && <Link href="/gigs">Gigs</Link>}
        </div>}
        empty={<EmptyState icon={Receipt} title={income ? "No income records found" : "No expense records found"} />}
        columns={[
          { key: "date", label: "Date", sortValue: (row) => row.effective_date, render: (row) => formatDate(row.effective_date) },
          { key: "record", label: income ? "Record" : "Item or purpose", sortValue: title, render: (row) => <Link href={path(row)} className="font-semibold hover:underline">{title(row)}</Link> },
          ...(!income ? [{ key: "supplier", label: "Supplier", render: (row: MoneyTransaction) => row.counterparty_name || "—" }] : []),
          { key: "category", label: "Category", render: (row) => categoryName(row) ?? "—" },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "amount", label: "Amount", align: "right", sortValue: (row) => String(row.amount_minor), render: (row) => <span className="tabular font-semibold">{amount(row)}</span> },
          { key: "actions", label: "", align: "right", render: recordActions },
        ]}
        renderCard={(row) => <RecordCard icon={<Receipt />} title={<Link href={path(row)}>{title(row)}</Link>}
          amount={amount(row)} reference={!income && row.counterparty_name ? `${row.counterparty_name} · ${formatDate(row.effective_date)}` : formatDate(row.effective_date)} status={<StatusBadge status={row.status} />} actions={recordActions(row)}
          onView={() => router.push(path(row))} />}
      />}
    </Page>
  );
}

function ExpenseDocuments({ workspaceId, currency, bills }: { workspaceId: number; currency: string; bills: boolean }) {
  const router = useRouter();
  const records = useRecords<SupplierBill | Purchase>(bills ? "supplier-bills" : "purchases", workspaceId);
  const rows = records.rows.map((record) => {
    if ("total_minor" in record) {
      const total = BigInt(record.total_minor);
      const balance = BigInt(record.outstanding_minor);
      const settled = total - balance - BigInt(record.credited_minor ?? 0);
      return {
        id: record.id,
        title: record.description || record.supplier_invoice_number || `Supplier bill #${record.id}`,
        supplier: record.supplier_name || record.supplier?.name,
        date: record.bill_date,
        total, balance,
        paid: settled > BigInt(0) ? settled : BigInt(0),
        currency: record.currency ?? currency,
        exponent: record.currency_exponent ?? 2,
        status: record.status,
        href: `/bills/${record.id}`,
      };
    }
    const total = BigInt(record.total_amount_minor);
    const paid = BigInt(record.paid_amount_minor);
    return {
      id: record.id,
      title: record.reference || `Stock purchase #${record.id}`,
      supplier: record.supplier_name,
      date: record.purchase_date,
      total, paid, balance: total - paid,
      currency: record.currency,
      exponent: record.currency_exponent,
      status: record.status,
      href: `/purchases/${record.id}`,
    };
  });
  const money = (row: (typeof rows)[number], value: bigint) => formatMinorAmount(value.toString(), row.currency, row.exponent);
  const heading = bills ? "Supplier bills" : "Stock purchases";
  return <DataView
    title={heading}
    rows={rows} rowKey={(row) => row.id} server={records.controls}
    isLoading={records.isPending} isError={records.isError}
    searchPlaceholder={bills ? "Search supplier bills" : "Search stock purchases"}
    onRowClick={(row) => router.push(row.href)}
    empty={<EmptyState icon={Receipt} title={bills ? "No supplier bills found" : "No stock purchases found"} />}
    columns={[
      { key: "date", label: "Date", render: (row) => row.date ? formatDate(row.date) : "—" },
      { key: "record", label: "Record", render: (row) => <Link href={row.href} className="font-semibold hover:underline">{row.title}</Link> },
      { key: "supplier", label: "Supplier", render: (row) => row.supplier || "—" },
      { key: "total", label: "Total", align: "right", render: (row) => money(row, row.total) },
      { key: "paid", label: "Paid", align: "right", render: (row) => money(row, row.paid) },
      { key: "balance", label: "Balance", align: "right", render: (row) => money(row, row.balance) },
      { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
    ]}
    renderCard={(row) => <RecordCard icon={<Receipt />} title={<Link href={row.href}>{row.title}</Link>}
      reference={row.supplier} amount={money(row, row.total)} status={<StatusBadge status={row.status} />}
      onView={() => router.push(row.href)} />}
  />;
}

function MoneyOverviewPage({ income }: { income: boolean }) {
  return <WorkspaceGate>{(workspace) => (
    <PermissionGuard permission="money.view"><MoneyOverview key={workspace.workspaceId} {...workspace} income={income} /></PermissionGuard>
  )}</WorkspaceGate>;
}

export function ExpensesPage() { return <MoneyOverviewPage income={false} />; }

export function IncomePage() { return <MoneyOverviewPage income />; }
