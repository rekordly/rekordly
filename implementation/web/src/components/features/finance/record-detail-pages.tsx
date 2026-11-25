"use client";

import { CalendarBlank, Tag, Wallet, ArrowCounterClockwise, ArrowSquareOut, ArrowUUpLeft, Envelope, FileText, HandCoins, MinusCircle, PencilSimple, PlusCircle, Receipt, ShoppingCart, Truck } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppButton } from "@/components/ui/app-button";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SendInvoiceModal } from "./send-invoice-modal";
import { CardFrame, CardHeader, KpiCard } from "@/components/ui/cards";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";

import { docsSharingApi } from "@/lib/docs-sharing";
import { posApi } from "@/lib/pos";
import { AdjustmentHistory } from "./adjustment-history";
import { SaleAdjustmentModal, type SaleAdjustment } from "./sale-adjustment-modal";
import { SaleReturnSheet } from "./sale-return-sheet";
import { ConfirmSaleModal } from "./confirm-sale-modal";
import { FulfillSaleDialog } from "./fulfill-sale-dialog";
import { PaymentDrawer } from "./payment-drawer";
import { ActivityCard, CollapsibleCard, DetailsPanel, DocumentActions, DocumentError, DocumentItemsCard, DocumentShell, DocumentSkeleton, ItemsTable, SummaryRow, minorToInput } from "./document-page";
import { RecordStatus } from "./record-status";
import { StatusBadge, useAccountOptions, useCategoryOptions, useFinanceAction, WorkspaceGate } from "./shared";

export function MoneyRecordPage({ id, income }: { id: number; income: boolean }) {
  return <WorkspaceGate>{({ workspaceId }) => <PermissionGuard permission="money.view">
    <MoneyRecord key={workspaceId} workspaceId={workspaceId} id={id} income={income} />
  </PermissionGuard>}</WorkspaceGate>;
}

function MoneyRecord({ workspaceId, id, income }: { workspaceId: number; id: number; income: boolean }) {
  const direction = income ? "money_in" : "money_out";
  const kind = income ? "Income" : "Expense";
  const back = { href: income ? "/income" : "/expenses", label: income ? "Income" : "Expenses" };
  const query = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "transaction", id],
    queryFn: () => moneyApi.getTransaction(workspaceId, id),
  });
  const categories = useCategoryOptions(workspaceId, direction);
  const accounts = useAccountOptions(workspaceId);
  const record = query.data?.transaction;
  if (query.isPending) return <DocumentSkeleton />;
  if (!record || record.direction !== direction) return <DocumentError back={back} message={query.error?.message ?? "This record could not be found."} />;

  const category = categories.find(({ key }) => key === String(record.category_id))?.label;
  const purpose = record.purpose !== "other" ? record.purpose : undefined;
  const title = income ? record.counterparty_name : purpose || category;

  const account = accounts.data?.find((entry) => entry.id === record.money_account_id)?.name;
  const subtitle = [record.counterparty_name, record.reference].filter(Boolean).join(" · ");
  const date = formatDate(record.effective_date);
  const items = query.data?.items ?? [];

  return <DocumentShell back={back} title={title || `${kind} #${id}`} subtitle={subtitle}
    status={<StatusBadge status={record.status} />}
    kpis={<>
      <KpiCard tone="accent" icon={Receipt} label={`${kind} amount`} value={formatMinorAmount(record.amount_minor, record.currency, record.currency_exponent)} />
      <KpiCard icon={CalendarBlank} label="Date" value={date} />
      <KpiCard icon={Wallet} label="Account" value={account ?? "—"} loading={accounts.isPending} />
      <KpiCard icon={Tag} label="Category" value={category ?? "—"} />
    </>}
    aside={<DetailsPanel>
      <SummaryRow label="Status"><StatusBadge status={record.status} /></SummaryRow>
      {record.reference && <SummaryRow label="Reference">{record.reference}</SummaryRow>}
    </DetailsPanel>}>
      {items.length > 0 && <CardFrame className="gap-3">
        <CardHeader icon={Receipt} title={`Items (${items.length})`} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-muted">
                <th className="py-2 pr-3 font-medium">Item</th>
                <th className="py-2 px-3 text-right font-medium">Qty</th>
                <th className="py-2 px-3 text-right font-medium">Rate</th>
                <th className="py-2 pl-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="py-2.5 pr-3 font-medium text-foreground">{item.item_name}</td>
                  <td className="py-2.5 px-3 text-right tabular text-muted">{item.quantity}</td>
                  <td className="py-2.5 px-3 text-right tabular text-muted">
                    {formatMinorAmount(item.unit_rate_minor, record.currency, record.currency_exponent)}
                  </td>
                  <td className="py-2.5 pl-3 text-right tabular font-semibold text-foreground">
                    {formatMinorAmount(item.line_total_minor, record.currency, record.currency_exponent)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardFrame>}
      {(record.counterparty_name || purpose) && <CardFrame className="gap-3">
        <CardHeader icon={Receipt} title="Record details" />
        {record.counterparty_name && (
          <SummaryRow label={income ? "Received from" : "Supplier"}>
            {record.counterparty_id ? (
              <Link
                href={income ? `/customers/${record.counterparty_id}` : `/suppliers/${record.counterparty_id}`}
                className="font-medium text-primary hover:underline"
              >
                {record.counterparty_name}
              </Link>
            ) : (
              record.counterparty_name
            )}
          </SummaryRow>
        )}
        {purpose && <SummaryRow label="Purpose">{purpose}</SummaryRow>}
      </CardFrame>}
      {record.notes && <CollapsibleCard title="Notes" defaultOpen><p className="whitespace-pre-wrap break-words text-sm">{record.notes}</p></CollapsibleCard>}
  </DocumentShell>;
}

