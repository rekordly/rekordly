"use client";

// Online-first submit with an offline fallback. When the device is offline (or
// the request can't reach the server) and the workspace's offline manifest
// allows the command, the same payload is queued in IndexedDB and synced later
// by the sync engine. Otherwise the original error is shown.

import { toast } from "@heroui/react";

import type { QueuedCommandRecord } from "./offline-db";
import { enqueueOfflineCommand, isConnectivityError, type OfflineCommandType } from "./sync-engine";
import type { AuthorizedWorkspace } from "@/types/auth";

export const OFFLINE_SAVED_MESSAGE = "Saved offline — will sync automatically";

export type SubmitOutcome<T> = { queued: false; result: T } | { queued: true; record: QueuedCommandRecord };

export async function submitOrQueue<T>({
  userId, workspace, command, payload, online, notify = true, offlineBlocked,
}: {
  userId: number | null | undefined;
  workspace: AuthorizedWorkspace | null | undefined;
  command: OfflineCommandType;
  /** The exact body the online endpoint takes (the sync command accepts the same shape). */
  payload: Record<string, unknown>;
  online: () => Promise<T>;
  notify?: boolean;
  /** Why this particular record can't wait offline (it is then only sent online). */
  offlineBlocked?: string;
}): Promise<SubmitOutcome<T>> {
  const queue = async (cause?: unknown) => {
    if (offlineBlocked) throw new Error(offlineBlocked);
    if (!userId || !workspace) throw cause ?? new Error("You're offline. Connect to the internet and try again.");
    try {
      const record = await enqueueOfflineCommand({ userId, workspace, command, payload });
      if (notify) toast.success(OFFLINE_SAVED_MESSAGE);
      return { queued: true as const, record };
    } catch (queueError) {
      // Offline but not allowed to queue: explain why rather than showing a network error.
      throw queueError instanceof Error ? queueError : cause;
    }
  };

  if (typeof navigator !== "undefined" && navigator.onLine === false) return queue();
  try {
    return { queued: false, result: await online() };
  } catch (error) {
    if (isConnectivityError(error)) return queue(error);
    throw error;
  }
}
