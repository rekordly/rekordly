"use client";

import { Printer, Receipt, X } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { AppInput } from "@/components/ui/app-input";
import { CardFrame, CardHeader } from "@/components/ui/cards";
import { capitalise, formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";

/** Statement of account: opening balance, invoices, sales and wallet activity, printable. */
export function CustomerStatement({ workspaceId, customerId, currency, onClose }: { workspaceId: number; customerId: number; currency: string; onClose: () => void }) {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const statement = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "customer-statement", customerId, fromDate, toDate],
    queryFn: () => financeApi.getCustomerStatement(workspaceId, customerId, { from_date: fromDate || undefined, to_date: toDate || undefined }),
  });
  const data = statement.data;
  const money = (minor: string | number | null | undefined, exponent = 2, code = currency) => formatMinorAmount(String(minor ?? "0"), code, exponent);
  const opening = data ? String(data.opening_balance_minor ?? data.customer.opening_balance_minor ?? "0") : "0";

  const rows = data
    ? [
        ...(opening !== "0"
          ? [{ key: "opening", date: data.opening_balance_entry?.date ?? "", entry: data.opening_balance_entry?.description || "Opening balance", status: "Brought forward", amount: money(opening), paid: "—" }]
          : []),
        ...(data.invoices ?? []).map((invoice) => ({
          key: `invoice-${invoice.id}`, date: invoice.issue_date, entry: invoice.invoice_number, status: capitalise(invoice.status),
          amount: money(invoice.total_amount_minor, invoice.currency_exponent || 2, invoice.currency || currency),
          paid: money(invoice.paid_amount_minor, invoice.currency_exponent || 2, invoice.currency || currency),
        })),
        ...(data.sales ?? []).map((sale) => ({
          key: `sale-${sale.id}`, date: sale.sale_date, entry: sale.reference || `Sale #${sale.id}`, status: capitalise(sale.status),
          amount: money(sale.total_amount_minor, sale.currency_exponent || 2, sale.currency || currency),
          paid: money(sale.paid_amount_minor, sale.currency_exponent || 2, sale.currency || currency),
        })),
        ...(data.wallet_txs ?? []).map((entry) => ({
          key: `wallet-${entry.id}`, date: entry.created_at?.slice(0, 10) ?? "", entry: `Wallet ${entry.transaction_type.replace(/_/g, " ")}`,
          status: entry.reference || "—", amount: money(entry.amount_minor), paid: `Balance ${money(entry.balance_after_minor)}`,
        })),
      ]
    : [];

  return (
    <CardFrame className="print:border-0 print:p-0">
      <CardHeader
        title="Statement of account"
        action={
          <div className="flex items-center gap-2 print:hidden">
            <AppButton size="sm" variant="secondary" startContent={<Printer size={14} />} label="Print" onPress={() => window.print()} />
            <AppButton size="sm" variant="ghost" isIconOnly aria-label="Close statement" onPress={onClose}><X size={16} /></AppButton>
          </div>
        }
      />
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <AppInput label="From" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
        <AppInput label="To" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
      </div>
      {statement.isError ? (
        <Alert className="mt-4" status="error" description={statement.error instanceof Error ? statement.error.message : "Could not build the statement"} />
      ) : statement.isPending ? (
        <div className="mt-4 h-40 animate-pulse rounded-xl bg-surface-secondary" />
      ) : rows.length === 0 ? (
        <p className="mt-6 text-center text-[13px] text-muted">Nothing in this period.</p>
      ) : (
        <>
        <div className="mt-4 print:hidden">
          <DataView selectable={false} title="Statement entries" rows={rows} rowKey={(row) => row.key}
            searchPlaceholder="Search statement entries" getSearchText={(row) => `${row.entry} ${row.status} ${row.date ?? ""}`}
            empty={<p className="p-4 text-sm text-muted">No matching entries.</p>}
            columns={[
              { key: "date", label: "Date", render: (row) => row.date ? formatDate(row.date) : "—" },
              { key: "entry", label: "Entry", render: (row) => row.entry },
              { key: "status", label: "Status", render: (row) => row.status },
              { key: "amount", label: "Amount", align: "right", render: (row) => row.amount },
              { key: "paid", label: "Paid", align: "right", render: (row) => row.paid },
            ]}
            renderCard={(row) => <RecordCard icon={<Receipt />} title={row.entry} amount={row.amount}
              reference={row.date ? formatDate(row.date) : undefined}
              meta={[{ label: "Status", value: row.status }, { label: "Paid", value: row.paid }]} />}
          />
        </div>
        <div className="mt-4 hidden print:block">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead className="border-b border-border text-[12px] text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Entry</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 text-right font-medium">Amount</th>
                <th className="py-2 text-right font-medium">Paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {rows.map((row) => (
                <tr key={row.key}>
                  <td className="py-2.5 pr-3 text-muted">{row.date ? formatDate(row.date) : "—"}</td>
                  <td className="py-2.5 pr-3 font-medium">{row.entry}</td>
                  <td className="py-2.5 pr-3 text-muted">{row.status}</td>
                  <td className="tabular py-2.5 pr-3 text-right font-semibold">{row.amount}</td>
                  <td className="tabular py-2.5 text-right text-muted">{row.paid}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </CardFrame>
  );
}
