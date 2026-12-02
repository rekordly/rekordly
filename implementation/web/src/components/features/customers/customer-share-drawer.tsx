"use client";

import { useRef } from "react";

import { DocumentShareSheet } from "@/components/ui/document-share-sheet";
import type { ShareDocument } from "@/lib/document-export";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount } from "@/lib/money";
import type { PublicStatementView } from "@/types/finance";

export function customerStatementDocument(view: PublicStatementView): ShareDocument {
  const { workspace_name, customer, invoices, wallet_txs, from_date, to_date } = view;
  const opening = view.opening_balance_minor ?? customer.opening_balance_minor ?? "0";
  return {
    title: "Statement of account",
    issuer: workspace_name,
    reference: customer.name,
    rows: [
      { label: "Period", value: `${from_date ? formatDate(from_date) : "Start"} to ${to_date ? formatDate(to_date) : "Present"}` },
      { label: "Opening balance", value: formatMinorAmount(opening, "NGN", 2) },
      ...invoices.map((invoice) => {
        const money = (amount: string | number) => formatMinorAmount(amount, invoice.currency, invoice.currency_exponent);
        return {
          label: `${invoice.invoice_number} · ${formatDate(invoice.issue_date)}`,
          value: `${money(invoice.total_amount_minor)} billed · ${money(invoice.paid_amount_minor)} paid`,
        };
      }),
      ...wallet_txs.map((entry) => ({
        label: `Wallet: ${entry.transaction_type.replaceAll("_", " ")} · ${formatDate(entry.created_at)}`,
        value: formatMinorAmount(entry.amount_minor, "NGN", 2),
      })),
    ],
  };
}

export function CustomerShareDrawer({ workspaceId, customer, onClose }: { workspaceId: number; customer: { id: number; name: string; email?: string | null }; onClose: () => void }) {
  const share = useRef<Awaited<ReturnType<typeof financeApi.createCustomerStatementShare>>>(undefined);
  const issue = async () => share.current ??= await financeApi.createCustomerStatementShare(workspaceId, customer.id, { expiry_days: 14 });
  return <DocumentShareSheet
    title="Share statement"
    message={`Hello ${customer.name}, here is your statement of account.`}
    loadDocument={async () => customerStatementDocument(await financeApi.getPublicStatement((await issue()).token))}
    createLink={async () => (await issue()).share_url}
    onClose={onClose}
  />;
}
