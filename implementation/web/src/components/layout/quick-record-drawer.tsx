"use client";

import { ArrowLeft, CaretRight } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";

import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyCaptureForm } from "@/components/features/money-capture-form";
import { useUIStore } from "@/stores/ui-store";

import type { AddAction } from "./navigation";
import { useNavigation } from "./use-navigation";

/**
 * The primary record flow is available from every protected screen.
 * "New record" opens on "What happened?": money tiles switch to the money form,
 * and the others open the page for that kind of record (a sale, a purchase).
 * Opening it is client state, so the current page and its filters do not change.
 */
export function QuickRecordDrawer() {
  const direction = useUIStore((state) => state.moneyRecordDirection);
  const open = useUIStore((state) => state.openMoneyRecord);
  const close = useUIStore((state) => state.closeMoneyRecord);
  const isOpen = direction !== null;
  const picking = direction === "pick";

  return (
    <FormDrawer
      isOpen={isOpen}
      onOpenChange={(next) => !next && close()}
      title={picking ? "What happened?" : "Add record"}
      description={picking ? "Pick the closest one. Each opens the right form." : "Record money in, money out, or a transfer without leaving this page."}
    >
      {picking ? (
        <RecordPicker onMoney={(next) => open(next)} onDone={close} />
      ) : (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => open("pick")}
            className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-muted hover:text-foreground"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            What happened?
          </button>
          <MoneyCaptureForm bare initialDirection={direction ?? "money_out"} onCreated={close} onCancel={close} />
        </div>
      )}
    </FormDrawer>
  );
}

function RecordPicker({ onMoney, onDone }: { onMoney: (direction: NonNullable<AddAction["direction"]>) => void; onDone: () => void }) {
  const router = useRouter();
  const { addActions } = useNavigation();

  const choose = (action: AddAction) => {
    if (action.direction) {
      onMoney(action.direction);
      return;
    }
    if (action.href) {
      onDone();
      router.push(action.href);
    }
  };

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {addActions.map((action) => {
        const Icon = action.icon;
        return (
          <li key={action.key}>
            <button
              type="button"
              onClick={() => choose(action)}
              className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-secondary"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{action.label}</span>
                <span className="block truncate text-[12.5px] text-muted">{action.description}</span>
              </span>
              <CaretRight size={14} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
