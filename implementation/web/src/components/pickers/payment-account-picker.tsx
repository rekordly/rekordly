"use client";

import { useState } from "react";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";

import { AppSelect } from "@/components/ui/app-select";
import { PAYMENT_METHOD_LABELS, type PosPaymentMethod } from "@/lib/pos";
import type { MoneyAccount } from "@/types/finance";

import { accountOptions, useMoneyAccounts, type AccountPickerProps } from "./account-picker";

export function availablePaymentAccounts(accounts: MoneyAccount[] | undefined, method: PosPaymentMethod, currency?: string) {
  return (accounts ?? []).filter((account) => account.is_active
    && (!currency || account.currency === currency)
    && account.account_type === (method === "cash" ? "cash" : "bank"));
}

export function PaymentMethodAccount({ accounts, currency, method, accountId, onChange, label, error, isRequired, cashAccountId }: {
  accounts?: MoneyAccount[];
  currency?: string;
  method: PosPaymentMethod;
  accountId: string;
  onChange: (method: PosPaymentMethod, accountId: string) => void;
  label: string;
  error?: string;
  isRequired?: boolean;
  cashAccountId?: string;
}) {
  const eligible = availablePaymentAccounts(accounts, method, currency);
  return <>
    <AppSelect label="Payment method" selectedKey={method}
      options={Object.entries(PAYMENT_METHOD_LABELS).map(([key, name]) => ({ key, label: name }))}
      onSelectionChange={(key) => {
        const next = key as PosPaymentMethod;
        const options = availablePaymentAccounts(accounts, next, currency);
        const selected = options.find((option) => String(option.id) === accountId);
        const cash = options.find((option) => String(option.id) === cashAccountId) ?? options[0];
        onChange(next, next === "cash" ? (cash ? String(cash.id) : "") : (selected ? accountId : ""));
      }} />
    {method !== "cash" ? <AppSelect label={label} selectedKey={eligible.some((account) => String(account.id) === accountId) ? accountId : undefined}
      onSelectionChange={(key) => onChange(method, key)} options={accountOptions(eligible)}
      placeholder={eligible.length ? "Choose a bank account" : "No bank account for this currency"}
      error={error} isRequired={isRequired} /> : !eligible.length && accounts ? (
      <p role="alert" className="text-sm text-danger">Add a cash account for this currency to record a cash payment.</p>
    ) : null}
  </>;
}

/** For payment endpoints that record the account, with no separate method field. */
export function PaymentAccountPicker({ workspaceId, currency, label = "Bank account", value, onChange, error, isRequired }: AccountPickerProps) {
  const accounts = useMoneyAccounts(workspaceId);
  const [method, setMethod] = useState<PosPaymentMethod>();
  const selected = accounts.data?.find((account) => String(account.id) === value);
  const current = method ?? (selected?.account_type === "cash" ? "cash" : "transfer");
  return <PaymentMethodAccount accounts={accounts.data} currency={currency} label={label} method={current}
    accountId={value} isRequired={isRequired} error={error}
    onChange={(next, id) => { setMethod(next); onChange(id); }} />;
}

export function PaymentAccountField<T extends FieldValues>({ control, name, ...props }:
  Omit<AccountPickerProps, "value" | "onChange" | "error"> & { control: Control<T>; name: FieldPath<T> }) {
  return <Controller control={control} name={name} render={({ field, fieldState }) => (
    <PaymentAccountPicker {...props} value={String(field.value ?? "")} onChange={field.onChange} error={fieldState.error?.message} />
  )} />;
}
