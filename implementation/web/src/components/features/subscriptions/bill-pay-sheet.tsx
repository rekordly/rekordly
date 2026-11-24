"use client";

import { PaymentFields } from "@/components/ui/payment-fields";
import { FormDrawer } from "@/components/ui/form-drawer";
import { SummaryPanel } from "@/components/ui/form-kit";
import { formatDraftAmount } from "@/lib/money";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { formatDate } from "@/lib/format";
import { subscriptionsApi, type RecurringBill } from "@/lib/subscriptions";
import { NotesField } from "../finance/fields";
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

  const amount = useWatch({ control: form.control, name: "amount" });
  const date = useWatch({ control: form.control, name: "paid_date" });
  const accountId = useWatch({ control: form.control, name: "account_id" });
  const errors = form.formState.errors;

  return (
    <FormDrawer isOpen title="Record payment" description={`${bill.name} · Due ${formatDate(bill.next_due_date)}`}
      onOpenChange={(open) => { if (!open && !submit.isPending) onClose(); }}
      submitLabel="Record payment" isSubmitting={submit.isPending}
      onSubmit={form.handleSubmit((values) => submit.mutate(values))}
      summary={<SummaryPanel rows={[]} total={{ label: "Payment", value: formatDraftAmount(amount, bill.currency, bill.currency_exponent) }} />}>
      <PaymentFields workspaceId={workspaceId} currency={bill.currency} exponent={bill.currency_exponent}
        recordingPayment
        accountId={accountId} onAccountChange={(value) => form.setValue("account_id", value, { shouldValidate: true })}
        date={date} onDateChange={(value) => form.setValue("paid_date", value, { shouldValidate: true })}
        paidAmount={amount} onPaidAmountChange={(value) => form.setValue("amount", value, { shouldValidate: true })}
        errors={{ account: errors.account_id?.message, date: errors.paid_date?.message, paid: errors.amount?.message }} />
      <NotesField control={form.control} name="note" label="Note (optional)" />
    </FormDrawer>
  );
}
