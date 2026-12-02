"use client";

// A counter receipt: shown on screen after a sale and printed on an 80mm
// receipt printer. Only the receipt is printed; the rest of the page is hidden.

import { CheckCircle, Plus, Printer, ShareNetwork } from "@phosphor-icons/react";

import { useState } from "react";
import { DocumentShareSheet } from "@/components/ui/document-share-sheet";
import { PendingSyncChip } from "@/components/ui/pending-sync-badge";
import { AppButton } from "@/components/ui/app-button";
import { formatMinorAmount } from "@/lib/money";
import { PAYMENT_METHOD_LABELS, type PosReceipt } from "@/lib/pos";

function useMoney(receipt: PosReceipt) {
  return (minor: string) => formatMinorAmount(minor, receipt.currency, receipt.currency_exponent);
}

function issuedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

function qty(value: string) {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

export function PosReceiptShare({ receipt, onClose }: { receipt: PosReceipt; onClose: () => void }) {
  const money = useMoney(receipt);
  const discount = BigInt(receipt.line_discount_minor) + BigInt(receipt.order_discount_minor);
  const rows = [
    { label: "Outlet", value: receipt.outlet_name },
    { label: "Address", value: receipt.outlet_address || receipt.business_address },
    { label: "Phone", value: receipt.outlet_phone || receipt.business_phone },
    { label: "Issued", value: issuedAt(receipt.issued_at) },
    { label: "Cashier", value: receipt.cashier_name },
    { label: "Customer", value: receipt.customer_name },
    ...receipt.lines.map((line) => ({
      label: line.description,
      value: `${qty(line.quantity)} × ${money(line.unit_price_minor)} · ${money(line.amount_minor)}`,
    })),
    { label: "Subtotal", value: money(receipt.subtotal_minor) },
    ...(discount > BigInt(0) ? [{ label: "Discount", value: money(String(discount)) }] : []),
    { label: "Total", value: money(receipt.total_minor) },
    ...receipt.payments.map((payment) => ({ label: PAYMENT_METHOD_LABELS[payment.method], value: money(payment.amount_minor) })),
    ...(BigInt(receipt.cash_tendered_minor) > BigInt(0) ? [{ label: "Cash given", value: money(receipt.cash_tendered_minor) }] : []),
    ...(BigInt(receipt.change_due_minor) > BigInt(0) ? [{ label: "Change", value: money(receipt.change_due_minor) }] : []),
  ];
  return <DocumentShareSheet
    title="Share receipt"
    message="Thank you for your purchase. Your receipt is attached."
    requireAttachment
    loadDocument={() => ({
      title: "Sales receipt",
      issuer: receipt.business_name,
      reference: receipt.receipt_number,
      rows: rows.filter(({ value }) => value),
    })}
    onClose={onClose}
  />;
}

/** The receipt itself, used on screen and for print. */
export function ReceiptPaper({ receipt }: { receipt: PosReceipt }) {
  const money = useMoney(receipt);
  const discount = BigInt(receipt.line_discount_minor) + BigInt(receipt.order_discount_minor);
  const row = "flex items-start justify-between gap-3";
  return (
    <div className="pos-receipt-paper mx-auto w-full max-w-[340px] bg-white px-5 py-6 font-mono text-[12px] leading-relaxed text-black">
      <div className="text-center">
        {receipt.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- printed receipts need the plain image
          <img src={receipt.logo_url} alt="" className="mx-auto mb-2 h-12 w-auto object-contain" />
        ) : null}
        <p className="text-[15px] font-bold">{receipt.business_name}</p>
        <p>{receipt.outlet_name}</p>
        {receipt.outlet_address || receipt.business_address ? <p>{receipt.outlet_address || receipt.business_address}</p> : null}
        {receipt.outlet_phone || receipt.business_phone ? <p>{receipt.outlet_phone || receipt.business_phone}</p> : null}
      </div>
      <div className="my-3 border-t border-dashed border-black/60" />
      <div className={row}><span>Receipt</span><span className="font-bold">{receipt.receipt_number}</span></div>
      <div className={row}><span>Date</span><span>{issuedAt(receipt.issued_at)}</span></div>
      {receipt.cashier_name ? <div className={row}><span>Cashier</span><span>{receipt.cashier_name}</span></div> : null}
      <div className={row}><span>Customer</span><span className="text-right">{receipt.customer_name}</span></div>
      <div className="my-3 border-t border-dashed border-black/60" />
      {receipt.lines.map((line, index) => (
        <div key={index} className="mb-1.5">
          <p className="break-words">{line.description}</p>
          <div className={row}>
            <span>{qty(line.quantity)} × {money(line.unit_price_minor)}</span>
            <span>{money(line.amount_minor)}</span>
          </div>
        </div>
      ))}
      <div className="my-3 border-t border-dashed border-black/60" />
      <div className={row}><span>Subtotal</span><span>{money(receipt.subtotal_minor)}</span></div>
      {discount > BigInt(0) ? <div className={row}><span>Discount</span><span>-{money(discount.toString())}</span></div> : null}
      <div className={`${row} text-[14px] font-bold`}><span>Total</span><span>{money(receipt.total_minor)}</span></div>
      <div className="my-2" />
      {receipt.payments.map((p, index) => (
        <div key={index} className={row}><span>{PAYMENT_METHOD_LABELS[p.method]}</span><span>{money(p.amount_minor)}</span></div>
      ))}
      {BigInt(receipt.cash_tendered_minor) > BigInt(0) ? <div className={row}><span>Cash given</span><span>{money(receipt.cash_tendered_minor)}</span></div> : null}
      {BigInt(receipt.change_due_minor) > BigInt(0) ? <div className={`${row} font-bold`}><span>Change</span><span>{money(receipt.change_due_minor)}</span></div> : null}
      <div className="my-3 border-t border-dashed border-black/60" />
      <p className="text-center">Thank you for your purchase.</p>
    </div>
  );
}