export function InvoiceRecordPage({ id, action }: { id: number; action?: string }) {
  return <WorkspaceGate businessOnly>{({ workspaceId }) => <PermissionGuard permission={["invoices.view", "sales.view"]}>
    <InvoiceRecord key={`${workspaceId}:${id}:${action}`} workspaceId={workspaceId} id={id} action={action} />
  </PermissionGuard>}</WorkspaceGate>;
}

function InvoiceRecord({ workspaceId, id, action }: { workspaceId: number; id: number; action?: string }) {
  const back = { href: "/invoices", label: "Invoices" };
  const router = useRouter();
  const [convertingProforma, setConvertingProforma] = useState(false);
  const convertProforma = useFinanceAction<void>(workspaceId, () =>
    financeApi.convertProformaToInvoice(workspaceId, id, false, `invoice-from-proforma-${id}`),
    { success: "Invoice draft created", onDone: (data) => {
      const detail = data as Awaited<ReturnType<typeof financeApi.convertProformaToInvoice>>;
      router.push(`/invoices/${detail.invoice.id}`);
    } });
  const canSend = usePermission("documents.send");
  const [sending, setSending] = useState(action === "send");
  const canEdit = usePermission(["invoices.create", "sales.create"]);
  const canConfirm = usePermission("sales.create");
  const canPay = usePermission(["payments.create", "sales.create"]);
  const [adjustment, setAdjustment] = useState<SaleAdjustment>();
  const [returning, setReturning] = useState(false);
  const [confirming, setConfirming] = useState(action === "convert");
  const [fulfilling, setFulfilling] = useState(false);
  const [paying, setPaying] = useState(action === "payment");
  const closeAction = (close: () => void) => {
    close();
    if (action) router.replace(`/invoices/${id}`, { scroll: false });
  };
  const query = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "invoice", id],
    queryFn: () => financeApi.getInvoice(workspaceId, id),
  });
  const linkedSaleId = query.data?.sale_id;
  const returnable = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "sale", linkedSaleId, "returnable"],
    queryFn: () => posApi.returnable(workspaceId, linkedSaleId!),
    enabled: Boolean(linkedSaleId),
  });
  const deliveries = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "invoice-deliveries", id],
    queryFn: () => docsSharingApi.listDeliveries(workspaceId, "invoice", id),
    enabled: canSend && Boolean(query.data?.invoice) && query.data?.invoice.document_kind !== "proforma" && query.data?.invoice.status !== "draft",
  });
  if (query.isPending) return <DocumentSkeleton />;
  if (!query.data) return <DocumentError back={back} message={query.error?.message ?? "Invoice could not be found."} />;
  const { invoice, items, payments, sale_id: saleId, stock_pending: stockPending, balance_reduction_minor: reduction = "0" } = query.data;
  const draft = invoice.status === "draft";
  const proforma = invoice.document_kind === "proforma";
  const issued = !proforma && !draft && invoice.status !== "voided";
  const remaining = BigInt(invoice.total_amount_minor ?? 0) - BigInt(invoice.paid_amount_minor ?? 0);
  const money = (amount: string | number | bigint) => formatMinorAmount(String(amount), invoice.currency, invoice.currency_exponent);
  const emailStatus = deliveries.data?.find((delivery) => delivery.channel === "email")?.status;
  const emailLabel = emailStatus === "opened" || emailStatus === "delivered" ? "Delivered"
    : emailStatus === "accepted" ? "Sent"
      : emailStatus === "retry_scheduled" || emailStatus === "queued" || emailStatus === "processing" ? "Pending"
        : emailStatus ? "Delivery failed" : undefined;
  const canRecord = issued && canPay && (Boolean(saleId) || canConfirm) && remaining > BigInt(0);
  const canConvert = issued && canConfirm && !saleId;
  const canSendCurrent = canSend && !proforma && invoice.status !== "voided" && (!draft || canEdit);
  const primary = draft && canSendCurrent
    ? <AppButton label="Send invoice" startContent={<Envelope />} onPress={() => setSending(true)} />
    : proforma && canEdit && invoice.status !== "voided"
      ? <AppButton label="Create invoice from proforma" startContent={<FileText />} onPress={() => setConvertingProforma(true)} />
      : canRecord
        ? <AppButton label="Make a payment" startContent={<HandCoins />} onPress={() => setPaying(true)} />
        : canConvert
          ? <AppButton label="Convert to sale" startContent={<ShoppingCart />} onPress={() => setConfirming(true)} />
          : null;
  return <DocumentShell back={back} title={invoice.invoice_number} subtitle={invoice.customer_name}
    status={<RecordStatus record={invoice} />}
    actions={<DocumentActions primary={primary} more={[
      draft && canEdit && { key: "edit", label: "Edit draft", icon: <PencilSimple size={16} />, onClick: () => router.push(`/invoices/${id}/edit`) },
      canConvert && canRecord && { key: "convert", label: "Convert to sale", icon: <ShoppingCart size={16} />, onClick: () => setConfirming(true) },
      canSendCurrent && !draft && { key: "send", label: "Send invoice", icon: <Envelope size={16} />, onClick: () => setSending(true) },
      Boolean(saleId) && { key: "sale", label: "View sale", icon: <ArrowSquareOut size={16} />, onClick: () => router.push(`/sales/${saleId}`) },
      issued && canConfirm && Boolean(saleId) && stockPending && { key: "fulfill", label: "Mark goods delivered", icon: <Truck size={16} />, onClick: () => setFulfilling(true) },
      issued && canEdit && { key: "credit-note", label: "Issue credit note", icon: <MinusCircle size={16} />, onClick: () => setAdjustment("customer_credit") },
      issued && canEdit && { key: "debit-note", label: "Issue debit note", icon: <PlusCircle size={16} />, onClick: () => setAdjustment("debit_note") },
      issued && canConfirm && returnable.data?.lines.some((line) => Number(line.returnable_quantity) > 0) && { key: "return", label: "Return items", icon: <ArrowUUpLeft size={16} />, onClick: () => setReturning(true) },
      issued && canConfirm && returnable.data && BigInt(returnable.data.refundable_minor ?? 0) > BigInt(0) && { key: "refund", label: "Refund payment", icon: <ArrowCounterClockwise size={16} />, onClick: () => setAdjustment("refund") },
    ]} />}
    kpis={<>
      <KpiCard tone="accent" icon={FileText} label="Total" value={money(invoice.total_amount_minor)} />
      <KpiCard icon={HandCoins} label="Paid" value={money(BigInt(invoice.paid_amount_minor ?? 0) - BigInt(reduction))} />
      <KpiCard icon={Receipt} label="Balance due" value={money(remaining)} />
      <KpiCard icon={Receipt} label="Tax" value={money(invoice.tax_amount_minor)} />
    </>}
    aside={<DetailsPanel title="Invoice details">
      <SummaryRow label="Status"><RecordStatus record={invoice} /></SummaryRow>
      {invoice.job_id ? <SummaryRow label="Job"><Link className="hover:underline" href={`/jobs/${invoice.job_id}`}>View job</Link></SummaryRow> : null}
      <SummaryRow label="Customer">{invoice.customer_id ? <Link href={`/customers/${invoice.customer_id}`} className="hover:underline">{invoice.customer_name}</Link> : invoice.customer_name}</SummaryRow>
      <SummaryRow label="Issue date">{formatDate(invoice.issue_date)}</SummaryRow>
      <SummaryRow label="Due date">{formatDate(invoice.due_date)}</SummaryRow>
      {emailLabel && <SummaryRow label="Email">{emailLabel}</SummaryRow>}
      {stockPending && <SummaryRow label="Delivery">Awaiting delivery</SummaryRow>}
      {invoice.terms && <SummaryRow label="Terms">{invoice.terms}</SummaryRow>}
      {invoice.notes && <SummaryRow label="Notes">{invoice.notes}</SummaryRow>}
    </DetailsPanel>}
  >
    <DocumentItemsCard
      count={items?.length}
      totals={[
        { label: "Subtotal", value: money(invoice.subtotal_minor ?? invoice.total_amount_minor) },
        ...(BigInt(invoice.discount_minor ?? 0) > BigInt(0) ? [{ label: "Discount", value: `−${money(invoice.discount_minor ?? 0)}` }] : []),
        ...(BigInt(invoice.delivery_fee_minor ?? 0) > BigInt(0) ? [{ label: "Delivery", value: money(invoice.delivery_fee_minor ?? 0) }] : []),
        ...(BigInt(invoice.tax_amount_minor ?? 0) > BigInt(0) ? [{ label: "Tax", value: money(invoice.tax_amount_minor ?? 0) }] : []),
        { label: "Total", value: money(invoice.total_amount_minor) },
        { label: "Paid", value: money(BigInt(invoice.paid_amount_minor ?? 0) - BigInt(reduction)) },
        ...(BigInt(reduction) > BigInt(0) ? [{ label: "Reduced by returns", value: `−${money(reduction)}` }] : []),
        { label: remaining > BigInt(0) ? "Balance due" : "Balance", value: money(remaining > BigInt(0) ? remaining : BigInt(0)), strong: true, tone: remaining > BigInt(0) ? undefined : ("success" as const) },
      ]}
    >
      <ItemsTable rows={items ?? []} rowKey={(row) => row.id}
        columns={[
          { key: "description", label: "Item", render: (row) => <span className="font-semibold">{row.description}</span> },
          { key: "quantity", label: "Quantity", align: "right", render: (row) => row.quantity },
          { key: "price", label: "Unit price", align: "right", render: (row) => money(row.unit_price_minor) },
          { key: "amount", label: "Amount", align: "right", render: (row) => <span className="font-semibold">{money(row.amount_minor)}</span> },
        ]}
        card={(row) => ({ title: row.description, sub: `${row.quantity} × ${money(row.unit_price_minor)}`, amount: money(row.amount_minor) })} />
    </DocumentItemsCard>
    <ActivityCard
      empty={returnable.isPending ? "Loading activity…" : "No payments or returns yet."}
      items={[
        ...(payments ?? []).map(({ payment }) => ({
          key: `payment-${payment.id}`, title: "Payment received", subtitle: payment.reference || payment.notes || undefined,
          date: payment.payment_date, amount: money(payment.total_amount_minor),
        })),
        ...(saleId ? (returnable.data?.returns ?? []).map((row) => ({
          key: `return-${row.id}`, title: `Return ${row.return_number}`, subtitle: row.reason,
          date: row.return_date, amount: `−${money(row.total_minor)}`, tone: "danger" as const,
        })) : []),
      ].sort((x, y) => (x.date < y.date ? 1 : -1))}
    />
    <AdjustmentHistory workspaceId={workspaceId} invoiceId={id} showReturns={!saleId} />
    <ConfirmDialog isOpen={convertingProforma} onOpenChange={setConvertingProforma} title="Create invoice from proforma"
      description="The invoice will open as a draft so you can review and send it." confirmLabel="Create invoice" isDanger={false}
      isLoading={convertProforma.isPending} onConfirm={() => convertProforma.mutate()} />
    {sending && canSendCurrent && <SendInvoiceModal workspaceId={workspaceId} invoice={invoice} onClose={() => closeAction(() => setSending(false))} />}
    {returning && returnable.data && <SaleReturnSheet workspaceId={workspaceId} returnable={returnable.data} balanceDue={remaining}
      isOpen onClose={() => setReturning(false)} onDone={() => setReturning(false)} />}
    {adjustment && <SaleAdjustmentModal mode={adjustment} workspaceId={workspaceId} saleId={saleId} invoiceId={id}
      currency={invoice.currency} exponent={invoice.currency_exponent} returnable={returnable.data} onClose={() => setAdjustment(undefined)} />}
    {fulfilling && <FulfillSaleDialog workspaceId={workspaceId} invoiceId={id} onClose={() => setFulfilling(false)} />}
    {confirming && canConvert && <ConfirmSaleModal invoice={invoice} reduction={reduction} workspaceId={workspaceId} onClose={() => closeAction(() => setConfirming(false))} />}
    {paying && canRecord && !saleId && <ConfirmSaleModal paymentOnly invoice={invoice} reduction={reduction} workspaceId={workspaceId} onClose={() => closeAction(() => setPaying(false))} />}
    {paying && canRecord && saleId && <PaymentDrawer workspaceId={workspaceId} currency={invoice.currency} isOpen onClose={() => closeAction(() => setPaying(false))}
      preset={{ direction: "incoming", linkedType: "invoice", linkedId: id, partyName: invoice.customer_name,
        summary: invoice.invoice_number, defaultAmount: minorToInput(remaining, invoice.currency_exponent) }} />}
  </DocumentShell>;
}
