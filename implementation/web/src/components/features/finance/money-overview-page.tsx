"use client";

import { HeaderActions } from "@/components/ui/actions-menu";

import { ArrowDownLeft, ArrowUpRight, CalendarDots, ChartPieSlice, Eye, Plus, Receipt, Scales } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth } from "date-fns";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { MoneyActivityRow } from "@/types/finance";

import { KpiRow, sumMinor } from "./dashboard-parts";
import { StatusBadge, WorkspaceGate, type WorkspaceInfo } from "./shared";

function MoneyOverview({ workspaceId, currency, isBusiness, income }: WorkspaceInfo & { income: boolean }) {
  const router = useRouter();
  const initialView = useSearchParams().get("view");
  const [status, setStatus] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState(
    !income && initialView === "bills" ? "source:stock_bills" : "all",
  );
  const canWrite = usePermission("money.create");
  const { isOn } = useWorkspaceModules(workspaceId);
  const heading = income ? "Income" : "Expenses";
  const direction = income ? "money_in" : "money_out";
  const fromDate = format(startOfMonth(new Date()), "yyyy-MM-dd");

  const summary = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "summary", fromDate],
    queryFn: () => financeApi.summary(workspaceId, { from_date: fromDate, currency }),
  });

  const categoriesQuery = useQuery({
    queryKey: moneyKeys.categories(workspaceId, direction),
    queryFn: () => moneyApi.listCategories({ workspaceId, direction }),
  });

  const parsedSource = categoryFilter.startsWith("source:") ? categoryFilter.slice("source:".length) : undefined;
  const parsedCategoryId = categoryFilter.startsWith("cat:") ? Number(categoryFilter.slice("cat:".length)) : undefined;

  const activity = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "money-activity", direction, parsedSource ?? "all", parsedCategoryId ?? 0, status],
    queryFn: () =>
      moneyApi.listMoneyActivity(workspaceId, {
        direction,
        source: parsedSource,
        category_id: parsedCategoryId,
        status: status === "all" ? undefined : status,
      }),
  });

  const categoryFilterOptions = useMemo(() => {
    const opts: Array<{ key: string; label: string }> = [{ key: "all", label: "All categories" }];
    if (!income) {
      opts.push({ key: "source:other_expenses", label: "Other expenses" });
      if (isBusiness) {
        opts.push({ key: "source:stock_bills", label: "Stock & supplier bills" });
        opts.push({ key: "source:payroll", label: "Payroll & contractors" });
      }
      if (isOn("subscriptions")) {
        opts.push({ key: "source:subscriptions", label: "Subscriptions" });
      }
    } else {
      if (isBusiness) {
        opts.push({ key: "source:sales", label: "Sales" });
      } else {
        if (isOn("salary")) opts.push({ key: "source:salary", label: "Salary" });
        if (isOn("gigs")) opts.push({ key: "source:gigs", label: "Gigs" });
      }
      opts.push({ key: "source:other_income", label: "Other income" });
    }

    const mains = (categoriesQuery.data ?? [])
      .filter((c) => !c.parent_id && c.is_active)
      .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0) || a.name.localeCompare(b.name));
    for (const main of mains) {
      opts.push({ key: `cat:${main.id}`, label: main.name });
    }
    return opts;
  }, [categoriesQuery.data, income, isBusiness, isOn]);

  const sum = summary.data;
  const show = (minor?: string) => (sum ? formatMinorAmount(minor ?? "0", sum.currency, sum.currency_exponent) : "—");
  const topCategory = sum?.spending_by_category?.[0];
  const lastWeek = sumMinor((sum?.last_7_days ?? []).map((day) => (income ? day.income_minor : day.expense_minor)));
  const rows = activity.data ?? [];

  const amount = (row: MoneyActivityRow) => formatMinorAmount(row.amount_minor, row.currency || currency, row.currency_exponent ?? 2);
  const recordActions = (row: MoneyActivityRow) => (
    <AppRowActions
      items={[
        { key: "view", label: "View record", icon: <Eye />, href: row.href },
      ]}
    />
  );

  return (
    <Page>
      <PageHeader
        title={heading}
        description={
          income
            ? isBusiness
              ? "All business income including sales, service fees, grants and refunds."
              : "Salary, gigs and any other money you receive."
            : isBusiness
              ? "Operating expenses, payroll, subscriptions, and stock & supplier bills in one place."
              : "Everyday spending, health, housing, utilities and recurring bills."
        }
        actions={
          <HeaderActions
            primary={
              canWrite ? (
                <AppButton
                  label={income ? "Record income" : "Record expense"}
                  startContent={<Plus />}
                  onPress={() => router.push(income ? "/income/new" : "/expenses/new")}
                />
              ) : undefined
            }
          />
        }
      />

      <KpiRow>
        <KpiCard
          tone="accent"
          icon={income ? ArrowDownLeft : ArrowUpRight}
          label={`${heading} this month`}
          value={show(income ? sum?.income_minor : sum?.expense_minor)}
          loading={summary.isPending}
        />
        <KpiCard
          icon={CalendarDots}
          label="Last month"
          value={show(income ? sum?.previous?.income_minor : sum?.previous?.expense_minor)}
          loading={summary.isPending}
        />
        {income ? (
          <KpiCard
            icon={Scales}
            label="Left after spending"
            value={show(sum?.net_minor)}
            loading={summary.isPending}
            hint="Income minus expenses this month"
          />
        ) : (
          <KpiCard
            icon={ChartPieSlice}
            label="Biggest category"
            value={topCategory ? show(topCategory.total_minor) : "—"}
            loading={summary.isPending}
            hint={topCategory?.category ?? "No spending yet this month"}
          />
        )}
        <KpiCard icon={Receipt} label="Last 7 days" value={show(lastWeek)} loading={summary.isPending} />
      </KpiRow>

      <DataView<MoneyActivityRow>
        title={heading}
        rows={rows}
        rowKey={(row) => row.row_key}
        isLoading={activity.isPending}
        isError={activity.isError}
        searchPlaceholder={income ? "Search income, sales, salary or gigs" : "Search expenses, suppliers, payroll or bills"}
        onRowClick={(row) => router.push(row.href)}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <FilterDropdown
              label="Category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={categoryFilterOptions}
            />
            <FilterDropdown
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { key: "all", label: "All" },
                { key: "posted", label: "Posted" },
                { key: "paid", label: "Paid" },
                { key: "partially_paid", label: "Partially paid" },
                { key: "unpaid", label: "Unpaid" },
                { key: "draft", label: "Draft" },
                { key: "voided", label: "Voided" },
                { key: "reversed", label: "Reversed" },
              ]}
            />
          </div>
        }
        toolbarActions={
          <div className="flex flex-wrap gap-3 text-sm font-medium text-primary">
            {income && !isBusiness && isOn("salary") && <Link href="/salary">Salary</Link>}
            {income && !isBusiness && isOn("gigs") && <Link href="/gigs">Gigs</Link>}
            {!income && isBusiness && isOn("payroll") && <Link href="/people/payroll">Payroll</Link>}
            {!income && isBusiness && (isOn("purchases") || isOn("stock")) && <Link href="/purchases/new">Stock purchase</Link>}
            {!income && isOn("subscriptions") && <Link href="/subscriptions">Subscriptions</Link>}
          </div>
        }
        empty={<EmptyState icon={Receipt} title={income ? "No income records found" : "No expense records found"} />}
        columns={[
          { key: "date", label: "Date", sortValue: (row) => row.effective_date, render: (row) => formatDate(row.effective_date) },
          {
            key: "record",
            label: income ? "Record" : "Item or purpose",
            sortValue: (row) => row.title,
            render: (row) => (
              <div className="space-y-0.5">
                <Link href={row.href} className="font-semibold hover:underline">
                  {row.title}
                </Link>
                {row.item_count > 0 ? (
                  <p className="text-[11.5px] text-muted">{row.item_count} itemized {row.item_count === 1 ? "line" : "lines"}</p>
                ) : null}
              </div>
            ),
          },
          {
            key: "counterparty",
            label: income ? "Customer / source" : "Supplier / payee",
            render: (row) => row.counterparty_name || "—",
          },
          {
            key: "category",
            label: "Category / type",
            render: (row) => row.category_name || row.source_label || "—",
          },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          {
            key: "amount",
            label: "Amount",
            align: "right",
            sortValue: (row) => row.amount_minor,
            render: (row) => (
              <div className="text-right">
                <span className="tabular font-semibold">{amount(row)}</span>
                {row.balance_minor && BigInt(row.balance_minor) > BigInt(0) ? (
                  <p className="text-[11px] text-muted">
                    Bal: {formatMinorAmount(row.balance_minor, row.currency || currency, row.currency_exponent ?? 2)}
                  </p>
                ) : null}
              </div>
            ),
          },
          { key: "actions", label: "", align: "right", render: recordActions },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<Receipt />}
            title={<Link href={row.href}>{row.title}</Link>}
            amount={amount(row)}
            reference={[row.counterparty_name, row.category_name || row.source_label, formatDate(row.effective_date)].filter(Boolean).join(" · ")}
            status={<StatusBadge status={row.status} />}
            actions={recordActions(row)}
            onView={() => router.push(row.href)}
          />
        )}
      />
    </Page>
  );
}

function MoneyOverviewPage({ income }: { income: boolean }) {
  return (
    <WorkspaceGate>
      {(workspace) => (
        <PermissionGuard permission="money.view">
          <MoneyOverview key={workspace.workspaceId} {...workspace} income={income} />
        </PermissionGuard>
      )}
    </WorkspaceGate>
  );
}

export function ExpensesPage() {
  return <MoneyOverviewPage income={false} />;
}

export function IncomePage() {
  return <MoneyOverviewPage income />;
}
