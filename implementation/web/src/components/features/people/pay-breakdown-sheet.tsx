"use client";

// One drawer for a person's pay, built like the item picker:
//   list  → base pay, earnings (+) and deductions (−); empty state with an Add button;
//           net pay pinned at the bottom with Cancel / Save.
//   form  → one row at a time (type, name, amount) with Back + Add/Update.
// Statutory amounts (PAYE, pension, NHF, bonus…) are rows too, so every figure
// that changes net pay is in the same list.

import { Coins, Minus, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { ListAddRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { majorToMinorBigInt } from "@/lib/documents-editor";
import { formatMinorAmount } from "@/lib/money";
import type { PayItem } from "@/lib/people";

/** A fixed pay field (PAYE, pension, NHF, bonus…) stored outside the free-form items. */
export interface FixedPayField {
  key: string;
  label: string;
  kind: PayItem["kind"];
  value: string;
}

export interface PayBreakdown {
  base: string;
  fixed: FixedPayField[];
  items: PayItem[];
}

type Row =
  | { type: "base" }
  | { type: "fixed"; key: string }
  | { type: "item"; index: number };

export function payTotals(value: PayBreakdown, exponent = 2) {
  const minor = (amount: string) => majorToMinorBigInt(amount, exponent);
  const lines = [...value.fixed.map((field) => ({ kind: field.kind, amount: field.value })), ...value.items];
  const earnings = lines.filter((line) => line.kind === "earning").reduce((sum, line) => sum + minor(line.amount), BigInt(0));
  const deductions = lines.filter((line) => line.kind === "deduction").reduce((sum, line) => sum + minor(line.amount), BigInt(0));
  const gross = minor(value.base) + earnings;
  return { gross, deductions, net: gross - deductions };
}

const isSet = (amount: string) => /[1-9]/.test(amount);

function RowForm({ value, row, currency, exponent, baseLabel, onSave, onRemove, onBack }: {
  value: PayBreakdown;
  row: Row | "new";
  currency: string;
  exponent: number;
  baseLabel: string;
  onSave: (next: PayBreakdown) => void;
  onRemove?: () => void;
  onBack: () => void;
}) {
  const fixedFree = value.fixed.filter((field) => !isSet(field.value));
  const start = row === "new"
    ? { type: "earning", name: "", amount: "" }
    : row.type === "base"
      ? { type: "base", name: baseLabel, amount: value.base }
      : row.type === "fixed"
        ? { type: row.key, name: value.fixed.find((field) => field.key === row.key)?.label ?? "", amount: value.fixed.find((field) => field.key === row.key)?.value ?? "" }
        : { type: value.items[row.index].kind, name: value.items[row.index].name, amount: value.items[row.index].amount };
  const [type, setType] = useState(start.type);
  const [name, setName] = useState(start.name);
  const [amount, setAmount] = useState(start.amount);
  const [error, setError] = useState("");
  const fixedType = value.fixed.find((field) => field.key === type);
  const named = type === "earning" || type === "deduction";

  const typeOptions = [
    { key: "earning", label: "Earning (adds to pay)" },
    { key: "deduction", label: "Deduction (comes off pay)" },
    ...(row === "new" ? fixedFree : []).map((field) => ({ key: field.key, label: field.label })),
  ];

  const save = () => {
    if (named && !name.trim()) return setError("Name this earning or deduction");
    if (!isSet(amount)) return setError("Enter an amount");
    let next: PayBreakdown = value;
    if (type === "base") next = { ...value, base: amount };
    else if (fixedType) next = { ...value, fixed: value.fixed.map((field) => (field.key === type ? { ...field, value: amount } : field)) };
    else {
      const item: PayItem = { name: name.trim(), kind: type === "deduction" ? "deduction" : "earning", amount };
      next = row !== "new" && row.type === "item"
        ? { ...value, items: value.items.map((existing, index) => (index === row.index ? item : existing)) }
        : { ...value, items: [...value.items, item] };
    }
    onSave(next);
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-4">
        {row === "new" ? (
          <AppSelect label="Type" options={typeOptions} selectedKey={type} onSelectionChange={(key) => { setType(key); setError(""); }} />
        ) : null}
        {named ? (
          <AppInput label="Name" isRequired autoFocus placeholder={type === "deduction" ? "e.g. Salary advance" : "e.g. Transport allowance"}
            value={name} onChange={(event) => { setName(event.target.value); setError(""); }} />
        ) : null}
        <MoneyInput label={named ? "Amount" : fixedType?.label ?? baseLabel} isRequired autoFocus={!named} currency={currency} exponent={exponent}
          placeholder="0.00" value={amount} onValueChange={(next) => { setAmount(next); setError(""); }} errorMessage={error || undefined} />
      </div>
      <div className="mt-6 space-y-2">
        <div className="flex gap-2">
          <AppButton variant="ghost" label="Back" className="flex-1" onPress={onBack} />
          <AppButton label={row === "new" ? "Add" : "Update"} className="flex-[2]" onPress={save} />
        </div>
        {onRemove ? <AppButton variant="danger-soft" startContent={<Trash />} label="Remove" className="w-full" onPress={onRemove} /> : null}
      </div>
    </div>
  );
}

export function PayBreakdownSheet({
  isOpen,
  onClose,
  title,
  initial,
  currency,
  exponent = 2,
  baseLabel = "Base pay",
  saveLabel = "Save",
  isSaving,
  onSave,
  readOnly = false,
  showBase = true,
  listTitle,
  children,
}: {
  /** A label above the rows, e.g. "Salary breakdown", so it's clear what the list adds up to. */
  listTitle?: string;
  /** Hide the base pay row when the form already has its own base pay field. */
  showBase?: boolean;
  isOpen: boolean;
  onClose: () => void;
  title: string;
  initial: PayBreakdown;
  currency: string;
  exponent?: number;
  baseLabel?: string;
  saveLabel?: string;
  isSaving?: boolean;
  onSave: (value: PayBreakdown) => void;
  readOnly?: boolean;
  /** Extra fields shown above the list (e.g. "Starts on", a note). */
  children?: ReactNode;
}) {
  const [value, setValue] = useState<PayBreakdown>(initial);
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const money = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const minor = (amount: string) => majorToMinorBigInt(amount, exponent);
  const totals = payTotals(value, exponent);

  const rows: { row: Row; label: string; kind: PayItem["kind"] | "base"; amount: string }[] = [
    ...(showBase ? [{ row: { type: "base" } as Row, label: baseLabel, kind: "base" as const, amount: value.base }] : []),
    ...value.fixed.filter((field) => isSet(field.value)).map((field) => ({ row: { type: "fixed", key: field.key } as Row, label: field.label, kind: field.kind, amount: field.value })),
    ...value.items.map((item, index) => ({ row: { type: "item", index } as Row, label: item.name || "Untitled", kind: item.kind, amount: item.amount })),
  ];
  const extras = rows.length - (showBase ? 1 : 0);

  const removeRow = (row: Row) => {
    if (row.type === "fixed") setValue({ ...value, fixed: value.fixed.map((field) => (field.key === row.key ? { ...field, value: "" } : field)) });
    if (row.type === "item") setValue({ ...value, items: value.items.filter((_, index) => index !== row.index) });
    setEditing(null);
  };

  return (
    <SideSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editing === "new" ? "Add earning or deduction" : editing ? "Edit" : title}
      onBack={editing ? () => setEditing(null) : undefined}
      footer={editing ? undefined : (
        <div className="w-full space-y-4">
          <dl className="space-y-1.5 text-[13px]">
            <div className="flex justify-between gap-3 text-muted"><dt>{showBase ? "Gross pay" : "Earnings"}</dt><dd className="tabular">{money(totals.gross)}</dd></div>
            <div className="flex justify-between gap-3 text-muted"><dt>Deductions</dt><dd className="tabular">−{money(totals.deductions)}</dd></div>
            <div className="flex items-baseline justify-between gap-3 border-t border-separator pt-2.5">
              <dt className="text-[15px] font-semibold">{showBase ? "Net pay" : "Net change"}</dt>
              <dd className={`tabular text-[24px] font-bold tracking-[-0.02em] ${totals.net < BigInt(0) ? "text-danger" : ""}`}>{money(totals.net)}</dd>
            </div>
          </dl>
          {readOnly ? (
            <AppButton variant="ghost" label="Close" className="w-full" onPress={onClose} />
          ) : (
            <div className="flex gap-2">
              <AppButton variant="ghost" label="Cancel" className="flex-1" onPress={onClose} />
              <AppButton label={saveLabel} className="flex-[2]" isLoading={isSaving} isDisabled={totals.net < BigInt(0)} onPress={() => onSave(value)} />
            </div>
          )}
        </div>
      )}
    >
      {editing ? (
        <RowForm
          key={JSON.stringify(editing)}
          value={value}
          row={editing}
          currency={currency}
          exponent={exponent}
          baseLabel={baseLabel}
          onBack={() => setEditing(null)}
          onRemove={editing !== "new" && editing.type !== "base" ? () => removeRow(editing) : undefined}
          onSave={(next) => { setValue(next); setEditing(null); }}
        />
      ) : (
        <div className="space-y-4">
          {children}
          {listTitle ? <p className="-mb-2.5 pt-1 text-[13px] font-medium">{listTitle}</p> : null}
          {rows.length ? <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">
            {rows.map(({ row, label, kind, amount }) => (
              <li key={JSON.stringify(row)}>
                <button type="button" disabled={readOnly} onClick={() => setEditing(row)}
                  className="flex w-full cursor-pointer items-center gap-3 bg-surface px-3.5 py-3 text-left transition-colors hover:bg-surface-secondary disabled:cursor-default disabled:hover:bg-surface">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${kind === "deduction" ? "bg-danger-soft text-danger" : kind === "earning" ? "bg-success-soft text-success" : "bg-surface-secondary text-foreground"}`}>
                    {kind === "deduction" ? <Minus size={14} weight="bold" aria-hidden="true" /> : kind === "earning" ? <Plus size={14} weight="bold" aria-hidden="true" /> : <Coins size={15} aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{label}</span>
                  <span className={`shrink-0 text-[14px] font-semibold tabular ${kind === "deduction" ? "text-danger" : ""}`}>
                    {kind === "deduction" ? "−" : kind === "earning" ? "+" : ""}{money(minor(amount))}
                  </span>
                  {!readOnly ? <PencilSimple size={15} className="shrink-0 text-muted" aria-hidden="true" /> : null}
                </button>
              </li>
            ))}
          </ul> : null}
          {extras === 0 ? null : null}
          {!readOnly ? <ListAddRow label="Add earning or deduction" onPress={() => setEditing("new")} /> : null}
        </div>
      )}
    </SideSheet>
  );
}
