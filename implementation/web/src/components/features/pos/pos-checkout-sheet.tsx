"use client";

// Checkout in two steps: 1) who is buying (walk-in, a saved customer, or a typed
// name), 2) how they paid (cash, transfer, card, other or split). The total, cash
// given and change sit once, in the summary at the bottom, above the buttons.

import { Bank, Check, CreditCard, DotsThreeCircle, MagnifyingGlass, Money, SplitHorizontal, User, UserPlus } from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { availablePaymentAccounts, PaymentMethodAccount } from "@/components/pickers/payment-account-picker";
import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { PaymentAllocationList } from "@/components/ui/payment-allocation-list";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatMinorAmount } from "@/lib/money";
import { majorToMinor, minorToMajor, PAYMENT_METHOD_LABELS, type PosPaymentMethod, type PosSaleBody } from "@/lib/pos";
import type { MoneyAccount } from "@/types/finance";

type Mode = PosPaymentMethod | "split";

interface SplitRow {
  id: string;
  method: PosPaymentMethod;
  accountId: string;
  amount: string;
}

const MODES: { key: Mode; label: string; icon: typeof Money }[] = [
  { key: "cash", label: "Cash", icon: Money },
  { key: "transfer", label: "Transfer", icon: Bank },
  { key: "card", label: "Card", icon: CreditCard },
  { key: "other", label: "Other", icon: DotsThreeCircle },
  { key: "split", label: "Split", icon: SplitHorizontal },
];

/** Round amounts a customer is likely to hand over, above the total. */
function quickCash(total: bigint, exponent: number): bigint[] {
  const unit = BigInt(10) ** BigInt(exponent);
  const steps = [500, 1000, 5000, 10000].map((n) => BigInt(n) * unit);
  const out = new Set<string>();
  for (const step of steps) {
    const rounded = ((total + step - BigInt(1)) / step) * step;
    if (rounded > total) out.add(rounded.toString());
  }
  return [...out].map((v) => BigInt(v)).sort((a, b) => (a < b ? -1 : 1)).slice(0, 3);
}

