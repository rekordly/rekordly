"use client";

// Customer wallets: every customer's prepaid balance at a glance. Deposits are
// recorded from the customer's own page, so the money is always tied to a person.

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { ArrowDownLeft, ArrowUpRight, UsersThree, Wallet } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import type { CustomerWalletRow } from "@/types/finance";

import { WorkspaceGate, type WorkspaceInfo } from "./shared";

function WalletsContent({ workspaceId, currency }: WorkspaceInfo) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [offsets, setOffsets] = useState([0]);
  const offset = offsets.at(-1) ?? 0;
  const wallets = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "customer-wallets", deferredSearch, offset],
    queryFn: () => financeApi.listCustomerWallets(workspaceId, { search: deferredSearch, offset }),
    placeholderData: keepPreviousInScope([...moneyKeys.workspace(workspaceId), "customer-wallets"]),
  });

  const totals = wallets.data?.totals.find((total) => total.currency === currency) ?? wallets.data?.totals[0];
  const totalMoney = (minor?: string | number) =>
    totals ? formatMinorAmount(String(minor ?? "0"), totals.currency, totals.currency_exponent) : formatMinorAmount("0", currency, 2);
  const rowMoney = (row: CustomerWalletRow) => formatMinorAmount(row.balance_minor, row.currency, row.currency_exponent);
  const next = wallets.data?.next_offset ?? null;
  const open = (row: CustomerWalletRow) => router.push(`/customers/${row.customer_id}`);

  return (
    <Page>
      <PageHeader title="Customer wallets" description="Money customers paid ahead. It's held for them, not your income." />

      <KpiRow>
        <KpiCard tone="accent" icon={Wallet} label="Held for customers" value={totalMoney(totals?.held_minor)} loading={wallets.isPending} hint="Total prepaid balance" />
        <KpiCard icon={UsersThree} label="Customers with a balance" value={String(totals?.customers_with_balance ?? 0)} loading={wallets.isPending} />
        <KpiCard icon={ArrowDownLeft} label="Deposits this month" value={totalMoney(totals?.deposits_this_month_minor)} loading={wallets.isPending} />
        <KpiCard icon={ArrowUpRight} label="Used on invoices this month" value={totalMoney(totals?.used_this_month_minor)} loading={wallets.isPending} />
      </KpiRow>

      <DataView<CustomerWalletRow>
        selectable={false}
        title="Wallets"
        rows={wallets.data?.wallets ?? []}
        rowKey={(row) => `${row.customer_id}-${row.currency}`}
        isLoading={wallets.isPending}
        isError={wallets.isError}
        searchPlaceholder="Search customers"
        columns={[
          { key: "customer", label: "Customer", render: (row) => <Link className="font-medium hover:underline" href={`/customers/${row.customer_id}`}>{row.customer_name}</Link> },
          { key: "phone", label: "Phone", render: (row) => row.customer_phone || "—" },
          { key: "updated", label: "Last activity", render: (row) => (row.updated_at ? formatDate(row.updated_at) : "—") },
          { key: "balance", label: "Balance", align: "right", render: (row) => <span className="tabular font-semibold">{rowMoney(row)}</span> },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<Wallet size={18} aria-hidden="true" />}
            iconClassName="bg-primary-soft text-primary"
            title={row.customer_name}
            reference={row.customer_phone || undefined}
            amount={rowMoney(row)}
            meta={[{ label: "Last activity", value: row.updated_at ? formatDate(row.updated_at) : "—" }]}
            onView={() => open(row)}
          />
        )}
        server={{
          search,
          onSearchChange: (value) => { setSearch(value); setOffsets([0]); },
          page: offsets.length,
          hasPrevious: offsets.length > 1,
          hasNext: !wallets.isPlaceholderData && next !== null,
          onPrevious: () => setOffsets((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous)),
          onNext: () => { if (next !== null && !wallets.isPlaceholderData) setOffsets((previous) => [...previous, next]); },
          isChanging: wallets.isPlaceholderData || deferredSearch !== search.trim(),
        }}
        empty={
          <EmptyState
            icon={Wallet}
            title={search ? "No matching customers" : "No wallets yet"}
            description={search ? undefined : "Open a customer and record a deposit when they pay ahead."}
          />
        }
      />
    </Page>
  );
}

export function WalletsPage() {
  return <WorkspaceGate businessOnly>{(workspace) => <WalletsContent key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
