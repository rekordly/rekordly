"use client";

// The Charges row on a payment form. Charge presets pre-fill it (transfer fee,
// stamp duty…); the user can change any amount, remove a charge or add one.
// Only what is left when the form is saved is recorded. Nothing is charged
// automatically.
//
//   <PaymentChargesField workspaceId={id} direction="money_out" amount="10000" … value={charges} onChange={setCharges} />

import { CaretDown, Plus, Trash } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { ListRowIconButton } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import {
  CHARGE_CATEGORIES,
  chargesTaxesApi,
  chargesTaxesKeys,
  majorStringToMinor,
  minorToMajorString,
  suggestCharges,
  type ChargeCategoryKey,
  type SuggestedCharge,
} from "@/lib/charges-taxes";
import { formatMinorAmount } from "@/lib/money";
import type { MoneyAccount } from "@/types/finance";

/** A charge as edited on the form: the amount is the typed major string. */
export interface FormCharge {
  key: string;
  preset_id?: number;
  label: string;
  category_key: ChargeCategoryKey;
  amount: string;
  vat: string;
}

export function chargesForSubmit(charges: readonly FormCharge[]) {
  return charges
    .filter((charge) => charge.label.trim() && charge.amount.trim() && charge.amount.trim() !== "0")
    .map((charge) => ({
      label: charge.label.trim(),
      category_key: charge.category_key,
      amount: charge.amount.replace(/,/g, "").trim(),
      vat: charge.vat || undefined,
      preset_id: charge.preset_id,
    }));
}

function toFormCharge(charge: SuggestedCharge, exponent: number): FormCharge {
  return {
    key: charge.key,
    preset_id: charge.preset_id,
    label: charge.label,
    category_key: charge.category_key,
    amount: minorToMajorString(charge.amount_minor, exponent),
    vat: charge.vat_minor > BigInt(0) ? minorToMajorString(charge.vat_minor, exponent) : "",
  };
}

export function PaymentChargesField({
  workspaceId,
  direction,
  amount,
  account,
  purpose,
  value,
  onChange,
}: {
  workspaceId: number;
  direction: "money_in" | "money_out" | "transfer";
  /** The payment amount as typed (major units). */
  amount: string;
  account?: MoneyAccount;
  purpose?: string;
  value: FormCharge[];
  onChange: (charges: FormCharge[]) => void;
}) {
  const currency = account?.currency ?? "NGN";
  const exponent = account?.currency_exponent ?? 2;
  const [open, setOpen] = useState(false);
  // Once the user changes a charge, the suggestions stop replacing their edits.
  const [edited, setEdited] = useState(false);

  const presets = useQuery({
    queryKey: chargesTaxesKeys.presets(workspaceId),
    queryFn: () => chargesTaxesApi.listPresets(workspaceId),
    staleTime: 5 * 60_000,
  });

  const amountMinor = majorStringToMinor(amount, exponent) ?? BigInt(0);
  const suggested = useMemo(
    () =>
      suggestCharges(presets.data ?? [], {
        direction,
        amountMinor,
        accountId: account?.id,
        accountType: account?.account_type,
        purpose,
      }),
    // amountMinor is a BigInt primitive, so it compares by value.
    [presets.data, direction, amountMinor, account?.id, account?.account_type, purpose],
  );
  const suggestedSignature = suggested.map((c) => `${c.key}:${c.amount_minor}`).join("|");

  useEffect(() => {
    if (edited) return;
    onChange(suggested.map((charge) => toFormCharge(charge, exponent)));
    // Re-run only when the suggestion itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedSignature, edited, exponent]);

  const totalMinor = value.reduce((sum, charge) => sum + (majorStringToMinor(charge.amount, exponent) ?? BigInt(0)), BigInt(0));
  const settles = direction === "money_in" ? amountMinor - totalMinor : amountMinor + totalMinor;
  const money = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);

  const update = (key: string, patch: Partial<FormCharge>) => {
    setEdited(true);
    onChange(value.map((charge) => (charge.key === key ? { ...charge, ...patch, ...(patch.amount !== undefined ? { vat: "" } : {}) } : charge)));
  };
  const remove = (key: string) => {
    setEdited(true);
    onChange(value.filter((charge) => charge.key !== key));
  };
  const add = () => {
    setEdited(true);
    setOpen(true);
    onChange([...value, { key: `new-${Date.now()}`, label: "", category_key: "bank_charges", amount: "", vat: "" }]);
  };
  const reset = () => {
    setEdited(false);
  };

  const summary = value.length
    ? value.map((charge) => `${charge.label || "Charge"} ${money(majorStringToMinor(charge.amount, exponent) ?? BigInt(0))}`).join(" · ")
    : "No charges";

  return (
    <div className="rounded-xl border border-border">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">Charges</span>
          <span className="block truncate text-[12.5px] text-muted">{summary}</span>
        </span>
        <span className="text-[14px] font-semibold tabular">{money(totalMinor)}</span>
        <CaretDown size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open ? (
        <div className="space-y-3 border-t border-border px-4 py-3">
          {value.map((charge) => (
            <div key={charge.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_140px_170px_auto] sm:items-end">
              <div className="col-span-2 sm:col-span-1">
              <AppInput
                label="Charge"
                placeholder="e.g. SMS alert"
                value={charge.label}
                onChange={(event) => update(charge.key, { label: event.target.value })}
              />
              </div>
              <div className="row-start-2 sm:row-start-auto">
                <MoneyInput
                  label="Amount"
                  currency={currency}
                  exponent={exponent}
                  value={charge.amount}
                  onValueChange={(next) => update(charge.key, { amount: next })}
                />
              </div>
              <AppSelect
                label="Kind"
                options={CHARGE_CATEGORIES.map((category) => ({ key: category.key, label: category.label }))}
                selectedKey={charge.category_key}
                onSelectionChange={(key) => update(charge.key, { category_key: key as ChargeCategoryKey })}
                className="row-start-2 sm:row-start-auto"
              />
              <div className="col-start-3 row-start-1 flex items-end pb-0.5 sm:col-start-auto sm:row-start-auto">
                <ListRowIconButton label={`Remove ${charge.label || "charge"}`} icon={<Trash size={16} />} tone="danger" onPress={() => remove(charge.key)} />
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={add} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-primary">
              <Plus size={14} aria-hidden="true" />
              Add charge
            </button>
            {edited && suggested.length ? (
              <button type="button" onClick={reset} className="cursor-pointer text-[12.5px] text-muted hover:text-foreground">
                Use suggested charges
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {totalMinor > BigInt(0) && amountMinor > BigInt(0) ? (
        <p className="border-t border-border px-4 py-2.5 text-[12.5px] text-muted">
          {direction === "money_in" ? "Lands in your account" : "Leaves your account"}{" "}
          <span className="font-semibold text-foreground tabular">{money(settles)}</span>
        </p>
      ) : null}
    </div>
  );
}
