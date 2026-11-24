"use client";

import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppModal } from "@/components/ui/app-modal";
import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";
import { MoneyInput } from "@/components/ui/money-input";
import { PaymentStatusField, type PaymentStatus } from "@/components/ui/payment-status-field";
import { financeApi, formatMinorAmount } from "@/lib/money";
import type { Invoice } from "@/types/finance";

import { minorToInput } from "./document-page";
import { today, useFinanceAction } from "./shared";

export function ConfirmSaleModal({ invoice, reduction, workspaceId, onClose, paymentOnly = false }: {
  invoice: Invoice;
  reduction: string;
  workspaceId: number;
  onClose: () => void;
  paymentOnly?: boolean;
}) {
  const [status, setStatus] = useState<PaymentStatus>(paymentOnly ? "paid" : "unpaid");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const { currency, currency_exponent: exponent } = invoice;
  const remaining = BigInt(invoice.total_amount_minor) - BigInt(invoice.paid_amount_minor);
  const needsPayment = remaining > BigInt(0) && status !== "unpaid";
  const money = (value: string | number | bigint) => formatMinorAmount(String(value), currency, exponent);
  const confirm = useFinanceAction(workspaceId, (_: void, key) => financeApi.confirmInvoiceSale(workspaceId, invoice.id, {
    payment_date: today(),
    payment_legs: needsPayment ? [{
      money_account_id: Number(accountId),
      amount: status === "paid" ? minorToInput(remaining, exponent) : amount,
    }] : [],
  }, key), { keepKeyOnError: true, success: paymentOnly ? "Payment recorded and sale linked" : "Sale confirmed", onDone: onClose });

  return <AppModal isOpen onOpenChange={(open) => { if (!open && !confirm.isPending) onClose(); }}
    title={paymentOnly ? "Make a payment" : "Convert to sale"} description={invoice.invoice_number} size="lg"
    footer={<>
      <AppButton label="Cancel" variant="ghost" isDisabled={confirm.isPending} onPress={onClose} />
      <AppButton label={paymentOnly ? "Record payment and create sale" : "Convert to sale"} isLoading={confirm.isPending}
        isDisabled={needsPayment && (!accountId || (status === "part" && !amount.trim()))}
        onPress={() => confirm.mutate()} />
    </>}>
    {remaining > BigInt(0) && <>
      <PaymentStatusField requirePayment={paymentOnly} value={status} onChange={setStatus} remainingOnly={BigInt(invoice.paid_amount_minor) > BigInt(0)} />
      {needsPayment && <PaymentAccountPicker workspaceId={workspaceId} currency={currency} label="Received into"
        value={accountId} onChange={setAccountId} isRequired />}
      {needsPayment && status === "part" && <MoneyInput label="Amount received now" currency={currency} exponent={exponent} value={amount} onValueChange={setAmount} />}
    </>}
    <dl className="space-y-1.5 border-t border-separator pt-4 text-[13px]">
      <div className="flex justify-between gap-3 text-muted"><dt>Invoice total</dt><dd className="tabular">{money(invoice.total_amount_minor)}</dd></div>
      <div className="flex justify-between gap-3 text-muted"><dt>Already received</dt><dd className="tabular">{money(BigInt(invoice.paid_amount_minor) - BigInt(reduction))}</dd></div>
      {BigInt(reduction) > BigInt(0) && <div className="flex justify-between gap-3 text-muted"><dt>Balance reduction</dt><dd className="tabular">{money(reduction)}</dd></div>}
      <div className="flex items-baseline justify-between gap-3 border-t border-separator pt-2.5">
        <dt className="text-[15px] font-semibold">Balance due</dt>
        <dd className="tabular text-[24px] font-bold tracking-[-0.02em]">{money(remaining)}</dd>
      </div>
    </dl>
  </AppModal>;
}
