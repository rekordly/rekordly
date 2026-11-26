"use client";

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { HeaderActions } from "@/components/ui/actions-menu";

import { Armchair, ChartLineDown, Coins, HandCoins, Plus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { DataView, type DataColumn } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { assetsApi, assetsKeys, assetTypeLabel, type AssetFilter, type AssetRow } from "@/lib/assets";
import { formatMinorAmount } from "@/lib/money";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { KpiRow } from "../finance/dashboard-parts";

export function AssetStatus({ status }: { status: AssetRow["status"] }) {
  const labels = { active: "Active", disposed: "Disposed", draft: "Draft", archived: "Archived" };
  return <StatusPill tone={status === "active" ? "success" : "neutral"}>{labels[status]}</StatusPill>;
}

const statusOptions: { key: AssetFilter; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "disposed", label: "Disposed" },
  { key: "draft", label: "Drafts" },
];

function AssetsContent({ workspaceId, isBusiness }: WorkspaceInfo) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [status, setStatus] = useState<AssetFilter>("active");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const assets = useQuery({
    queryKey: assetsKeys.list(workspaceId, status, before, deferredSearch),
    queryFn: () => assetsApi.list(workspaceId, status, before, deferredSearch),
    placeholderData: keepPreviousInScope(assetsKeys.all(workspaceId)),
  });

  const totals = assets.data?.totals;
  const totalMoney = (minor: string) => totals ? formatMinorAmount(minor, totals.currency, totals.currency_exponent) : "—";
  const rowMoney = (row: AssetRow, minor: string) => formatMinorAmount(minor, row.currency, row.currency_exponent);
  const nextBefore = assets.data?.next_before_id;
  const columns: DataColumn<AssetRow>[] = [
    { key: "name", label: "Name", render: (row) => <Link className="font-medium hover:underline" href={`/assets/${row.id}`}>{row.name}</Link> },
    { key: "type", label: "Type", render: (row) => assetTypeLabel(row.asset_type) },
    { key: "book_value", label: "Book value", align: "right", render: (row) => rowMoney(row, row.book_value_minor) },
    ...(isBusiness ? [
      { key: "outlet", label: "Outlet", render: (row: AssetRow) => row.outlet_name || "—" },
      { key: "rent", label: "Rent earned", align: "right" as const, render: (row: AssetRow) => rowMoney(row, row.rent_earned_minor) },
    ] : []),
    { key: "status", label: "Status", render: (row) => <AssetStatus status={row.status} /> },
  ];
  const addButton = canWrite ? <AppButton label="Add asset" startContent={<Plus />} onPress={() => router.push("/assets/new")} /> : null;

  return (
    <Page>
      <PageHeader title="Assets" description="Track what you own, its value, and the rent it earns." actions={<HeaderActions primary={addButton} />} />
      <KpiRow>
        <KpiCard tone="accent" icon={Armchair} label="Total cost" value={totalMoney(totals?.cost_minor ?? "0")} loading={assets.isPending} />
        <KpiCard icon={Coins} label="Book value" value={totalMoney(totals?.book_value_minor ?? "0")} loading={assets.isPending} />
        <KpiCard icon={HandCoins} label="Rent earned this year" value={totalMoney(totals?.rent_this_year_minor ?? "0")} loading={assets.isPending} />
        <KpiCard icon={ChartLineDown} label="Value used up" value={totals ? totalMoney((BigInt(totals.cost_minor) - BigInt(totals.book_value_minor)).toString()) : "—"} loading={assets.isPending} hint="Cost minus book value" />
      </KpiRow>
      <DataView
        title="Assets"
        rows={assets.data?.assets ?? []}
        rowKey={(row) => row.id}
        columns={columns}
        isLoading={assets.isPending}
        isError={assets.isError}
        searchPlaceholder="Search assets"
        filters={
          <FilterDropdown
            label="Status"
            options={isBusiness ? statusOptions.filter((option) => option.key !== "draft") : statusOptions}
            value={status}
            onChange={(value) => { setStatus(value); setCursors([0]); }}
          />
        }
        renderCard={(row) => (
          <RecordCard
            icon={<Armchair />}
            title={<Link href={`/assets/${row.id}`}>{row.name}</Link>}
            amount={rowMoney(row, row.book_value_minor)}
            status={<AssetStatus status={row.status} />}
            meta={[
              { label: "Type", value: assetTypeLabel(row.asset_type) },
              ...(isBusiness ? [{ label: "Rent earned", value: rowMoney(row, row.rent_earned_minor) }] : []),
            ]}
            onView={() => router.push(`/assets/${row.id}`)}
          />
        )}
        server={{
          search,
          onSearchChange: (value) => { setSearch(value); setCursors([0]); },
          page: cursors.length,
          hasPrevious: cursors.length > 1,
          hasNext: !assets.isPlaceholderData && Boolean(nextBefore),
          onPrevious: () => setCursors((previous) => previous.length > 1 ? previous.slice(0, -1) : previous),
          onNext: () => { if (nextBefore && !assets.isPlaceholderData) setCursors((previous) => [...previous, nextBefore]); },
          isChanging: assets.isPlaceholderData || deferredSearch !== search.trim(),
        }}
        empty={<EmptyState icon={Armchair} title={search ? "No matching assets" : status === "active" ? "No assets yet" : `No ${status} assets`} description={!search && status === "active" ? "Add the first thing you own, like a generator or laptop." : undefined} />}
      />
    </Page>
  );
}

export function AssetsPage() {
  return <WorkspaceGate>{(workspace) => <AssetsContent key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
