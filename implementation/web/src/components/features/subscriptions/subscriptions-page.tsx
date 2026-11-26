"use client";

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { HeaderActions } from "@/components/ui/actions-menu";

import { CalendarDots, CheckCircle, Clock, Plus, Receipt, WarningCircle, Eye, HandCoins } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { subscriptionsApi, subscriptionsKeys, type RecurringBill } from "@/lib/subscriptions";
import { KpiRow } from "../finance/dashboard-parts";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { BillDetailSheet } from "./bill-detail-sheet";
import { BillPaySheet } from "./bill-pay-sheet";

type Panel = { kind: "pay" | "detail"; bill: RecurringBill };
function SubscriptionsContent({ payMode, ...workspace }: WorkspaceInfo & { payMode: boolean }) {
  const { workspaceId } = workspace;
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [cursors, setCursors] = useState([0]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const before = cursors.at(-1) ?? 0;
  const bills = useQuery({
    queryKey: subscriptionsKeys.list(workspaceId, before),
    queryFn: () => subscriptionsApi.list(workspaceId, before),
    placeholderData: keepPreviousInScope(subscriptionsKeys.all(workspaceId)),
  });
  const data = bills.data;
  const next = data?.next_before_id;
  const currency = data?.currency ?? workspace.currency;
  const exponent = data?.currency_exponent ?? 2;
  const nextThree = data?.months.reduce((total, month) => total + BigInt(month.amount_minor), BigInt(0)).toString() ?? "0";
  const term = search.trim().toLowerCase();
  const groups = [
    { label: "Overdue", rows: data?.overdue },
    { label: "Due soon", rows: data?.due_soon },
    ...(!payMode ? [
      { label: "Upcoming", rows: data?.upcoming },
      { label: "Paused and ended", rows: data?.inactive },
    ] : []),
  ];
  const rows = groups.flatMap(({ label, rows }) => (rows ?? []).map((bill) => ({ bill, label })))
    .filter(({ bill, label }) => (statusFilter === "all" || label === statusFilter) && `${bill.name} ${bill.payee_name ?? ""}`.toLowerCase().includes(term));
  const amount = (bill: RecurringBill) => bill.amount_minor === "0" ? "Varies" : formatMinorAmount(bill.amount_minor, bill.currency, bill.currency_exponent);
  const onDetail = (bill: RecurringBill) => setPanel({ kind: "detail", bill });
  const onPay = canWrite ? (bill: RecurringBill) => setPanel({ kind: "pay", bill }) : undefined;
  const close = () => setPanel(null);

  const rowActions = (bill: RecurringBill) => <AppRowActions ariaLabel={`Actions for ${bill.name}`} items={[
    { key: "view", label: "View bill", icon: <Eye />, onClick: () => onDetail(bill) },
    ...(onPay && bill.status === "active" ? [{ key: "pay", label: "Record payment", icon: <HandCoins />, onClick: () => onPay(bill) }] : []),
  ]} />;
  return (
    <Page>
      <PageHeader
        title={payMode ? "Choose a bill to pay" : "Bills & subscriptions"}
        description={payMode ? undefined : "See what’s due and record recurring payments."}
        back={payMode ? <Link className="text-sm text-primary hover:underline" href="/subscriptions">All bills & subscriptions</Link> : <Link className="text-sm text-primary hover:underline" href="/expenses">Expenses</Link>}
        actions={!payMode && canWrite && <HeaderActions primary={<AppButton label="Add bill" startContent={<Plus />} onPress={() => router.push("/subscriptions/new")} />} />}
      />
      {!payMode && (
        <KpiRow>
          <KpiCard tone="accent" icon={Clock} label="Due this month" value={formatMinorAmount(data?.due_this_month_minor ?? "0", currency, exponent)} loading={bills.isPending} />
          <KpiCard icon={CheckCircle} label="Paid this month" value={formatMinorAmount(data?.paid_this_month_minor ?? "0", currency, exponent)} loading={bills.isPending} />
          <KpiCard icon={CalendarDots} label="Next 3 months" value={formatMinorAmount(nextThree, currency, exponent)} loading={bills.isPending} />
          <KpiCard icon={WarningCircle} label="Overdue" value={String(data?.overdue.length ?? 0)} loading={bills.isPending}
            hint={data?.overdue.length ? "Pay these first" : "Nothing overdue"} />
        </KpiRow>
      )}
      <DataView
        selectable={false}
        title="Bills and subscriptions"
        filters={<FilterDropdown label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ key: "all", label: "All" }, ...groups.map(({ label }) => ({ key: label, label }))]} />}
        searchPlaceholder="Search bills on this page"
        rows={rows}
        rowKey={({ bill }) => bill.id}
        isLoading={bills.isPending}
        isError={bills.isError}
        server={{
          search, onSearchChange: setSearch, page: cursors.length,
          hasPrevious: cursors.length > 1, hasNext: Boolean(next), fixedPageSize: true,
          onPrevious: () => setCursors((pages) => pages.length > 1 ? pages.slice(0, -1) : pages),
          onNext: () => { if (next && !bills.isPlaceholderData) setCursors((pages) => [...pages, next]); },
          isChanging: bills.isPlaceholderData,
        }}
        onRowClick={({ bill }) => onDetail(bill)}
        empty={<EmptyState icon={Receipt} title={term || statusFilter !== "all" ? "No matching bills on this page" : payMode ? "No bills due on this page" : "No bills yet"}
          description={!payMode && !term && statusFilter === "all" ? "Add a recurring cost like rent or internet." : undefined} />}
        columns={[
          { key: "name", label: "Bill", render: ({ bill }) => <button type="button" className="cursor-pointer text-left font-semibold hover:underline" onClick={() => onDetail(bill)}>{bill.name}</button> },
          { key: "payee", label: "Supplier", render: ({ bill }) => bill.payee_name || "—" },
          { key: "due", label: "Due date", render: ({ bill }) => bill.status === "ended" ? "—" : formatDate(bill.next_due_date) },
          { key: "status", label: "Status", render: ({ bill, label }) => <StatusPill tone={label === "Overdue" ? "danger" : "neutral"}>{bill.status === "paused" ? "Paused" : bill.status === "ended" ? "Ended" : label}</StatusPill> },
          { key: "amount", label: "Amount", align: "right", render: ({ bill }) => amount(bill) },
          { key: "action", label: "", align: "right", render: ({ bill }) => rowActions(bill) },
        ]}
        renderCard={({ bill, label }) => <RecordCard icon={<Receipt />} title={bill.name} reference={bill.payee_name}
          amount={amount(bill)} status={<StatusPill tone={label === "Overdue" ? "danger" : "neutral"}>{label}</StatusPill>}
          onView={() => onDetail(bill)}
          actions={rowActions(bill)} />}
      />
      {panel?.kind === "detail" && (
        <BillDetailSheet key={panel.bill.id} workspaceId={workspaceId} id={panel.bill.id} name={panel.bill.name} canWrite={canWrite}
          onClose={close} onPay={(bill) => setPanel({ kind: "pay", bill })} onEdit={(bill) => router.push(`/subscriptions/${bill.id}/edit`)} />
      )}
      {canWrite && panel?.kind === "pay" && <BillPaySheet key={panel.bill.id} workspaceId={workspaceId} bill={panel.bill} onClose={close} />}
    </Page>
  );
}

export function SubscriptionsPage({ payMode }: { payMode: boolean }) {
  return <WorkspaceGate>{(workspace) => (
    <SubscriptionsContent key={`${workspace.workspaceId}:${payMode}`} {...workspace} payMode={payMode} />
  )}</WorkspaceGate>;
}
