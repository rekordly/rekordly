"use client";

import { CaretRight } from "@phosphor-icons/react";
import Link from "next/link";

import { FormDrawer } from "@/components/ui/form-drawer";
import { useUIStore } from "@/stores/ui-store";

import { useNavigation } from "./use-navigation";

/**
 * "What happened?" from anywhere in the app. Each choice opens its own page
 * (/expenses/new, /sales/new, /capture…); recording itself never happens in
 * this drawer, so every record type keeps one staged form.
 */
export function QuickRecordDrawer() {
  const isOpen = useUIStore((state) => state.isRecordPickerOpen);
  const close = useUIStore((state) => state.closeRecordPicker);

  return (
    <FormDrawer isOpen={isOpen} onOpenChange={(next) => !next && close()} title="What happened?" description="Pick the closest one.">
      <RecordPicker onChoose={close} />
    </FormDrawer>
  );
}

/** The list of record types, used by the drawer and the /transactions/new page. */
export function RecordPicker({ onChoose, exclude = [] }: { onChoose?: () => void; exclude?: string[] }) {
  const { addActions } = useNavigation();

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
      {addActions.filter((action) => action.href && !exclude.includes(action.key)).map((action) => {
        const Icon = action.icon;
        return (
          <li key={action.key}>
            <Link
              href={action.href!}
              onClick={onChoose}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-secondary"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{action.label}</span>
                <span className="block truncate text-[12.5px] text-muted">{action.description}</span>
              </span>
              <CaretRight size={14} className="shrink-0 text-muted" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
