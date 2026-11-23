"use client";

import { PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { AppButton } from "./app-button";

export function PaymentAllocationList({ rows, onEdit, onRemove, onAdd, addLabel = "Add payment" }: {
  rows: { id: string; label: string; detail?: string; amount: string }[];
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd?: () => void;
  addLabel?: string;
}) {
  return <div className="grid gap-2">
    {rows.length > 0 && <ul className="divide-y divide-separator rounded-xl border border-border bg-surface">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center gap-2 px-3 py-2">
          <button type="button" aria-label={`Edit ${row.label} payment`} onClick={() => onEdit(row.id)}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left hover:text-primary">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{row.label}</span>
              {row.detail && <span className="block truncate text-xs text-muted">{row.detail}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular">
              {row.amount}
              <PencilSimple size={14} className="text-muted" aria-hidden="true" />
            </span>
          </button>
          <button type="button" aria-label={`Remove ${row.label} payment`} onClick={() => onRemove(row.id)}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger">
            <Trash size={15} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>}
    {onAdd && <AppButton variant="secondary" startContent={<Plus size={15} />} label={addLabel} onPress={onAdd} />}
  </div>;
}
