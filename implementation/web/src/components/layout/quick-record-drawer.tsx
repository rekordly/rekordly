"use client";

import { CaretRight, MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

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
  // Already in the AI chat: offer only the manual forms.
  const onCapture = usePathname() === "/capture";

  return (
    <FormDrawer isOpen={isOpen} onOpenChange={(next) => !next && close()} title="What happened?" description="Pick the closest one.">
      {isOpen ? <RecordPicker onChoose={close} exclude={onCapture ? ["capture"] : []} /> : null}
    </FormDrawer>
  );
}

/** The list of record types, used by the drawer and the /transactions/new page. */
export function RecordPicker({ onChoose, exclude = [] }: { onChoose?: () => void; exclude?: string[] }) {
  const { addActions } = useNavigation();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const actions = addActions.filter((action) => action.href && !exclude.includes(action.key)
    && (!query || `${action.label} ${action.description}`.toLowerCase().includes(query)));

  return (
    <div className="space-y-3">
      <label className="field-shell flex h-11 items-center gap-2 px-3.5">
        <MagnifyingGlass size={16} className="shrink-0 text-muted" aria-hidden="true" />
        <input
          autoFocus
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search: expense, sale, salary…"
          aria-label="Search record types"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-field-placeholder"
        />
      </label>
      {actions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13px] text-muted">Nothing matches “{search}”.</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {actions.map((action) => {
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
      )}
    </div>
  );
}
