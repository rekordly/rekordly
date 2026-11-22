"use client";

// Income → Rental income: rent earned from things you own (equipment, a shop, a house).
// Rent is posted against the asset, so this page lists active assets and opens the
// same "Record rent" sheet the asset page uses.

import { ArrowLeft, Armchair, HandCoins, Plus } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView, type DataColumn } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { assetsApi, assetsKeys, assetTypeLabel, type AssetRow } from "@/lib/assets";
import { formatMinorAmount } from "@/lib/money";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { AssetActionSheet } from "./asset-detail-page";

function RentalIncomeContent({ workspaceId }: WorkspaceInfo) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [renting, setRenting] = useState<AssetRow | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const assets = useQuery({
    queryKey: assetsKeys.list(workspaceId, "active", before, deferredSearch),
    queryFn: () => assetsApi.list(workspaceId, "active", before, deferredSearch),
    placeholderData: keepPreviousData,
  });

  const rows = assets.data?.assets ?? [];
  const totals = assets.data?.totals;
  const totalMoney = (minor?: string) => (totals ? formatMinorAmount(minor ?? "0", totals.currency, totals.currency_exponent) : "—");
  const rowMoney = (row: AssetRow, minor: string) => formatMinorAmount(minor, row.currency, row.currency_exponent);
  const earning = rows.filter((row) => /[1-9]/.test(row.rent_earned_minor)).length;
  const nextBefore = assets.data?.next_before_id;
  const rentButton = (row: AssetRow) =>
    canWrite ? <AppButton size="sm" variant="secondary" label="Record rent" onPress={() => setRenting(row)} /> : null;

  const columns: DataColumn<AssetRow>[] = [
    { key: "name", label: "Asset", render: (row) => <Link className="font-medium hover:underline" href={`/assets/${row.id}`}>{row.name}</Link> },
    { key: "type", label: "Type", render: (row) => assetTypeLabel(row.asset_type) },
    { key: "rent", label: "Rent earned", align: "right", render: (row) => rowMoney(row, row.rent_earned_minor) },
    { key: "action", label: "", align: "right", render: (row) => rentButton(row) },
  ];

  return (
    <Page>
      <PageHeader
        title="Rental income"
        description="Rent from equipment, a shop or property you own."
        back={<Link href="/income" className="inline-flex items-center gap-2 text-muted hover:text-foreground"><ArrowLeft /> Income</Link>}
        actions={canWrite ? <AppButton variant="ghost" label="Add asset" startContent={<Plus />} onPress={() => router.push("/assets/new")} /> : undefined}
      />
      <KpiRow>
        <KpiCard tone="accent" icon={HandCoins} label="Rent earned this year" value={totalMoney(totals?.rent_this_year_minor)} loading={assets.isPending} />
        <KpiCard icon={Armchair} label="Assets earning rent" value={String(earning)} hint={`Of ${rows.length} active asset${rows.length === 1 ? "" : "s"} shown`} loading={assets.isPending} />
      </KpiRow>
      <DataView
        title="Assets you can rent out"
        rows={rows}
        rowKey={(row) => row.id}
        columns={columns}
        selectable={false}
        isLoading={assets.isPending}
        isError={assets.isError}
        searchPlaceholder="Search assets"
        renderCard={(row) => (
          <RecordCard
            icon={<Armchair />}
            title={<Link href={`/assets/${row.id}`}>{row.name}</Link>}
            amount={rowMoney(row, row.rent_earned_minor)}
            meta={[{ label: "Type", value: assetTypeLabel(row.asset_type) }]}
            onView={() => router.push(`/assets/${row.id}`)}
            actions={rentButton(row)}
          />
        )}
        server={{
          search,
          onSearchChange: (value) => { setSearch(value); setCursors([0]); },
          page: cursors.length,
          hasPrevious: cursors.length > 1,
          hasNext: !assets.isPlaceholderData && Boolean(nextBefore),
          onPrevious: () => setCursors((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous)),
          onNext: () => { if (nextBefore && !assets.isPlaceholderData) setCursors((previous) => [...previous, nextBefore]); },
          isChanging: assets.isPlaceholderData || deferredSearch !== search.trim(),
        }}
        empty={
          <EmptyState
            icon={Armchair}
            title={search ? "No matching assets" : "No assets yet"}
            description={search ? undefined : "Add the equipment or property you rent out, then record rent here."}
          />
        }
      />
      {renting && <AssetActionSheet key={renting.id} workspaceId={workspaceId} asset={renting} action="rent" onClose={() => setRenting(null)} />}
    </Page>
  );
}

export function RentalIncomePage() {
  return (
    <WorkspaceGate>
      {(workspace) => (
        <PermissionGuard permission="money.view">
          <RentalIncomeContent key={workspace.workspaceId} {...workspace} />
        </PermissionGuard>
      )}
    </WorkspaceGate>
  );
}
