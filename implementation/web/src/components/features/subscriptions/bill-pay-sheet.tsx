"use client";

import { PaymentAccountField } from "@/components/pickers/payment-account-picker";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AppButton } from "@/components/ui/app-button";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatDate } from "@/lib/format";
import { subscriptionsApi, type RecurringBill } from "@/lib/subscriptions";
import { MoneyField, NotesField, TextInputField } from "../finance/fields";
import { today } from "../finance/shared";
import { billAmountInput, useBillAction } from "./bill-action";

const schema = z.object({
  amount: z.string().regex(/^\d+(\.\d+)?$/, "Enter the amount paid.").refine((value) => /[1-9]/.test(value), "Enter an amount greater than zero."),
  paid_date: z.iso.date(),
  account_id: z.string().regex(/^\d+$/, "Choose an account."),
  note: z.string().trim().max(2000),
});
type Values = z.infer<typeof schema>;

export function BillPaySheet({ workspaceId, bill, onClose }: {
  workspaceId: number;
  bill: RecurringBill;
  onClose: () => void;
}) {
  const initialAmount = bill.amount_minor === "0" ? bill.last_payment?.amount_minor : bill.amount_minor;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      amount: initialAmount ? billAmountInput(initialAmount, bill.currency_exponent) : "",
      paid_date: today(),
      account_id: bill.default_money_account_id ? String(bill.default_money_account_id) : "",
      note: "",
    },
  });
  const submit = useBillAction(workspaceId, (values: Values, key) => subscriptionsApi.pay(workspaceId, bill.id, {
    due_date: bill.next_due_date,
    amount: values.amount,
    paid_date: values.paid_date,
    money_account_id: Number(values.account_id),
    note: values.note,
  }, key), "Payment recorded", onClose);

  return (
    <SideSheet
      isOpen
      onClose={() => { if (!submit.isPending) onClose(); }}
      title="Record payment"
      description={`${bill.name} · Due ${formatDate(bill.next_due_date)}`}
      footer={<>
        <AppButton variant="ghost" label="Cancel" isDisabled={submit.isPending} onPress={onClose} />
        <AppButton type="submit" form="recurring-bill-pay" label="Record payment" isLoading={submit.isPending} />
      </>}
    >
      <form id="recurring-bill-pay" className="grid gap-4" onSubmit={form.handleSubmit((values) => submit.mutate(values))}>
        <MoneyField control={form.control} name="amount" label="Amount paid" currency={bill.currency} exponent={bill.currency_exponent} isRequired />
        <TextInputField control={form.control} name="paid_date" label="Payment date" type="date" isRequired />
        <PaymentAccountField control={form.control} name="account_id" workspaceId={workspaceId} currency={bill.currency} label="Paid from" isRequired />
        <NotesField control={form.control} name="note" label="Note (optional)" />
      </form>
    </SideSheet>
  );
}