export function CheckoutSheet({
  isOpen,
  onClose,
  totalMinor,
  currency,
  exponent,
  accounts,
  cashAccountId,
  isPending,
  onConfirm,
  itemCount,
  subtotalMinor,
  discountMinor,
  customerOptions,
  customerKey,
  customerText,
  onCustomer,
  onCustomerText,
}: {
  itemCount: number;
  subtotalMinor: bigint;
  discountMinor: bigint;
  customerOptions: { key: string; label: string; description?: string }[];
  customerKey: string | null;
  customerText: string;
  onCustomer: (key: string | null) => void;
  onCustomerText: (text: string) => void;
  isOpen: boolean;
  onClose: () => void;
  totalMinor: bigint;
  currency: string;
  exponent: number;
  accounts: MoneyAccount[];
  cashAccountId: number;
  isPending: boolean;
  onConfirm: (payments: PosSaleBody["payments"], cashTendered?: string) => void;
}) {
  const money = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const usable = useMemo(() => accounts.filter((a) => a.is_active && a.currency === currency), [accounts, currency]);
  const defaultFor = (method: PosPaymentMethod) => {
    if (method === "cash") return String(cashAccountId);
    return String(availablePaymentAccounts(usable, method, currency)[0]?.id ?? "");
  };
  const accountOptions = usable.map((a) => ({ key: String(a.id), label: a.name }));
  const bankOptions = accountOptions.filter((option) => availablePaymentAccounts(usable, "transfer", currency).some((account) => String(account.id) === option.key));

  const [step, setStep] = useState<1 | 2>(1);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<Mode>("cash");
  const [tendered, setTendered] = useState("");
  const [accountId, setAccountId] = useState<string>("");
  const [rows, setRows] = useState<SplitRow[]>([]);
  const [editing, setEditing] = useState<SplitRow | null>(null);

  const chosenAccount = accountId || defaultFor(mode === "split" ? "transfer" : mode);
  const tenderedMinor = tendered ? majorToMinor(tendered, exponent) : totalMinor;
  const change = tenderedMinor - totalMinor;

  const splitSum = rows.reduce((sum, row) => sum + majorToMinor(row.amount, exponent), BigInt(0));
  const splitNonCash = rows.filter((row) => row.method !== "cash").reduce((sum, row) => sum + majorToMinor(row.amount, exponent), BigInt(0));
  const splitLeft = totalMinor - splitSum;
  const splitChange = splitSum > totalMinor ? splitSum - totalMinor : BigInt(0);
  const validEdit = editing && majorToMinor(editing.amount, exponent) > BigInt(0) &&
    (editing.method === "cash" || bankOptions.some((account) => account.key === editing.accountId));

  const saveAllocation = () => {
    if (!validEdit || !editing) return;
    setRows((current) => current.some((row) => row.id === editing.id)
      ? current.map((row) => row.id === editing.id ? editing : row)
      : [...current, editing]);
    setEditing(null);
  };

  const canConfirm =
    mode === "split"
      ? !editing && rows.length > 0 && splitLeft <= BigInt(0) && splitNonCash <= totalMinor && rows.every((row) => row.method === "cash" || bankOptions.some((account) => account.key === row.accountId))
      : mode === "cash"
        ? tenderedMinor >= totalMinor
        : Boolean(chosenAccount);

  const confirm = () => {
    if (mode === "split") {
      const cashGiven = rows.filter((r) => r.method === "cash").reduce((sum, r) => sum + majorToMinor(r.amount, exponent), BigInt(0));
      onConfirm(
        rows.map((r) => ({ method: r.method, money_account_id: r.method === "cash" ? cashAccountId : Number(r.accountId), amount: r.amount })),
        cashGiven > BigInt(0) ? minorToMajor(cashGiven, exponent) : undefined,
      );
      return;
    }
    if (mode === "cash") {
      const given = minorToMajor(tenderedMinor, exponent);
      onConfirm([{ method: "cash", money_account_id: cashAccountId, amount: given }], given);
      return;
    }
    onConfirm([{ method: mode, money_account_id: Number(chosenAccount), amount: minorToMajor(totalMinor, exponent) }]);
  };

  const term = search.trim().toLowerCase();
  const matches = customerOptions.filter((option) => !term || `${option.label} ${option.description ?? ""}`.toLowerCase().includes(term)).slice(0, 8);
  const exact = customerOptions.some((option) => option.label.toLowerCase() === term);
  const customerLabel = customerKey ? customerOptions.find((option) => option.key === customerKey)?.label ?? customerText : customerText.trim() || "Walk-in customer";
  const chooseCustomer = (key: string | null, text: string) => {
    onCustomer(key);
    onCustomerText(text);
  };
  const cashGiven = mode === "cash" ? tenderedMinor : mode === "split" ? rows.filter((r) => r.method === "cash").reduce((sum, r) => sum + majorToMinor(r.amount, exponent), BigInt(0)) : BigInt(0);
  const due = mode === "split" ? splitLeft : mode === "cash" ? -change : BigInt(0);
  const changeDue = mode === "split" ? splitChange : mode === "cash" && change > BigInt(0) ? change : BigInt(0);

  const summary = (
    <dl className="space-y-1.5 text-[13px]">
      <div className="flex justify-between gap-3 text-muted"><dt>{itemCount} item{itemCount === 1 ? "" : "s"}</dt><dd className="tabular">{money(subtotalMinor)}</dd></div>
      {discountMinor > BigInt(0) ? <div className="flex justify-between gap-3 text-muted"><dt>Discount</dt><dd className="tabular">−{money(discountMinor)}</dd></div> : null}
      <div className="flex items-baseline justify-between gap-3 border-t border-separator pt-2.5">
        <dt className="text-[15px] font-semibold">Total</dt>
        <dd className="tabular text-[26px] font-bold tracking-[-0.02em]">{money(totalMinor)}</dd>
      </div>
      {step === 2 && cashGiven > BigInt(0) ? <div className="flex justify-between gap-3 text-muted"><dt>Cash given</dt><dd className="tabular">{money(cashGiven)}</dd></div> : null}
      {step === 2 && due > BigInt(0) ? <div className="flex justify-between gap-3 font-semibold text-danger"><dt>Still to pay</dt><dd className="tabular">{money(due)}</dd></div> : null}
      {step === 2 && changeDue > BigInt(0) ? (
        <div className="flex items-baseline justify-between gap-3 rounded-xl bg-warning-soft px-3 py-2 font-semibold">
          <dt>Change to give</dt><dd className="tabular text-[18px]">{money(changeDue)}</dd>
        </div>
      ) : null}
    </dl>
  );

  return (
    <SideSheet
      isOpen={isOpen}
      onClose={() => { if (!isPending) onClose(); }}
      onBack={step === 2 && !isPending ? () => setStep(1) : undefined}
      title={step === 1 ? "Who is buying?" : "How did they pay?"}
      description={step === 2 ? customerLabel : undefined}
      width="max-w-[480px]"
      footer={
        <div className="w-full space-y-4">
          {summary}
          {step === 1 ? (
            <div className="flex gap-2">
              <AppButton variant="ghost" label="Cancel" className="flex-1" onPress={onClose} />
              <AppButton size="lg" label="Continue" className="flex-[2]" onPress={() => setStep(2)} />
            </div>
          ) : (
            <div className="flex gap-2">
              <AppButton variant="ghost" label="Back" className="flex-1" isDisabled={isPending} onPress={() => setStep(1)} />
              <AppButton size="lg" className="flex-[2]" label={`Confirm ${money(totalMinor)}`} isLoading={isPending} isDisabled={!canConfirm} onPress={confirm} />
            </div>
          )}
        </div>
      }
    >
      {step === 1 ? (
        <div className="grid gap-3">
          <label className="field-shell flex h-11 items-center gap-2 px-3.5">
            <MagnifyingGlass size={16} className="shrink-0 text-muted" aria-hidden="true" />
            <input
              type="search"
              autoFocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search customers or type a name"
              aria-label="Search customers"
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-field-placeholder"
            />
          </label>
          <ul className="space-y-1">
            {[
              { key: "__walkin__", label: "Walk-in customer", description: "No name needed", icon: <User size={18} aria-hidden="true" />, active: !customerKey && !customerText.trim(), pick: () => chooseCustomer(null, "") },
              ...(term && !exact ? [{ key: "__typed__", label: search.trim(), description: "Use this name for the receipt", icon: <UserPlus size={18} aria-hidden="true" />, active: !customerKey && customerText.trim() === search.trim(), pick: () => chooseCustomer(null, search.trim()) }] : []),
              ...matches.map((option) => ({ key: option.key, label: option.label, description: option.description, icon: <span className="text-[13px] font-bold">{option.label.slice(0, 1).toUpperCase()}</span>, active: customerKey === option.key, pick: () => chooseCustomer(option.key, option.label) })),
            ].map((row) => (
              <li key={row.key}>
                <button type="button" onClick={row.pick}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors ${row.active ? "bg-primary-soft" : "hover:bg-surface-secondary"}`}>
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-secondary">{row.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{row.label}</span>
                    {row.description ? <span className="block truncate text-[12px] text-muted">{row.description}</span> : null}
                  </span>
                  {row.active ? <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-white"><Check size={12} weight="bold" aria-hidden="true" /></span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
      <div className="grid gap-5">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {MODES.map(({ key, label, icon: Icon }) => {
            const active = mode === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setMode(key);
                  setEditing(null);
                  setAccountId("");
                }}
                className={`flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13px] font-semibold transition-colors ${
                  active ? "border-primary bg-primary-soft text-primary-soft-foreground" : "border-border bg-surface hover:bg-surface-secondary"
                }`}
                aria-pressed={active}
              >
                <Icon size={22} weight={active ? "fill" : "regular"} aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        {mode === "cash" ? (
          <div className="grid gap-3">
            <MoneyInput label="Cash given" value={tendered} onValueChange={setTendered} currency={currency} exponent={exponent} placeholder={minorToMajor(totalMinor, exponent)} autoFocus />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setTendered("")} className="h-9 cursor-pointer rounded-full bg-surface-secondary px-3 text-[13px] font-medium hover:bg-default">Exact</button>
              {quickCash(totalMinor, exponent).map((value) => (
                <button key={value.toString()} type="button" onClick={() => setTendered(minorToMajor(value, exponent))} className="tabular h-9 cursor-pointer rounded-full bg-surface-secondary px-3 text-[13px] font-medium hover:bg-default">
                  {money(value)}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {mode === "transfer" || mode === "card" || mode === "other" ? (
          <AppSelect label={`${PAYMENT_METHOD_LABELS[mode]} goes into`} options={bankOptions} selectedKey={chosenAccount} onSelectionChange={setAccountId} />
        ) : null}

        {mode === "split" ? (
          <div className="grid gap-3">
            <PaymentAllocationList
              rows={rows.map((row) => ({
                id: row.id,
                label: PAYMENT_METHOD_LABELS[row.method],
                detail: accountOptions.find(({ key }) => key === row.accountId)?.label,
                amount: money(majorToMinor(row.amount, exponent)),
              }))}
              onAdd={editing || rows.length >= 6 ? undefined : () => setEditing({
                id: crypto.randomUUID(),
                method: rows.length ? "transfer" : "cash",
                accountId: defaultFor(rows.length ? "transfer" : "cash"),
                amount: splitLeft > BigInt(0) ? minorToMajor(splitLeft, exponent) : "",
              })}
              onEdit={(id) => setEditing(rows.find((row) => row.id === id) ?? null)}
              onRemove={(id) => {
                setRows((current) => current.filter((row) => row.id !== id));
                if (editing?.id === id) setEditing(null);
              }}
            />
            {editing && <div className="grid gap-3 rounded-xl border border-border p-3">
              <PaymentMethodAccount accounts={usable} currency={currency} method={editing.method} accountId={editing.accountId}
                cashAccountId={String(cashAccountId)} label="Bank account" isRequired
                onChange={(method, accountId) => setEditing({ ...editing, method, accountId: method === "cash" ? String(cashAccountId) : accountId })} />
              <MoneyInput label="Amount" value={editing.amount} onValueChange={(amount) => setEditing({ ...editing, amount })}
                currency={currency} exponent={exponent} placeholder="0.00" />
              <div className="flex justify-end gap-2">
                <AppButton label="Cancel" variant="ghost" onPress={() => setEditing(null)} />
                <AppButton label="Save payment" isDisabled={!validEdit} onPress={saveAllocation} />
              </div>
            </div>}
            {splitNonCash > totalMinor ? <p className="text-[13px] text-danger">Only cash can be more than the total.</p> : null}
          </div>
        ) : null}
      </div>
      )}
    </SideSheet>
  );
}
