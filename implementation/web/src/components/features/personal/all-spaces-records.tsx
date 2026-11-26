"use client";

// All spaces → Records: the latest records from every space you own, in one
// list. Read-only (page standard: header, four KPIs, DataView). Opening a
// record switches to its space first, because records belong to one space.

import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, Buildings, Eye, Receipt, Sparkle, Stack, UserCircle } from "@phosphor-icons/react";
import { useQueries } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyApi } from "@/lib/money";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MoneyTransaction } from "@/types/finance";

import { StatusBadge } from "../finance/shared";

type Row = MoneyTransaction & { space_id: number; space_name: string; space_kind: string };

const STYLE = {
  money_in: { icon: ArrowDownLeft, box: "bg-primary-soft text-primary", sign: "+" },
  money_out: { icon: ArrowUpRight, box: "bg-danger-soft text-danger", sign: "−" },
  transfer: { icon: ArrowsLeftRight, box: "bg-secondary-soft text-secondary-soft-foreground", sign: "" },
} as const;

export function AllSpacesRecords() {
  const router = useRouter();
  const { inScope, selectWorkspace } = useActiveWorkspace();
  const [space, setSpace] = useState("all");
  const [direction, setDirection] = useState("all");

  const results = useQueries({
    queries: inScope.map((workspace) => ({
      queryKey: ["all-spaces-records", workspace.id],
      queryFn: () => moneyApi.listTransactions({ workspaceId: workspace.id }),
    })),
  });
  const isLoading = results.some((result) => result.isPending);
  const isError = results.length > 0 && results.every((result) => result.isError);
  const all: Row[] = results
    .flatMap((result, index) => (result.data ?? []).map((row) => ({
      ...row,
      space_id: inScope[index].id,
      space_name: inScope[index].kind === "personal" ? "Personal" : inScope[index].name,
      space_kind: inScope[index].kind,
    })))
    .sort((left, right) => (left.effective_date < right.effective_date ? 1 : left.effective_date > right.effective_date ? -1 : right.id - left.id));
  const rows = all.filter((row) => (space === "all" || String(row.space_id) === space) && (direction === "all" || row.direction === direction));

  const currency = inScope[0]?.base_currency ?? "NGN";
  const total = (dir: "money_in" | "money_out") => formatMinorAmount(
    all.filter((row) => row.direction === dir && row.status === "posted" && row.currency === currency).reduce((sum, row) => sum + BigInt(row.amount_minor), BigInt(0)).toString(),
    currency,
    2,
  );
  const money = (row: Row) => `${STYLE[row.direction].sign}${formatMinorAmount(row.amount_minor, row.currency, row.currency_exponent ?? 2)}`;
  const open = (row: Row) => {
    selectWorkspace(row.space_id);
    router.push(row.direction === "money_in" ? `/income/${row.id}` : row.direction === "money_out" ? `/expenses/${row.id}` : "/transactions");
  };
  const spaceIcon = (row: Row) => (row.space_kind === "business" ? <Buildings size={14} aria-hidden="true" /> : <UserCircle size={14} aria-hidden="true" />);

  return (
    <Page>
      <PageHeader
        title="Records"
        description="The latest records from all your spaces."
        actions={<HeaderActions
          items={[{ key: "transfer", label: "Move money between spaces", icon: <ArrowsLeftRight />, href: "/owner-transfers/new" }]}
          primary={<Link href="/capture"><AppButton startContent={<Sparkle weight="fill" />} label="Record with AI" /></Link>}
        />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={ArrowDownLeft} label="Money in" value={total("money_in")} loading={isLoading} hint="Latest records" />
        <KpiCard icon={ArrowUpRight} label="Money out" value={total("money_out")} loading={isLoading} hint="Latest records" />
        <KpiCard icon={Receipt} label="Records" value={String(all.length)} loading={isLoading} />
        <KpiCard icon={Stack} label="Spaces" value={String(inScope.length)} loading={isLoading} />
      </KpiRow>

      <DataView<Row>
        title="Records"
        selectable={false}
        rows={rows}
        rowKey={(row) => `${row.space_id}-${row.id}`}
        isLoading={isLoading}
        isError={isError}
        searchPlaceholder="Search description or name"
        getSearchText={(row) => `${row.purpose} ${row.counterparty_name ?? ""} ${row.space_name}`}
        filters={<>
          <FilterDropdown label="Space" value={space} onChange={setSpace}
            options={[{ key: "all", label: "All" }, ...inScope.map((workspace) => ({ key: String(workspace.id), label: workspace.kind === "personal" ? "Personal" : workspace.name }))]} />
          <FilterDropdown label="Type" value={direction} onChange={setDirection}
            options={[{ key: "all", label: "All" }, { key: "money_in", label: "Income" }, { key: "money_out", label: "Expense" }, { key: "transfer", label: "Transfer" }]} />
        </>}
        empty={<EmptyState icon={Receipt} title="No records yet" description="Records from your spaces show here." />}
        columns={[
          {
            key: "purpose",
            label: "Description",
            render: (row) => {
              const Icon = STYLE[row.direction].icon;
              return (
                <span className="flex items-center gap-3">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${STYLE[row.direction].box}`}><Icon size={16} aria-hidden="true" /></span>
                  <span className="font-medium">{row.purpose || "Record"}</span>
                </span>
              );
            },
          },
          { key: "space", label: "Space", render: (row) => <span className="inline-flex items-center gap-1.5 text-muted">{spaceIcon(row)}{row.space_name}</span> },
          { key: "party", label: "Customer or supplier", render: (row) => row.counterparty_name || "—" },
          { key: "date", label: "Date", render: (row) => formatDate(row.effective_date) },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "amount", label: "Amount", align: "right", render: (row) => <span className="tabular font-semibold">{money(row)}</span> },
          {
            key: "actions",
            label: "",
            align: "right",
            render: (row) => <AppRowActions ariaLabel="Record actions" items={[{ key: "view", label: "View record", icon: <Eye />, onClick: () => open(row), disabled: row.direction === "transfer" }]} />,
          },
        ]}
        renderCard={(row) => {
          const Icon = STYLE[row.direction].icon;
          return (
            <RecordCard
              icon={<Icon size={18} aria-hidden="true" />}
              iconClassName={STYLE[row.direction].box}
              reference={row.space_name}
              title={row.purpose || "Record"}
              amount={money(row)}
              status={<StatusBadge status={row.status} />}
              meta={[{ label: "With", value: row.counterparty_name || "—" }, { label: "Date", value: formatDate(row.effective_date) }]}
              onView={row.direction === "transfer" ? undefined : () => open(row)}
            />
          );
        }}
      />
    </Page>
  );
}
