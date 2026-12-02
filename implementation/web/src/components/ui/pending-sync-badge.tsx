"use client";

// "Pending sync" chip: records saved offline that haven't reached Rekordly yet.

import { CloudArrowUp } from "@phosphor-icons/react";
import Link from "next/link";

import { usePendingSync } from "@/lib/use-pending-sync";
import type { OfflineCommandType } from "@/lib/sync-engine";

export function PendingSyncChip({ label = "Pending sync" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11.5px] font-semibold text-warning">
      <CloudArrowUp size={13} weight="bold" />{label}
    </span>
  );
}

/** Shows "N pending sync" for these commands, linking to the offline sync page; renders nothing when all are synced. */
export function PendingSyncBadge({ commands, noun }: { commands: readonly OfflineCommandType[]; noun: [string, string] }) {
  const pending = usePendingSync(commands);
  if (pending.length === 0) return null;
  return (
    <Link href="/sync" className="inline-flex" title="Saved offline. These sync automatically when you're back online.">
      <PendingSyncChip label={`${pending.length} ${pending.length === 1 ? noun[0] : noun[1]} pending sync`} />
    </Link>
  );
}
