"use client";

// Checkout drawer: total, how the customer paid (cash, transfer, card, other or
// split), cash given and the change due. The API checks and records it all.

import { Bank, CreditCard, DotsThreeCircle, Money, SplitHorizontal } from "@phosphor-icons/react";
import { useMemo, useState } from "react";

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
}: {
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
    const nonCash = usable.find((a) => a.account_type !== "cash");
    return String((nonCash ?? usable[0])?.id ?? cashAccountId);
  };
  const accountOptions = usable.map((a) => ({ key: String(a.id), label: a.name }));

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
    (editing.method === "cash" || accountOptions.some((account) => account.key === editing.accountId));

  const saveAllocation = () => {
    if (!validEdit || !editing) return;
    setRows((current) => current.some((row) => row.id === editing.id)
      ? current.map((row) => row.id === editing.id ? editing : row)
      : [...current, editing]);
    setEditing(null);
  };

  const canConfirm =
    mode === "split"
      ? !editing && rows.length > 0 && splitLeft <= BigInt(0) && splitNonCash <= totalMinor && rows.every((row) => row.method === "cash" || accountOptions.some((account) => account.key === row.accountId))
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

  return (
    <SideSheet
      isOpen={isOpen}
      onClose={() => { if (!isPending) onClose(); }}
      title="Confirm payment"
      width="max-w-[480px]"
      footer={<AppButton size="lg" className="w-full" label={`Confirm ${money(totalMinor)}`} isLoading={isPending} isDisabled={!canConfirm} onPress={confirm} />}
    >
      <div className="grid gap-4">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-secondary px-4 py-3">
          <p className="text-[13px] text-muted">Total</p>
          <p className="tabular text-[22px] font-bold tracking-[-0.02em]">{money(totalMinor)}</p>
        </div>

        <div>
          <p className="mb-2 text-[13px] font-semibold">Payment method</p>
          <div className="flex flex-wrap gap-1.5">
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
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
                    active ? "border-foreground bg-foreground text-background" : "border-border bg-surface hover:bg-surface-secondary"
                  }`}
                  aria-pressed={active}
                >
                  <Icon size={16} weight={active ? "fill" : "regular"} aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>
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
            <div className={`flex items-center justify-between rounded-2xl px-4 py-3 ${change > BigInt(0) ? "bg-warning-soft" : "bg-surface-secondary"}`}>
              <span className="text-[14px] font-semibold">{change < BigInt(0) ? "Still to pay" : "Change"}</span>
              <span className="tabular text-[20px] font-bold">{money(change < BigInt(0) ? -change : change)}</span>
            </div>
          </div>
        ) : null}

        {mode === "transfer" || mode === "card" || mode === "other" ? (
          <AppSelect label={`${PAYMENT_METHOD_LABELS[mode]} goes into`} options={accountOptions} selectedKey={chosenAccount} onSelectionChange={setAccountId} />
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
              <div className="grid grid-cols-2 gap-2">
                <AppSelect label="Method" options={MODES.filter(({ key }) => key !== "split").map(({ key, label }) => ({ key, label }))} selectedKey={editing.method}
                  onSelectionChange={(key) => {
                    const method = key as PosPaymentMethod;
                    setEditing({ ...editing, method, accountId: defaultFor(method) });
                  }} />
                <AppSelect label="Account" options={accountOptions} selectedKey={editing.accountId}
                  isDisabled={editing.method === "cash"} onSelectionChange={(accountId) => setEditing({ ...editing, accountId })} />
              </div>
              <MoneyInput label="Amount" value={editing.amount} onValueChange={(amount) => setEditing({ ...editing, amount })}
                currency={currency} exponent={exponent} placeholder="0.00" />
              <div className="flex justify-end gap-2">
                <AppButton label="Cancel" variant="ghost" onPress={() => setEditing(null)} />
                <AppButton label="Save payment" isDisabled={!validEdit} onPress={saveAllocation} />
              </div>
            </div>}
            <div className="flex items-center justify-between rounded-2xl bg-surface-secondary px-4 py-3">
              <span className="text-[14px] font-semibold">{splitLeft > BigInt(0) ? "Still to pay" : "Change"}</span>
              <span className="tabular text-[18px] font-bold">{money(splitLeft > BigInt(0) ? splitLeft : splitChange)}</span>
            </div>
            {splitNonCash > totalMinor ? <p className="text-[13px] text-danger">Only cash can be more than the total.</p> : null}
          </div>
        ) : null}
      </div>
    </SideSheet>
  );
}
