"use client";

import { PencilSimple } from "@phosphor-icons/react";
import { useState } from "react";
import { AppSwitch } from "@/components/ui/app-switch";
import { ListAddRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { majorToMinorBigInt } from "@/lib/documents-editor";
import { formatMinorAmount } from "@/lib/money";
import type { PayItem } from "@/lib/people";

import { PayBreakdownSheet } from "./pay-breakdown-sheet";

export function sumPayItems(items: PayItem[], kind: PayItem["kind"], exponent = 2) {
  return items.reduce((sum, item) => item.kind === kind ? sum + majorToMinorBigInt(item.amount, exponent) : sum, BigInt(0));
}

/** Earnings and deductions on a form: a short list, or an empty state, that opens the pay drawer. */
export function PayItemsFields({ currency, items, onChange, exponent = 2 }: {
  currency: string;
  items: PayItem[];
  onChange: (items: PayItem[]) => void;
  exponent?: number;
}) {
  const [open, setOpen] = useState(false);
  const money = (amount: string) => formatMinorAmount(majorToMinorBigInt(amount, exponent).toString(), currency, exponent);
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-medium">Earnings and deductions</p>
      {items.length ? (
        <button type="button" onClick={() => setOpen(true)} className="w-full cursor-pointer overflow-hidden rounded-xl border border-border text-left transition-colors hover:bg-surface-secondary">
          <ul className="divide-y divide-separator">
            {items.map((item, index) => (
              <li key={index} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[14px]">
                <span className="truncate font-medium">{item.name || "Untitled"}</span>
                <span className={`shrink-0 font-semibold tabular ${item.kind === "deduction" ? "text-danger" : ""}`}>{item.kind === "deduction" ? "−" : "+"}{money(item.amount)}</span>
              </li>
            ))}
          </ul>
          <span className="flex items-center gap-1.5 border-t border-separator px-3.5 py-2 text-[13px] font-semibold text-primary"><PencilSimple size={14} aria-hidden="true" /> Edit</span>
        </button>
      ) : (
        <ListAddRow label="Add earning or deduction" onPress={() => setOpen(true)} />
      )}
      {open ? (
        <PayBreakdownSheet
          isOpen
          showBase={false}
          onClose={() => setOpen(false)}
          title="Earnings and deductions"
          currency={currency}
          exponent={exponent}
          saveLabel="Done"
          initial={{ base: "0", fixed: [], items }}
          onSave={(pay) => { onChange(pay.items); setOpen(false); }}
        />
      ) : null}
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
      <AppSwitch isSelected={enabled} onChange={onToggle} label="Withhold PAYE" />
      {enabled && <MoneyInput label="PAYE amount" currency={currency} value={amount} onValueChange={onAmountChange} />}
    </div>
  );
}
