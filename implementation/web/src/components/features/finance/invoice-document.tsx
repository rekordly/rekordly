"use client";

// The invoice as the customer sees it, on the share link, in print and inside
// the app. Layout: big "Invoice" title and number with the business name on
// the right; dates; From / To; a clean items table; totals; a boxed note;
// how to pay on the left and the business name on the right.

import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import type { DocumentTaxLine, Invoice, InvoiceLineItem, ManualBankDetails } from "@/types/finance";

export interface DocumentParty {
  name: string;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface InvoiceDocumentProps {
  invoice: Invoice;
  items: InvoiceLineItem[];
  taxLines?: DocumentTaxLine[];
  from: DocumentParty & { logoUrl?: string | null };
  to?: DocumentParty;
  bank?: ManualBankDetails | null;
  /** Payments already made, minus returns. Shows "Paid" and "Balance due". */
  paidMinor?: string | number | bigint;
}

function Party({ label, party, align = "left" }: { label: string; party: DocumentParty; align?: "left" | "right" }) {
  const lines = [party.address, party.email, party.phone].filter(Boolean) as string[];
  return (
    <div className={align === "right" ? "sm:text-right" : ""}>
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="mt-1.5 text-[14px] font-semibold">{party.name}</p>
      {lines.map((line) => <p key={line} className="mt-0.5 text-[13px] whitespace-pre-line text-muted">{line}</p>)}
    </div>
  );
}

export function InvoiceDocument({ invoice, items, taxLines, from, to, bank, paidMinor }: InvoiceDocumentProps) {
  const money = (value: string | number | bigint) => formatMinorAmount(String(value), invoice.currency, invoice.currency_exponent);
  const proforma = invoice.document_kind === "proforma";
  const discount = BigInt(invoice.discount_minor ?? 0);
  const delivery = BigInt(invoice.delivery_fee_minor ?? 0);
  const tax = BigInt(invoice.tax_amount_minor ?? 0);
  const paid = paidMinor === undefined ? undefined : BigInt(paidMinor);
  const balance = paid === undefined ? undefined : BigInt(invoice.total_amount_minor) - paid;
  const showTax = tax > BigInt(0);

  return (
    <article className="rounded-2xl border border-border bg-surface p-6 text-foreground sm:p-10 print:border-0 print:p-0">
      {/* Title and business */}
      <header className="flex items-start justify-between gap-6 border-b border-separator pb-6">
        <div>
          <h2 className="font-heading text-[30px] leading-none font-bold tracking-[-0.02em] sm:text-[36px]">{proforma ? "Proforma" : "Invoice"}</h2>
          <p className="mt-2 text-[14px] font-medium">#{invoice.invoice_number}</p>
        </div>
        {from.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={from.logoUrl} alt={from.name} className="h-12 max-w-[160px] object-contain" />
        ) : (
          <p className="text-right font-heading text-[22px] font-bold tracking-[-0.02em]">{from.name}</p>
        )}
      </header>

      {/* Dates */}
      <div className="flex flex-wrap justify-end gap-x-10 gap-y-3 py-5 text-[13px]">
        <div><p className="text-[11.5px] text-muted">Issued</p><p className="mt-1 font-semibold">{formatDate(invoice.issue_date)}</p></div>
        <div><p className="text-[11.5px] text-muted">Due</p><p className="mt-1 font-semibold">{formatDate(invoice.due_date)}</p></div>
      </div>

      {/* From / To */}
      <div className="grid gap-6 border-b border-separator pb-6 sm:grid-cols-2">
        <Party label="From" party={from} />
        <Party label="To" party={to ?? { name: invoice.customer_name }} align="right" />
      </div>

      {/* Items */}
      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="bg-surface-secondary text-[12.5px] text-muted">
              <th scope="col" className="rounded-l-lg px-3 py-2.5 font-medium">Description</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Qty</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Price</th>
              <th scope="col" className="rounded-r-lg px-3 py-2.5 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-separator">
                <td className="px-3 py-3">{item.description}</td>
                <td className="px-3 py-3 text-right tabular">{item.quantity}</td>
                <td className="px-3 py-3 text-right tabular">{money(item.unit_price_minor)}</td>
                <td className="px-3 py-3 text-right font-medium tabular">{money(item.amount_minor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div className="mt-2 ml-auto w-full max-w-[320px] text-[13.5px]">
        {discount > BigInt(0) || delivery > BigInt(0) || showTax ? (
          <div className="flex justify-between px-3 py-2"><span className="text-muted">Subtotal</span><span className="tabular">{money(invoice.subtotal_minor)}</span></div>
        ) : null}
        {discount > BigInt(0) ? <div className="flex justify-between px-3 py-2"><span className="text-muted">Discount</span><span className="tabular">−{money(discount)}</span></div> : null}
        {delivery > BigInt(0) ? <div className="flex justify-between px-3 py-2"><span className="text-muted">Delivery</span><span className="tabular">{money(delivery)}</span></div> : null}
        {showTax ? (
          taxLines && taxLines.length > 0
            ? taxLines.map((line, index) => (
              <div key={index} className="flex justify-between px-3 py-2"><span className="text-muted">{line.name} ({(line.rate_bps / 100).toFixed(2).replace(/\.00$/, "")}%)</span><span className="tabular">{money(line.amount_minor)}</span></div>
            ))
            : <div className="flex justify-between px-3 py-2"><span className="text-muted">Tax</span><span className="tabular">{money(tax)}</span></div>
        ) : null}
        <div className="flex justify-between px-3 py-3 text-[15px] font-semibold"><span>Total</span><span className="tabular">{money(invoice.total_amount_minor)}</span></div>
        {paid !== undefined && paid > BigInt(0) ? (
          <>
            <div className="flex justify-between border-t border-separator px-3 py-2"><span className="text-muted">Paid</span><span className="tabular">−{money(paid)}</span></div>
            <div className="flex justify-between px-3 py-2 font-semibold"><span>Balance due</span><span className="tabular">{money(balance! > BigInt(0) ? balance! : BigInt(0))}</span></div>
          </>
        ) : null}
      </div>

      {/* Note and terms */}
      {invoice.notes || invoice.terms ? (
        <div className="mt-6 space-y-1 rounded-xl border border-border px-4 py-3 text-[13px]">
          {invoice.notes ? <p><span className="font-semibold">Note: </span>{invoice.notes}</p> : null}
          {invoice.terms ? <p><span className="font-semibold">Terms: </span>{invoice.terms}</p> : null}
        </div>
      ) : null}

      {/* How to pay / sign-off */}
      <footer className="mt-8 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
        <div className="text-[12.5px] text-muted">
          {bank ? (
            <>
              <p className="mb-1.5 text-[14px] font-semibold text-foreground">How to pay</p>
              <p>Bank transfer · {bank.bank_name}</p>
              <p>Account name: {bank.account_name}</p>
              <p>Account number: <span className="tabular">{bank.account_number}</span></p>
            </>
          ) : (
            <p>Thank you for your business.</p>
          )}
        </div>
        <div className="sm:text-right">
          <p className="text-[14px] font-semibold">{from.name}</p>
          <p className="text-[12px] text-muted">Issued with Rekordly</p>
        </div>
      </footer>
    </article>
  );
}
