"use client";

// One sale: items, payments, returns, and the Return items action.
//   SaleDetailPage  /sales/[id]

import { ArrowCounterClockwise, ArrowSquareOut, MinusCircle, PlusCircle, Truck, ArrowUUpLeft, HandCoins, Printer, ShoppingCart, Wallet } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { capitalise, formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import { PAYMENT_METHOD_LABELS, posApi, type PosPaymentMethod } from "@/lib/pos";

import { ActivityCard, DetailsPanel, DocumentItemsCard, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, ItemsTable, minorToInput, StatusTimeline, SummaryRow, trimQty } from "./document-page";
import { AdjustmentHistory } from "./adjustment-history";
import { FulfillSaleDialog } from "./fulfill-sale-dialog";
import { PaymentDrawer } from "./payment-drawer";
import { SaleAdjustmentModal, type SaleAdjustment } from "./sale-adjustment-modal";
import { SaleReturnSheet } from "./sale-return-sheet";
import { RecordStatus } from "./record-status";
import {  WorkspaceGate, type WorkspaceInfo } from "./shared";

const ZERO = BigInt(0);
const SOURCE_LABELS: Record<string, string> = { in_person: "In person", online_store: "Online store", pos: "Point of sale", invoice: "Invoice" };

export function SaleDetailPage({ id, openReturn = false }: { id: number; openReturn?: boolean }) {
  return <WorkspaceGate businessOnly>{(ws) => <SaleDetailContent key={id} {...ws} id={id} openReturn={openReturn} />}</WorkspaceGate>;
}

function SaleDetailContent({ workspaceId, currency, id, openReturn }: WorkspaceInfo & { id: number; openReturn: boolean }) {
  const back = { href: "/sales", label: "Sales" };
  const router = useRouter();
  const canSell = usePermission("sales.create");
  const canPay = usePermission(["payments.create", "sales.create"]);
  const [adjustment, setAdjustment] = useState<SaleAdjustment>();
  const [fulfilling, setFulfilling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [returning, setReturning] = useState(openReturn);
  const saleQuery = useQuery({ queryKey: [...moneyKeys.workspace(workspaceId), "sale", id], queryFn: () => financeApi.getSale(workspaceId, id) });
  const returnableQuery = useQuery({ queryKey: [...moneyKeys.workspace(workspaceId), "sale", id, "returnable"], queryFn: () => posApi.returnable(workspaceId, id) });

  if (saleQuery.isPending) return <DocumentSkeleton />;
  if (saleQuery.isError || !saleQuery.data) return <DocumentError back={back} message="This sale could not be loaded." />;

  const { sale, items = [], payments = [], invoice_id: invoiceId, stock_pending: stockPending, balance_reduction_minor: reduction = "0" } = saleQuery.data;
  const cur = sale.currency || currency;
  const exp = sale.currency_exponent ?? 2;
  const money = (minor?: string | number | bigint) => formatMinorAmount((minor ?? 0).toString(), cur, exp);
  const remaining = BigInt(sale.total_amount_minor) - BigInt(sale.paid_amount_minor);
  const itemsSubtotal = items.reduce((sum, item) => sum + BigInt(String(item.amount_minor)), BigInt(0));
  const received = BigInt(sale.paid_amount_minor) - BigInt(reduction);
  const voided = sale.status === "voided";
  const returnable = returnableQuery.data;
  const returns = returnable?.returns ?? [];
  const canReturn = !voided && canSell && Boolean(returnable?.lines.some((l) => Number(l.returnable_quantity) > 0));
  const returnedTotal = returns.reduce((sum, r) => sum + BigInt(r.total_minor), ZERO);
  const lastPayment = payments.map(({ payment }) => payment.payment_date).sort().pop();

  const canRecordPayment = canPay && remaining > ZERO && !voided;
  const returnButton = <AppButton variant="danger-soft" startContent={<ArrowUUpLeft weight="duotone" />} label="Return items" onPress={() => setReturning(true)} />;
  const payButton = <AppButton startContent={<HandCoins weight="duotone" />} label="Record payment" onPress={() => setPaying(true)} />;

  return (
    <DocumentShell
      back={back}
      title={sale.customer_name}
      subtitle={`Sale #${sale.id} · ${formatDate(sale.sale_date)}`}
      status={<RecordStatus record={sale} />}
      actions={
        <DocumentActions
          primary={canRecordPayment ? payButton : canReturn ? returnButton : null}
          more={[
            canRecordPayment && canReturn && { key: "return", label: "Return items", icon: <ArrowUUpLeft size={16} aria-hidden="true" />, danger: true, onClick: () => setReturning(true) },
            canSell && !voided && returnable && BigInt(returnable.refundable_minor) > ZERO && { key: "refund", label: "Refund payment", icon: <ArrowCounterClockwise size={16} aria-hidden="true" />, danger: true, onClick: () => setAdjustment("refund") },
            canSell && !voided && Boolean(invoiceId) && { key: "credit-note", label: "Issue credit note", icon: <MinusCircle size={16} aria-hidden="true" />, onClick: () => setAdjustment("customer_credit") },
            canSell && !voided && Boolean(invoiceId) && { key: "debit-note", label: "Issue debit note", icon: <PlusCircle size={16} aria-hidden="true" />, onClick: () => setAdjustment("debit_note") },
            stockPending && canSell && !voided && { key: "fulfill", label: "Mark goods delivered", icon: <Truck size={16} aria-hidden="true" />, onClick: () => setFulfilling(true) },
            Boolean(invoiceId) && { key: "invoice", label: "View invoice", icon: <ArrowSquareOut size={16} aria-hidden="true" />, onClick: () => router.push(`/invoices/${invoiceId}`) },
            sale.source === "pos" && { key: "receipt", label: "Print receipt", icon: <Printer size={16} aria-hidden="true" />, onClick: () => router.push(`/sales/${sale.id}/receipt`) },
          ]}
        />
      }
      kpis={
        <>
          <KpiCard tone="accent" icon={ShoppingCart} label="Total" value={money(sale.total_amount_minor)} hint={`${items.length} ${items.length === 1 ? "item" : "items"}`} />
          <KpiCard icon={HandCoins} label="Paid" value={money(received)} hint={`${payments.length} ${payments.length === 1 ? "payment" : "payments"}`} />
          <KpiCard icon={ArrowUUpLeft} label="Returned" value={money(returnedTotal)} hint={returns.length ? `${returns.length} ${returns.length === 1 ? "return" : "returns"}` : "Nothing returned"} />
          <KpiCard icon={Wallet} label="Still to pay" value={money(remaining > ZERO ? remaining : ZERO)} hint={remaining > ZERO ? "Owed by the customer" : "Fully paid"} />
        </>
      }
      aside={
        <>
          <StatusTimeline
            steps={[
              { key: "recorded", label: "Sold", state: "done", date: sale.sale_date },
              {
                key: "paid",
                label: "Settled",
                state: voided ? "skipped" : remaining <= ZERO ? "done" : "current",
                date: remaining <= ZERO ? lastPayment : undefined,
                hint: remaining > ZERO ? `${money(received)} of ${money(sale.total_amount_minor)}` : undefined,
              },
            ]}
          />
          <DetailsPanel>
            <SummaryRow label="Status"><RecordStatus record={sale} /></SummaryRow>
            <SummaryRow label="Customer">{sale.customer_name}</SummaryRow>
            <SummaryRow label="Date">{formatDate(sale.sale_date)}</SummaryRow>
            <SummaryRow label="Source">{SOURCE_LABELS[sale.source] ?? capitalise(sale.source)}</SummaryRow>
            {returnable?.outlet_name ? <SummaryRow label="Outlet">{returnable.outlet_name}</SummaryRow> : null}
            {sale.reference ? <SummaryRow label="Reference">{sale.reference}</SummaryRow> : null}
            {sale.notes ? <SummaryRow label="Notes">{sale.notes}</SummaryRow> : null}
          </DetailsPanel>
        </>
      }
    >
      <DocumentItemsCard
        count={items.length}
        totals={[
          ...(itemsSubtotal > BigInt(sale.total_amount_minor) ? [
            { label: "Subtotal", value: money(itemsSubtotal) },
            { label: "Discount", value: `−${money(itemsSubtotal - BigInt(sale.total_amount_minor))}` },
          ] : []),
          { label: "Total", value: money(sale.total_amount_minor) },
          { label: "Paid", value: money(received) },
          ...(returnedTotal > ZERO ? [{ label: "Returned", value: `−${money(returnedTotal)}` }] : []),
          { label: remaining > ZERO ? "Still to pay" : "Balance", value: money(remaining > ZERO ? remaining : ZERO), strong: true, tone: remaining > ZERO ? undefined : ("success" as const) },
        ]}
      >
        <ItemsTable
          rows={items}
          rowKey={(item) => item.id}
          columns={[
            { key: "item", label: "Item", render: (item) => <span className="font-semibold">{item.description}</span> },
            {
              key: "qty",
              label: "Quantity",
              align: "right",
              render: (item) => {
                const line = returnable?.lines.find((l) => l.sale_item_id === item.id);
                const back = line && Number(line.returned_quantity) > 0 ? ` (${trimQty(line.returned_quantity)} returned)` : "";
                return `${trimQty(item.quantity)}${back}`;
              },
            },
            { key: "price", label: "Unit price", align: "right", render: (item) => money(item.unit_price_minor) },
            { key: "total", label: "Total", align: "right", render: (item) => <span className="font-semibold">{money(item.amount_minor)}</span> },
          ]}
          card={(item) => ({ title: item.description, sub: `${trimQty(item.quantity)} × ${money(item.unit_price_minor)}`, amount: money(item.amount_minor) })}
          empty="No item lines on this sale."
        />
      </DocumentItemsCard>

      <ActivityCard
        empty="No payments or returns yet."
        items={[
          ...payments.map(({ payment }) => ({
            key: `payment-${payment.id}`,
            title: "Payment received",
            subtitle: payment.reference || payment.notes || undefined,
            date: payment.payment_date,
            amount: money(payment.total_amount_minor),
          })),
          ...returns.map((r) => ({
            key: `return-${r.id}`,
            title: `Return ${r.return_number}`,
            subtitle: (r.action_taken === "refund" || r.status === "refunded")
                      ? `Refunded${r.refund_method ? ` by ${PAYMENT_METHOD_LABELS[r.refund_method as PosPaymentMethod]?.toLowerCase() ?? r.refund_method}` : ""}${r.refund_account_name ? ` from ${r.refund_account_name}` : ""} · ${r.reason}`
                      : r.status === "applied" ? `Reduced balance · ${r.reason}` : r.action_taken === "refund_later" ? `Refund pending · ${r.reason}` : `Credited to the customer · ${r.reason}`,
            date: r.return_date,
            amount: `−${money(r.total_minor)}`,
            tone: "danger" as const,
          })),
        ].sort((x, y) => (x.date < y.date ? 1 : -1))}
      />

      {invoiceId && fulfilling && <FulfillSaleDialog workspaceId={workspaceId} invoiceId={invoiceId} onClose={() => setFulfilling(false)} />}
      {invoiceId ? <AdjustmentHistory workspaceId={workspaceId} invoiceId={invoiceId} /> : null}
      {adjustment && <SaleAdjustmentModal mode={adjustment} workspaceId={workspaceId} saleId={sale.id} invoiceId={invoiceId}
        currency={cur} exponent={exp} returnable={returnable} onClose={() => setAdjustment(undefined)} />}
      {canSell && returns.filter((row) => row.action_taken === "refund_later" && row.status === "issued").map((row) =>
        <AppButton key={row.id} label={`Pay refund for ${row.return_number}`} onPress={() => setAdjustment({ returnId: row.id })} />)}
      <PaymentDrawer
        workspaceId={workspaceId}
        currency={cur}
        isOpen={paying}
        onClose={() => {
          setPaying(false);
          void saleQuery.refetch();
        }}
        preset={{
          direction: "incoming",
          linkedType: "sale",
          linkedId: sale.id,
          partyName: sale.customer_name,
          defaultAmount: remaining > ZERO ? minorToInput(remaining, exp) : undefined,
          summary: `${sale.customer_name}: ${money(received)} paid of ${money(sale.total_amount_minor)}.`,
        }}
      />
      {returnable && returning && canReturn ? (
        <SaleReturnSheet
          workspaceId={workspaceId}
          returnable={returnable} balanceDue={remaining}
          isOpen
          onClose={() => setReturning(false)}
          onDone={() => {
            setReturning(false);
            void saleQuery.refetch();
            void returnableQuery.refetch();
          }}
        />
      ) : null}
    </DocumentShell>
  );
}