/** Print rules: only the receipt prints, sized for 80mm paper. */
export function ReceiptPrintStyles() {
  return (
    <style>{`
@media print {
  @page { margin: 0; }
  html, body { margin: 0 !important; background: #fff !important; }
  body:has(.pos-print-area) :not(.pos-print-area, .pos-print-area *, :has(.pos-print-area)) {
    display: none !important;
  }
  body:has(.pos-print-area), body :has(.pos-print-area) {
    display: block !important;
    height: auto !important;
    min-height: 0 !important;
    max-height: none !important;
    overflow: visible !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  .pos-print-area {
    display: block !important;
    width: 80mm !important;
    max-width: 100% !important;
    margin: 0 !important;
    overflow: visible !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }
  .pos-print-area .pos-receipt-paper {
    width: 100%;
    max-width: none;
    padding: 4mm 3mm;
  }
}
`}</style>
  );
}

/** The screen after a sale: the receipt, print, share and a new sale. */
export function ReceiptScreen({ receipt, onNewSale }: { receipt: PosReceipt; onNewSale: () => void }) {
  const money = useMoney(receipt);
  const change = BigInt(receipt.change_due_minor);
  const [sharing, setSharing] = useState(false);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-6 px-4 py-6 lg:flex-row lg:items-start lg:justify-center">
      <ReceiptPrintStyles />
      <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-center sm:p-5">
        <span className="grid size-10 place-items-center rounded-full bg-primary-soft text-primary">
          <CheckCircle size={24} weight="fill" aria-hidden="true" />
        </span>
        <div>
          <p className="text-[19px] font-bold tracking-[-0.02em]">{receipt.pending_sync ? "Sale saved offline" : "Sale complete"}</p>
          <p className="text-[14px] text-muted">{money(receipt.total_minor)}{receipt.pending_sync ? "" : ` · ${receipt.receipt_number}`}</p>
          {receipt.pending_sync ? <div className="mt-2 flex justify-center"><PendingSyncChip /></div> : null}
        </div>
        {receipt.pending_sync ? <p className="text-[12.5px] text-muted">It gets a receipt number when it syncs. You can print this copy for the customer now.</p> : null}
        {change > BigInt(0) ? (
          <div className="flex w-full items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2.5">
            <p className="text-[13px] text-muted">Change to give</p>
            <p className="tabular text-lg font-bold">{money(receipt.change_due_minor)}</p>
          </div>
        ) : null}
        <div className="grid w-full gap-2">
          <AppButton size="lg" startContent={<Plus weight="bold" />} label="New sale" onPress={onNewSale} autoFocus />
          <div className="grid grid-cols-2 gap-2">
            <AppButton variant="secondary" startContent={<Printer />} label="Print" onPress={() => window.print()} />
            <AppButton variant="secondary" startContent={<ShareNetwork />} label="Share" onPress={() => setSharing(true)} />
          </div>
        </div>
      </div>
      <div className="pos-print-area w-full max-w-sm overflow-hidden rounded-2xl border border-border shadow-sm">
        <ReceiptPaper receipt={receipt} />
      </div>
      {sharing ? <PosReceiptShare receipt={receipt} onClose={() => setSharing(false)} /> : null}
    </div>
  );
}
