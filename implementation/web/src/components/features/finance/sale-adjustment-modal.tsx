"use client";

import { useState } from "react";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppModal } from "@/components/ui/app-modal";
import { availablePaymentAccounts, PaymentMethodAccount } from "@/components/pickers/payment-account-picker";
import { MoneyInput } from "@/components/ui/money-input";
import { financeApi, formatMinorAmount } from "@/lib/money";
import { type PosPaymentMethod, type SaleReturnable } from "@/lib/pos";
import { today, useAccountOptions, useFinanceAction } from "./shared";

export type SaleAdjustment = "refund" | "customer_credit" | "debit_note" | { returnId: number };

export function SaleAdjustmentModal({ mode, workspaceId, saleId, invoiceId, currency, exponent, returnable, onClose }: {
  mode: SaleAdjustment;
  workspaceId: number;
  saleId?: number;
  invoiceId?: number;
  currency: string;
  exponent: number;
  returnable?: SaleReturnable;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const [method, setMethod] = useState<PosPaymentMethod>("transfer");
  const [date, setDate] = useState(today);
  const accounts = useAccountOptions(workspaceId);
  const selectedAccount = method === "cash" ? String(availablePaymentAccounts(accounts.data, method, currency)[0]?.id ?? "") : account;
  const deferred = typeof mode === "object";
  const refund = mode === "refund" || deferred;
  const title = refund ? "Refund payment" : mode === "customer_credit" ? "Issue credit note" : "Issue debit note";

  const save = useFinanceAction(workspaceId, (_: void, key) => {
    if (mode === "debit_note") {
      return financeApi.createDebitNote(workspaceId, {
        invoice_id: invoiceId,
        issue_date: date,
        currency,
        reason: reason.trim(),
        items: [{ description: reason.trim(), quantity: 1, unit_price: amount }],
      }, key);
    }
    return financeApi.createSalesReturn(workspaceId, {
      sale_id: saleId,
      invoice_id: invoiceId,
      return_date: date,
      currency,
      reason: deferred ? "Settle pending refund" : reason.trim(),
      items: [],
      ...(deferred ? { settle_return_id: mode.returnId } : { adjustment_amount: amount, action_taken: mode }),
      ...(refund ? { refund_money_account_id: Number(selectedAccount), refund_method: method } : {}),
    }, key);
  }, { success: refund ? "Refund recorded" : mode === "debit_note" ? "Debit note issued" : "Credit note issued", onDone: onClose });

  return <AppModal isOpen onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }} title={title}
    description={mode === "refund" && returnable ? `Available to refund: ${formatMinorAmount(returnable.refundable_minor, currency, exponent)}` : undefined}
    footer={<>
      <AppButton label="Cancel" variant="ghost" isDisabled={save.isPending} onPress={onClose} />
      <AppButton label={title} isLoading={save.isPending} isDisabled={(!deferred && (!amount.trim() || !reason.trim())) || !date || (refund && !selectedAccount)}
        onPress={() => save.mutate()} />
    </>}>
    {!deferred && <MoneyInput label="Amount" currency={currency} exponent={exponent} value={amount} onValueChange={setAmount} isRequired />}
    {!deferred && <AppInput label="Reason" value={reason} onChange={(event) => setReason(event.target.value)} isRequired />}
    <AppInput label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} isRequired />
    {refund && <PaymentMethodAccount accounts={accounts.data} currency={currency} method={method} accountId={selectedAccount}
      onChange={(next, id) => { setMethod(next); setAccount(id); }} label="Refund from" isRequired />}
  </AppModal>;
}
