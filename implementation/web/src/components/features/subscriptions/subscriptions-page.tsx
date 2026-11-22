"use client";

import { CalendarDots, CheckCircle, Clock, Plus, Receipt, WarningCircle } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { ListItemRow } from "@/components/ui/list-rows";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { subscriptionsApi, subscriptionsKeys, type RecurringBill } from "@/lib/subscriptions";
import { KpiRow } from "../finance/dashboard-parts";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { BillDetailSheet } from "./bill-detail-sheet";
import { BillPaySheet } from "./bill-pay-sheet";

type Panel = { kind: "pay" | "detail"; bill: RecurringBill };
type Group = "Overdue" | "Due soon" | "Upcoming" | "Paused and ended";

function BillGroup({ title, bills, onDetail, onPay }: {
  title: Group;
  bills: RecurringBill[];
  onDetail: (bill: RecurringBill) => void;
  onPay?: (bill: RecurringBill) => void;
}) {
  if (!bills.length) return null;
  return (
    <section className="rounded-2xl border border-border bg-surface px-3 py-3 sm:px-5">
      <h2 className="px-2 pb-2 text-base font-semibold">{title}</h2>
      <ul className="divide-y divide-separator">
        {bills.map((bill) => {
          const when = bill.status === "ended" ? "Ended" : `Due ${formatDate(bill.next_due_date)}`;
          const amount = bill.amount_minor === "0" ? "Varies" : formatMinorAmount(bill.amount_minor, bill.currency, bill.currency_exponent);
          return (
            <ListItemRow
              key={bill.id}
              title={bill.name}
              tile={<Receipt size={18} />}
              description={bill.payee_name ? `${bill.payee_name} · ${when}` : when}
              onPress={() => onDetail(bill)}
              trailing={
                <div className="flex min-w-0 max-w-[55%] shrink-0 flex-wrap items-center justify-end gap-2">
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="tabular text-right text-sm font-semibold [overflow-wrap:anywhere]">{amount}</span>
                    {title === "Overdue" && <StatusPill tone="danger">Overdue</StatusPill>}
                    {bill.status === "paused" && <StatusPill>Paused</StatusPill>}
                  </div>
                  {onPay && bill.status === "active" && (
                    <AppButton label="Pay" aria-label={`Pay ${bill.name}`} size="sm" variant="secondary" onPress={() => onPay(bill)} />
                  )}
                </div>
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

function SubscriptionsContent({ payMode, ...workspace }: WorkspaceInfo & { payMode: boolean }) {
  const { workspaceId } = workspace;
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const bills = useQuery({
    queryKey: subscriptionsKeys.list(workspaceId, before),
    queryFn: () => subscriptionsApi.list(workspaceId, before),
    placeholderData: keepPreviousData,
  });
  const data = bills.data;
  const next = data?.next_before_id;
  const currency = data?.currency ?? workspace.currency;
  const exponent = data?.currency_exponent ?? 2;
  const nextThree = data?.months.reduce((total, month) => total + BigInt(month.amount_minor), BigInt(0)).toString() ?? "0";
  const noBills = data && !data.overdue.length && !data.due_soon.length &&
    (payMode || (!data.upcoming.length && !data.inactive.length));
  const onDetail = (bill: RecurringBill) => setPanel({ kind: "detail", bill });
  const onPay = canWrite ? (bill: RecurringBill) => setPanel({ kind: "pay", bill }) : undefined;
  const close = () => setPanel(null);

  return (
    <Page>
      <PageHeader
        title={payMode ? "Choose a bill to pay" : "Bills & subscriptions"}
        description={payMode ? undefined : "See what’s due and record recurring payments."}
        back={payMode ? <Link className="text-sm text-primary hover:underline" href="/subscriptions">All bills & subscriptions</Link> : <Link className="text-sm text-primary hover:underline" href="/expenses">Expenses</Link>}
        actions={!payMode && canWrite ? <AppButton label="Add bill" startContent={<Plus />} onPress={() => router.push("/subscriptions/new")} /> : undefined}
      />
      {bills.isError ? <Alert status="error" description={bills.error.message} /> : (
        <>
          {!payMode && (
            <KpiRow>
              <KpiCard tone="accent" icon={Clock} label="Due this month" value={formatMinorAmount(data?.due_this_month_minor ?? "0", currency, exponent)} loading={bills.isPending} />
              <KpiCard icon={CheckCircle} label="Paid this month" value={formatMinorAmount(data?.paid_this_month_minor ?? "0", currency, exponent)} loading={bills.isPending} />
              <KpiCard icon={CalendarDots} label="Next 3 months" value={formatMinorAmount(nextThree, currency, exponent)} loading={bills.isPending} />
              <KpiCard icon={WarningCircle} label="Overdue" value={String(data?.overdue.length ?? 0)} loading={bills.isPending}
                hint={data?.overdue.length ? "Pay these first" : "Nothing overdue"} />
            </KpiRow>
          )}
          {bills.isPending && payMode && <div className="h-40 animate-pulse rounded-2xl bg-surface" aria-label="Loading bills" />}
          {noBills && <EmptyState icon={Receipt} title={payMode ? "No bills due on this page" : "No bills yet"} description={!payMode ? "Add a recurring cost like rent or internet." : undefined} />}
          {data && (
            <div className={bills.isPlaceholderData ? "grid gap-4 opacity-60" : "grid gap-4"}>
              <BillGroup title="Overdue" bills={data.overdue} onDetail={onDetail} onPay={onPay} />
              <BillGroup title="Due soon" bills={data.due_soon} onDetail={onDetail} onPay={onPay} />
              {!payMode && <>
                <BillGroup title="Upcoming" bills={data.upcoming} onDetail={onDetail} onPay={onPay} />
                <BillGroup title="Paused and ended" bills={data.inactive} onDetail={onDetail} />
              </>}
              {(cursors.length > 1 || next) && (
                <div className="flex justify-end gap-2">
                  <AppButton label="Previous" variant="ghost" isDisabled={cursors.length === 1 || bills.isPlaceholderData} onPress={() => setCursors(cursors.slice(0, -1))} />
                  <AppButton label="Next" variant="secondary" isDisabled={!next || bills.isPlaceholderData} onPress={() => { if (next) setCursors([...cursors, next]); }} />
                </div>
              )}
            </div>
          )}
        </>
      )}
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
