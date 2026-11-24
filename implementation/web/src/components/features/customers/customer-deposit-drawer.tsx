"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { PaymentAccountField } from "@/components/pickers/payment-account-picker";
import { FormDrawer } from "@/components/ui/form-drawer";
import { financeApi } from "@/lib/money";
import { walletDepositSchema, type WalletDepositValues } from "@/lib/schemas/finance.schemas";

import { MoneyField, NotesField, TextInputField } from "../finance/fields";
import { useFinanceAction } from "../finance/shared";

/** Money a customer pays in advance. It's held for them (a liability), not income. */
export function CustomerDepositDrawer({
  workspaceId,
  customerId,
  customerName,
  currency,
  isOpen,
  onClose,
}: {
  workspaceId: number;
  customerId: number;
  customerName: string;
  currency: string;
  isOpen: boolean;
  onClose: () => void;
}) {
  const form = useForm<WalletDepositValues>({
    resolver: zodResolver(walletDepositSchema),
    defaultValues: { amount: "", account_id: "", reference: "", notes: "" },
  });
  const close = () => {
    onClose();
    form.reset();
  };
  const deposit = useFinanceAction(
    workspaceId,
    (values: WalletDepositValues, key: string) =>
      financeApi.depositToWallet(
        workspaceId,
        customerId,
        {
          amount: values.amount,
          currency,
          money_account_id: Number(values.account_id),
          reference: values.reference || undefined,
          notes: values.notes || undefined,
        },
        key,
      ),
    { success: "Deposit recorded", onDone: close },
  );

  return (
    <FormDrawer
      isOpen={isOpen}
      onOpenChange={(open) => !open && close()}
      title="Record deposit"
      description={`Held for ${customerName} until it's used. It isn't counted as income.`}
      submitLabel="Record deposit"
      isSubmitting={deposit.isPending}
      onSubmit={form.handleSubmit((values) => deposit.mutate(values))}
    >
      <MoneyField control={form.control} name="amount" label="Amount" currency={currency} isRequired />
      <PaymentAccountField currency={currency} control={form.control} name="account_id" label="Received into" workspaceId={workspaceId} isRequired />
      <TextInputField control={form.control} name="reference" label="Reference" placeholder="Optional" />
      <NotesField control={form.control} name="notes" label="Notes" />
    </FormDrawer>
  );
}
