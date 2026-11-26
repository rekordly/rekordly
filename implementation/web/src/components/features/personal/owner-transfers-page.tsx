"use client";

// Owner transfers: money moved between your personal space and businesses you
// own. Page standard: header (one primary), four KPIs, DataView. New transfers
// open the /owner-transfers/new form.

import { ArrowDownLeft, ArrowsLeftRight, ArrowUpRight, ChartLineUp } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { HeaderActions } from "@/components/ui/actions-menu";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { OWNER_PURPOSES, ownerPurposeInto, ownerPurposeLabel } from "@/lib/owner-transfers";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { useActiveWorkspace } from "@/stores/workspace-store";

const moveMoney = <Link href="/owner-transfers/new"><AppButton startContent={<ArrowsLeftRight weight="bold" />} label="Move money" /></Link>;

export function OwnerTransfersPage() {
  const { workspaces, canViewAll, workspaceId } = useActiveWorkspace();
  const owned = workspaces.filter((workspace) => workspace.is_owner);
  const anchorId = workspaceId ?? owned[0]?.id ?? 0;
  const [purposeFilter, setPurposeFilter] = useState("all");
  const transfers = useQuery({
    queryKey: personalKeys.ownerTransfers(),
    queryFn: () => personalApi.listOwnerTransfers(anchorId),
    enabled: anchorId > 0 && canViewAll,
  });

  if (!canViewAll) {
    return (
      <Page>
        <PageHeader title="Owner transfers" />
        <Alert status="info" description="You need a personal space and a business you own to move money between them." />
      </Page>
    );
  }

  const records = transfers.data ?? [];
  const currency = records[0]?.currency ?? owned[0]?.base_currency ?? "NGN";
  const exponent = records[0]?.currency_exponent ?? 2;
  const totalFor = (into: boolean) => records
    .filter((row) => row.currency === currency && ownerPurposeInto(row.purpose) === into)
    .reduce((total, row) => total + BigInt(row.amount_minor), BigInt(0));
  const show = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const spaceName = (id: number) => {
    const space = workspaces.find((workspace) => workspace.id === id);
    return space ? (space.kind === "personal" ? "Personal" : space.name) : `Space #${id}`;
  };

  return (
    <Page>
      <PageHeader title="Owner transfers" description="Money moved between you and your business." actions={<HeaderActions primary={moveMoney} />} />

      <KpiRow>
        <KpiCard tone="accent" icon={ArrowUpRight} label="Put into business" value={transfers.data ? show(totalFor(true)) : "—"} loading={transfers.isPending} />
        <KpiCard icon={ArrowDownLeft} label="Taken out" value={transfers.data ? show(totalFor(false)) : "—"} loading={transfers.isPending} />
        <KpiCard icon={ChartLineUp} label="Net put in" value={transfers.data ? show(totalFor(true) - totalFor(false)) : "—"} loading={transfers.isPending} hint="Put in minus taken out" />
        <KpiCard icon={ArrowsLeftRight} label="Transfers" value={transfers.data ? String(records.length) : "—"} loading={transfers.isPending}
          hint={records[0] ? `Last on ${formatDate(records[0].effective_date)}` : undefined} />
      </KpiRow>

      <DataView
        selectable={false}
        title="Owner transfers"
        rows={records.filter((row) => purposeFilter === "all" || row.purpose === purposeFilter)}
        filters={<FilterDropdown label="Purpose" value={purposeFilter} onChange={setPurposeFilter}
          options={[{ key: "all", label: "All" }, ...OWNER_PURPOSES.map(({ key, label }) => ({ key, label }))]} />}
        rowKey={(row) => row.id}
        isLoading={transfers.isPending}
        isError={transfers.isError}
        searchPlaceholder="Search purpose or space"
        getSearchText={(row) => `${ownerPurposeLabel(row.purpose)} ${spaceName(row.from_workspace_id)} ${spaceName(row.to_workspace_id)} ${row.reference ?? ""}`}
        columns={[
          { key: "purpose", label: "What for", render: (row) => <span className="font-semibold">{ownerPurposeLabel(row.purpose)}</span> },
          { key: "route", label: "From → To", render: (row) => <span className="text-muted">{spaceName(row.from_workspace_id)} → {spaceName(row.to_workspace_id)}</span> },
          { key: "date", label: "Date", render: (row) => <span className="text-muted">{formatDate(row.effective_date)}</span> },
          { key: "status", label: "Status", render: (row) => <StatusPill tone="success">{row.status === "posted" ? "Done" : row.status}</StatusPill> },
          { key: "amount", label: "Amount", align: "right", render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.amount_minor, row.currency, row.currency_exponent)}</span> },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<ArrowsLeftRight size={18} aria-hidden="true" />}
            reference={`${formatDate(row.effective_date)} · ${spaceName(row.from_workspace_id)} → ${spaceName(row.to_workspace_id)}`}
            title={ownerPurposeLabel(row.purpose)}
            amount={formatMinorAmount(row.amount_minor, row.currency, row.currency_exponent)}
            status={<StatusPill tone="success">{row.status === "posted" ? "Done" : row.status}</StatusPill>}
          />
        )}
        empty={
          <EmptyState
            icon={ArrowsLeftRight}
            title={records.length ? "Nothing for this purpose" : "No owner transfers yet"}
            description={records.length ? "Choose another purpose." : "Record money moved between you and your business."}
            action={records.length ? undefined : moveMoney}
          />
        }
      />
    </Page>
  );
}
