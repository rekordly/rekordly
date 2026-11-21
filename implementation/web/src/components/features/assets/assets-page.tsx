"use client";

import { Armchair, Coins, HandCoins, Plus } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { DataView, type DataColumn } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, Segmented, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { assetsApi, assetsKeys, assetTypeLabel, type AssetFilter, type AssetRow } from "@/lib/assets";
import { formatMinorAmount } from "@/lib/money";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { AddAssetDrawer } from "./asset-form";

export function AssetStatus({ status }: { status: AssetRow["status"] }) {
  const labels = { active: "Active", disposed: "Disposed", draft: "Draft", archived: "Archived" };
  return <StatusPill tone={status === "active" ? "success" : "neutral"}>{labels[status]}</StatusPill>;
}

const statusOptions: { key: AssetFilter; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "disposed", label: "Disposed" },
  { key: "draft", label: "Drafts" },
];

function AssetsContent({ initialAdd, ...workspace }: WorkspaceInfo & { initialAdd: boolean }) {
  const { workspaceId, isBusiness } = workspace;
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [add, setAdd] = useState(initialAdd);
  const [status, setStatus] = useState<AssetFilter>("active");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const assets = useQuery({
    queryKey: assetsKeys.list(workspaceId, status, before, deferredSearch),
    queryFn: () => assetsApi.list(workspaceId, status, before, deferredSearch),
    placeholderData: keepPreviousData,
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
  const addButton = canWrite ? <AppButton label="Add asset" startContent={<Plus />} onPress={() => setAdd(true)} /> : null;

  return (
    <Page>
      <PageHeader title="Assets" description="Track what you own, its value, and the rent it earns." actions={addButton} />
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard icon={Armchair} label="Total cost" value={totalMoney(totals?.cost_minor ?? "0")} loading={assets.isPending} />
        <KpiCard icon={Coins} label="Book value" value={totalMoney(totals?.book_value_minor ?? "0")} loading={assets.isPending} />
        <KpiCard icon={HandCoins} label="Rent earned this year" value={totalMoney(totals?.rent_this_year_minor ?? "0")} loading={assets.isPending} />
      </div>
      <DataView
        title="Assets"
        rows={assets.data?.assets ?? []}
        rowKey={(row) => row.id}
        columns={columns}
        selectable={false}
        isLoading={assets.isPending}
        isError={assets.isError}
        searchPlaceholder="Search assets"
        filters={
          <Segmented
            aria-label="Asset status"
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
      {add && canWrite && <AddAssetDrawer {...workspace} onClose={() => {
        setAdd(false);
        if (initialAdd) router.replace("/assets");
      }} />}
    </Page>
  );
}

export function AssetsPage({ initialAdd = false }: { initialAdd?: boolean }) {
  return <WorkspaceGate>{(workspace) => <AssetsContent key={`${workspace.workspaceId}:${initialAdd}`} {...workspace} initialAdd={initialAdd} />}</WorkspaceGate>;
}
