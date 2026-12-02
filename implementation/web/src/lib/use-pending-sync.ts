"use client";

// Offline commands of the given types that haven't been confirmed yet, for the
// active user and workspace. Updates when something is queued or synced.

import { useQuery } from "@tanstack/react-query";

import { buildPartitionKey, listPartitionCommands, type QueuedCommandRecord } from "./offline-db";
import { offlineCommandsQueryKey, type OfflineCommandType } from "./sync-engine";
import { useAuthStore } from "@/stores/auth-store";
import { useActiveWorkspace } from "@/stores/workspace-store";

const PENDING: ReadonlySet<QueuedCommandRecord["state"]> = new Set(["queued", "syncing", "dependency_blocked"]);

export function usePendingSync(commands: readonly OfflineCommandType[]): QueuedCommandRecord[] {
  const userId = useAuthStore((state) => state.user?.id);
  const { workspaceId } = useActiveWorkspace();
  const query = useQuery({
    queryKey: offlineCommandsQueryKey(userId ?? 0, workspaceId ?? 0),
    queryFn: () => listPartitionCommands(buildPartitionKey(userId!, workspaceId!)),
    enabled: Boolean(userId && workspaceId) && typeof indexedDB !== "undefined",
    staleTime: 5_000,
  });
  return (query.data ?? []).filter((command) => PENDING.has(command.state) && commands.includes(command.command_type as OfflineCommandType));
}
