"use client";

import { Plus, Trash } from "@phosphor-icons/react";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { majorToMinorBigInt } from "@/lib/documents-editor";
import type { PayItem } from "@/lib/people";

export function sumPayItems(items: PayItem[], kind: PayItem["kind"], exponent = 2) {
  return items.reduce((sum, item) => item.kind === kind ? sum + majorToMinorBigInt(item.amount, exponent) : sum, BigInt(0));
}

export function PayItemsFields({ currency, items, onChange }: {
  currency: string;
  items: PayItem[];
  onChange: (items: PayItem[]) => void;
}) {
  const update = (index: number, patch: Partial<PayItem>) =>
    onChange(items.map((item, i) => i === index ? { ...item, ...patch } : item));

  return (
    <div className="space-y-3">
      {items.map((item, index) => (
        <div key={index} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <AppInput label="Pay item" value={item.name} placeholder="e.g. Transport allowance"
            onChange={(e) => update(index, { name: e.target.value })} />
          <AppSelect label="Type" selectedKey={item.kind}
            options={[{ key: "earning", label: "Earning" }, { key: "deduction", label: "Deduction" }]}
            onSelectionChange={(key) => update(index, { kind: key === "deduction" ? "deduction" : "earning" })} />
          <MoneyInput label="Amount" currency={currency} value={item.amount} onValueChange={(amount) => update(index, { amount })} />
          <AppButton variant="ghost" label="Remove" startContent={<Trash />} onPress={() => onChange(items.filter((_, i) => i !== index))} />
        </div>
      ))}
      <AppButton variant="secondary" label="Add earning or deduction" startContent={<Plus />}
        onPress={() => onChange([...items, { name: "", kind: "earning", amount: "" }])} />
    </div>
  );
}

export function PAYEField({ currency, enabled, amount, onToggle, onAmountChange }: {
  currency: string;
  enabled: boolean;
  amount: string;
  onToggle: (enabled: boolean) => void;
  onAmountChange: (amount: string) => void;
}) {
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
        Withhold PAYE
      </label>
      {enabled && <MoneyInput label="PAYE amount" currency={currency} value={amount} onValueChange={onAmountChange} />}
    </div>
  );
}
