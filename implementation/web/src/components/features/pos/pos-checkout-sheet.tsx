"use client";

// Checkout drawer: total, how the customer paid (cash, transfer, card, other or
// split), cash given and the change due. The API checks and records it all.

import { Bank, CreditCard, DotsThreeCircle, Money, Plus, SplitHorizontal, Trash } from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatMinorAmount } from "@/lib/money";
import { majorToMinor, minorToMajor, PAYMENT_METHOD_LABELS, type PosPaymentMethod, type PosSaleBody } from "@/lib/pos";
import type { MoneyAccount } from "@/types/finance";

type Mode = PosPaymentMethod | "split";

interface SplitRow {
  id: number;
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

  const chosenAccount = accountId || defaultFor(mode === "split" ? "transfer" : mode);
  const tenderedMinor = tendered ? majorToMinor(tendered, exponent) : totalMinor;
  const change = tenderedMinor - totalMinor;

  const splitRows: SplitRow[] = rows.length > 0 ? rows : [
    { id: 1, method: "cash", accountId: defaultFor("cash"), amount: "" },
    { id: 2, method: "transfer", accountId: defaultFor("transfer"), amount: "" },
  ];
  const splitSum = splitRows.reduce((sum, r) => sum + majorToMinor(r.amount, exponent), BigInt(0));
  const splitNonCash = splitRows.filter((r) => r.method !== "cash").reduce((sum, r) => sum + majorToMinor(r.amount, exponent), BigInt(0));
  const splitLeft = totalMinor - splitSum;
  const splitChange = splitSum > totalMinor ? splitSum - totalMinor : BigInt(0);
  const updateRow = (id: number, patch: Partial<SplitRow>) => setRows(splitRows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const canConfirm =
    mode === "split"
      ? splitLeft <= BigInt(0) && splitNonCash <= totalMinor && splitRows.every((r) => r.accountId && majorToMinor(r.amount, exponent) > BigInt(0))
      : mode === "cash"
        ? tenderedMinor >= totalMinor
        : Boolean(chosenAccount);

  const confirm = () => {
    if (mode === "split") {
      const cashGiven = splitRows.filter((r) => r.method === "cash").reduce((sum, r) => sum + majorToMinor(r.amount, exponent), BigInt(0));
      onConfirm(
        splitRows.map((r) => ({ method: r.method, money_account_id: r.method === "cash" ? cashAccountId : Number(r.accountId), amount: r.amount })),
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
            {splitRows.map((row) => (
              <div key={row.id} className="grid gap-2 rounded-2xl border border-border p-3">
                <div className="grid grid-cols-2 gap-2">
                  <AppSelect
                    aria-label="Method"
                    size="sm"
                    options={(["cash", "transfer", "card", "other"] as const).map((m) => ({ key: m, label: PAYMENT_METHOD_LABELS[m] }))}
                    selectedKey={row.method}
                    onSelectionChange={(key) => updateRow(row.id, { method: key as PosPaymentMethod, accountId: defaultFor(key as PosPaymentMethod) })}
                  />
                  {/* Cash always goes into the till's cash account, so its account is fixed. */}
                  <AppSelect
                    aria-label="Account"
                    size="sm"
                    options={accountOptions}
                    selectedKey={row.method === "cash" ? String(cashAccountId) : row.accountId}
                    isDisabled={row.method === "cash"}
                    onSelectionChange={(key) => updateRow(row.id, { accountId: key })}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <MoneyInput aria-label="Amount" size="sm" containerClassName="flex-1" value={row.amount} onValueChange={(v) => updateRow(row.id, { amount: v })} currency={currency} exponent={exponent} placeholder={splitLeft > BigInt(0) ? minorToMajor(splitLeft, exponent) : "0.00"} />
                  {splitRows.length > 1 ? (
                    <button type="button" aria-label="Remove payment" onClick={() => setRows(splitRows.filter((r) => r.id !== row.id))} className="grid size-9 cursor-pointer place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger">
                      <Trash size={16} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            {splitRows.length < 6 ? (
              <AppButton variant="ghost" startContent={<Plus />} label="Add payment" onPress={() => setRows([...splitRows, { id: Date.now(), method: "transfer", accountId: defaultFor("transfer"), amount: splitLeft > BigInt(0) ? minorToMajor(splitLeft, exponent) : "" }])} />
            ) : null}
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
