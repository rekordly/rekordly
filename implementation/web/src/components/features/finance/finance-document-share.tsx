"use client";

import { useRef } from "react";

import { DocumentShareSheet } from "@/components/ui/document-share-sheet";
import type { ShareDocument } from "@/lib/document-export";
import { DOCUMENT_SECTIONS } from "@/lib/documents-editor";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount } from "@/lib/money";
import type { DocumentSectionSummary, Estimate, EstimateItem, Invoice, InvoiceLineItem, MinorAmount, PublicReceiptView, PurchaseOrder } from "@/types/finance";

type TradeShareTarget = { kind: "invoice"; document: Invoice } | { kind: "estimate"; document: Estimate };

export function TradeDocumentShare({ workspaceId, target, onClose }: {
  workspaceId: number;
  target: TradeShareTarget;
  onClose: () => void;
}) {
  const label = target.kind === "invoice" ? "Invoice" : "Quotation";
  const reference = target.kind === "invoice" ? target.document.invoice_number : target.document.estimate_number;
  const title = target.kind === "invoice" && target.document.document_kind === "proforma" ? "Pro forma invoice" : label;
  return <DocumentShareSheet
    title={`Share ${title.toLowerCase()}`}
    message={`Please find ${title.toLowerCase()} ${reference}.`}
    createLink={title === "Pro forma invoice" ? undefined : async () => {
      const result = target.kind === "invoice"
        ? await financeApi.createInvoiceShare(workspaceId, target.document.id)
        : await financeApi.createEstimateShare(workspaceId, target.document.id);
      return result.share_url;
    }}
    loadDocument={async () => {
      const profile = financeApi.getWorkspaceSettings(workspaceId).catch(() => undefined);
      if (target.kind === "invoice") {
        const [detail, business] = await Promise.all([financeApi.getInvoice(workspaceId, target.document.id), profile]);
        return tradeDocument(title, detail.invoice.invoice_number, detail.invoice, detail.items, business?.name, detail.summary?.section_totals, detail.balance_reduction_minor);
      }
      const [detail, business] = await Promise.all([financeApi.getEstimate(workspaceId, target.document.id), profile]);
      return tradeDocument(title, detail.estimate.estimate_number, detail.estimate, detail.items, business?.name, detail.summary?.section_totals);
    }}
    onClose={onClose}
  />;
}

export function tradeDocument(title: string, reference: string, record: Invoice | Estimate, items: (InvoiceLineItem | EstimateItem)[], issuer?: string, sectionTotals?: DocumentSectionSummary[], balanceReduction = "0"): ShareDocument {
  const money = (amount: MinorAmount) => formatMinorAmount(amount, record.currency, record.currency_exponent);
  const rows: ShareDocument["rows"] = [
    { label: "Customer", value: record.customer_name },
    { label: "Issued", value: formatDate(record.issue_date) },
  ];
  if ("due_date" in record && record.due_date) rows.push({ label: "Due", value: formatDate(record.due_date) });
  if ("expiry_date" in record && record.expiry_date) rows.push({ label: "Valid until", value: formatDate(record.expiry_date) });
  if (record.customer_view === "section_totals") {
    if (sectionTotals) {
      for (const section of sectionTotals) rows.push({ label: section.label, value: money(section.total_minor) });
    } else {
      for (const section of DOCUMENT_SECTIONS) {
        const lines = items.filter((item) => (item.section ?? "items") === section.key);
        if (lines.length) {
          const total = lines.reduce((sum, item) => sum + BigInt(item.amount_minor), BigInt(0));
          rows.push({ label: section.label, value: money(String(total)) });
        }
      }
    }
  } else if (record.customer_view !== "total_only") {
    for (const item of items) {
      rows.push({ label: item.description, value: `${item.quantity} × ${money(item.unit_price_minor)} · ${money(item.amount_minor)}` });
    }
  }
  if (record.customer_view !== "total_only") {
    rows.push({ label: "Subtotal", value: money(record.subtotal_minor) });
    if (record.discount_minor && BigInt(record.discount_minor) > BigInt(0)) rows.push({ label: "Discount", value: money(record.discount_minor) });
    if (record.delivery_fee_minor && BigInt(record.delivery_fee_minor) > BigInt(0)) rows.push({ label: "Delivery", value: money(record.delivery_fee_minor) });
    if (BigInt(record.tax_amount_minor) > BigInt(0)) rows.push({ label: "Tax", value: money(record.tax_amount_minor) });
  }
  rows.push({ label: "Total", value: money(record.total_amount_minor) });
  if ("paid_amount_minor" in record) {
    const settled = BigInt(record.paid_amount_minor);
    const reduction = BigInt(balanceReduction);
    rows.push({ label: "Paid", value: money(String(settled - reduction)) });
    if (reduction > BigInt(0)) rows.push({ label: "Balance adjustment", value: money(balanceReduction) });
    const balance = BigInt(record.total_amount_minor) - settled;
    rows.push({ label: "Balance due", value: money(String(balance > BigInt(0) ? balance : BigInt(0))) });
  }
  if (record.terms) rows.push({ label: "Terms", value: record.terms });
  return { title, issuer, reference, rows };
}

export function paymentReceiptDocument(view: PublicReceiptView): ShareDocument {
  const { payment, receipt, workspace_name: issuer, invoice } = view;
  const rows = [
    { label: "Issued", value: formatDate(receipt.issued_at) },
    { label: payment.direction === "incoming" ? "Received from" : "Paid to", value: payment.counterparty_name },
    { label: "Payment date", value: formatDate(payment.payment_date) },
    { label: "Amount", value: formatMinorAmount(receipt.amount_minor, receipt.currency, payment.currency_exponent) },
  ];
  if (payment.reference) rows.push({ label: "Payment reference", value: payment.reference });
  if (invoice) rows.push({ label: "Invoice", value: invoice.invoice_number });
  return { title: "Payment receipt", issuer, reference: receipt.receipt_number, rows };
}

export function PaymentReceiptShare({ workspaceId, paymentId, onClose }: { workspaceId: number; paymentId: number; onClose: () => void }) {
  const receipt = useRef<Awaited<ReturnType<typeof financeApi.createPaymentReceipt>>>(undefined);
  const issue = async () => receipt.current ??= await financeApi.createPaymentReceipt(workspaceId, paymentId);
  return <DocumentShareSheet
    title="Share payment receipt"
    message="Please find your payment receipt."
    requireAttachment
    loadDocument={async () => paymentReceiptDocument(await financeApi.getPublicReceipt((await issue()).token))}
    createLink={async () => (await issue()).receipt_url}
    onClose={onClose}
  />;
}

export function purchaseOrderDocument(order: PurchaseOrder, issuer?: string, supplier?: string): ShareDocument {
  const money = (minor: string) => formatMinorAmount(minor, order.currency, order.currency_exponent);
  return {
    title: ["draft", "submitted", "approved"].includes(order.status) ? "Purchase order draft" : "Purchase order",
    issuer,
    reference: order.order_number || String(order.id),
    rows: [
      { label: "Supplier", value: supplier || order.supplier?.name || order.supplier_name || "—" },
      ...(order.expected_date ? [{ label: "Expected delivery", value: formatDate(order.expected_date) }] : []),
      ...(order.lines ?? []).map((line) => ({
        label: line.description,
        value: `${line.quantity} ${line.unit_name} × ${money(line.expected_unit_cost_minor)} · ${money(line.line_total_minor)}`,
      })),
      { label: "Total", value: money(order.total_minor) },
      ...(order.payment_terms ? [{ label: "Payment terms", value: order.payment_terms }] : []),
    ],
  };
}
