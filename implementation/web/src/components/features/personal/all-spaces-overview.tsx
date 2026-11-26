"use client";

// All spaces: the owner's view across their personal space and the businesses
// they own. Follows the page standard: header (Actions + one primary), four
// KPI cards, two chart cards, then a DataView of spaces. Read-only: to record
// something, open a space. Money moved between your own spaces is counted once.

import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, Buildings, ChartBar, ChartLineUp, Eye, FileText, Receipt, UserCircle, Vault } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth, subMonths } from "date-fns";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { HeaderActions } from "@/components/ui/actions-menu";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { BarCompareCard, DonutCard, KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { AllOwnerSummary } from "@/types/personal-finance";

import { PeriodSelect, type DashboardPeriod } from "../finance/dashboard-parts";

type SpaceRow = AllOwnerSummary["workspaces"][number];

/** Bounded drawing value from a minor-unit string (exact money stays in `display`). */
const toNumber = (minor: string, exponent: number) => Number(BigInt(minor || "0")) / 10 ** exponent;

export function AllSpacesOverview() {
  const router = useRouter();
  const { inScope, selectWorkspace } = useActiveWorkspace();
  const anchorId = inScope[0]?.id ?? 0;
  const [period, setPeriod] = useState<DashboardPeriod>("1");
  const fromDate = format(startOfMonth(subMonths(new Date(), Number(period) - 1)), "yyyy-MM-dd");
  const toDate = format(new Date(), "yyyy-MM-dd");

  const summary = useQuery({
    queryKey: personalKeys.allSummary(fromDate, toDate),
    queryFn: () => personalApi.getAllSummary(anchorId, { from_date: fromDate, to_date: toDate }),
    enabled: anchorId > 0,
  });

  const data = summary.data;
  const main = data?.combined_by_currency[0];
  const money = (minor: string | undefined, currency = main?.currency ?? "NGN", exponent = main?.currency_exponent ?? 2) =>
    minor === undefined ? "—" : formatMinorAmount(minor, currency, exponent);
  const spaces = data?.workspaces ?? [];
  const sameCurrency = spaces.filter((space) => space.currency === (main?.currency ?? space.currency));
  const open = (space: SpaceRow) => {
    selectWorkspace(space.workspace_id);
    router.push("/dashboard");
  };
  const spaceIcon = (space: SpaceRow) => (space.kind === "business" ? <Buildings size={18} /> : <UserCircle size={18} />);

  return (
    <Page>
      <PageHeader
        title="All spaces"
        description={data ? `Your personal space and businesses, as of ${formatDate(data.as_of)}.` : undefined}
        actions={
          <HeaderActions
            items={[
              { key: "reports", label: "Summary reports", icon: <ChartLineUp />, href: "/reports" },
              { key: "records", label: "All records", icon: <Receipt />, href: "/transactions" },
              { key: "history", label: "Owner transfers", icon: <FileText />, href: "/owner-transfers" },
            ]}
            primary={<Link href="/owner-transfers?new=1"><AppButton startContent={<ArrowsLeftRight weight="bold" />} label="Move money" /></Link>}
          />
        }
      />

      {summary.isError ? <Alert status="error" description="Couldn't load your spaces. Refresh to try again." /> : null}

      <KpiRow>
        <KpiCard tone="accent" icon={Vault} label="Total cash" value={money(main?.combined_cash_balance_minor)} loading={summary.isPending} hint="Across all your spaces" />
        <KpiCard icon={ArrowDownLeft} label="Money in" value={money(main?.combined_inflow_minor)} loading={summary.isPending} hint="From outside your spaces" />
        <KpiCard icon={ArrowUpRight} label="Money out" value={money(main?.combined_outflow_minor)} loading={summary.isPending} hint="To outside your spaces" />
        <KpiCard icon={ChartLineUp} label="Net movement" value={money(main?.combined_net_cash_movement_minor)} loading={summary.isPending}
          hint={main && BigInt(main.eliminated_transfer_minor) > BigInt(0) ? `${money(main.eliminated_transfer_minor)} moved between spaces` : "Money in minus money out"} />
      </KpiRow>

      <div className="grid gap-4 lg:grid-cols-5">
        <DonutCard
          className="lg:col-span-2"
          title="Cash by space"
          icon={Vault}
          loading={summary.isPending}
          slices={sameCurrency.map((space) => ({ key: String(space.workspace_id), label: space.workspace_name, minor: space.cash_balance_minor, display: money(space.cash_balance_minor, space.currency, space.currency_exponent) }))}
          centerLabel="Total"
          centerValue={money(main?.combined_cash_balance_minor)}
          formatMinor={(minor) => money(minor)}
          empty="No cash recorded yet."
        />
        <BarCompareCard
          className="lg:col-span-3"
          title="Money in and out"
          icon={ChartBar}
          action={<PeriodSelect value={period} onChange={setPeriod} />}
          loading={summary.isPending}
          series={[
            { key: "in", label: "Money in", color: "var(--primary)", total: money(main?.combined_inflow_minor) },
            { key: "out", label: "Money out", color: "var(--secondary)", total: money(main?.combined_outflow_minor) },
          ]}
          data={sameCurrency.map((space) => ({
            label: space.workspace_name,
            values: { in: toNumber(space.cash_inflow_minor, space.currency_exponent), out: toNumber(space.cash_outflow_minor, space.currency_exponent) },
            display: { in: money(space.cash_inflow_minor, space.currency, space.currency_exponent), out: money(space.cash_outflow_minor, space.currency, space.currency_exponent) },
          }))}
          empty="No money in or out this period."
        />
      </div>

      <DataView<SpaceRow>
        title="Spaces"
        selectable={false}
        rows={spaces}
        rowKey={(space) => space.workspace_id}
        isLoading={summary.isPending}
        isError={summary.isError}
        searchPlaceholder="Search spaces"
        getSearchText={(space) => `${space.workspace_name} ${space.kind}`}
        onRowClick={open}
        empty={<EmptyState icon={Buildings} title="No spaces yet" description="Create a business to see it here." />}
        columns={[
          {
            key: "space",
            label: "Space",
            render: (space) => (
              <span className="flex items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-secondary">{spaceIcon(space)}</span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{space.workspace_name}</span>
                  <span className="text-[12px] text-muted">{space.kind === "business" ? "Business" : "Personal"}</span>
                </span>
              </span>
            ),
          },
          { key: "cash", label: "Cash", align: "right", render: (space) => <span className="font-semibold tabular">{money(space.cash_balance_minor, space.currency, space.currency_exponent)}</span> },
          { key: "in", label: "Money in", align: "right", render: (space) => <span className="tabular">{money(space.cash_inflow_minor, space.currency, space.currency_exponent)}</span> },
          { key: "out", label: "Money out", align: "right", render: (space) => <span className="tabular">{money(space.cash_outflow_minor, space.currency, space.currency_exponent)}</span> },
          { key: "income", label: "Income", align: "right", render: (space) => <span className="tabular">{money(space.income_minor, space.currency, space.currency_exponent)}</span> },
          { key: "expense", label: "Expenses", align: "right", render: (space) => <span className="tabular">{money(space.expense_minor, space.currency, space.currency_exponent)}</span> },
          {
            key: "actions",
            label: "",
            align: "right",
            render: (space) => <AppRowActions ariaLabel={`Actions for ${space.workspace_name}`} items={[{ key: "open", label: "Open space", icon: <Eye />, onClick: () => open(space) }]} />,
          },
        ]}
        renderCard={(space) => (
          <RecordCard
            icon={spaceIcon(space)}
            reference={space.kind === "business" ? "Business" : "Personal"}
            title={space.workspace_name}
            amount={money(space.cash_balance_minor, space.currency, space.currency_exponent)}
            status={<StatusPill tone="neutral">{space.currency}</StatusPill>}
            meta={[
              { label: "In", value: money(space.cash_inflow_minor, space.currency, space.currency_exponent) },
              { label: "Out", value: money(space.cash_outflow_minor, space.currency, space.currency_exponent) },
            ]}
            onView={() => open(space)}
          />
        )}
      />
    </Page>
  );
}
