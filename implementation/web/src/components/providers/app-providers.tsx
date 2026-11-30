"use client";

import { Toast, toast } from "@heroui/react";
import { IconContext } from "@phosphor-icons/react";
import { MutationCache, QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ThemeProvider } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";

import { SessionLifecycle } from "@/components/providers/session-provider";
import { ApiClientError } from "@/lib/errors";
import { installPlanToastGuard, showUpgradeToast } from "@/lib/plan-upgrade";
import {
  computeBackoffMs, offlineCommandsQueryKey, runSingleLeaderSync, selectReadyOfflineCommands,
  watchWorkspaceChanges, workspaceChangeMatchesQuery,
} from "@/lib/sync-engine";
import { useAuthStore } from "@/stores/auth-store";
import { useActiveWorkspace } from "@/stores/workspace-store";

installPlanToastGuard();

function shouldRetry(failureCount: number, error: unknown) {
  // Retrying these cannot help: the answer depends on who is asking.
  if (error instanceof ApiClientError && [401, 403, 404].includes(error.status ?? 0)) {
    return false;
  }
  return failureCount < 1;
}

function WorkspaceSyncLifecycle() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.status === "authenticated" ? state.user?.id : undefined);
  const { workspaceId } = useActiveWorkspace();

  useEffect(() => {
    if (!userId || !workspaceId) return;
    const stopWatching = watchWorkspaceChanges(userId, workspaceId, (types) => {
      void queryClient.invalidateQueries({
        predicate: (query) => workspaceChangeMatchesQuery(workspaceId, types, query.queryKey),
      });
    });
    const key = offlineCommandsQueryKey(userId, workspaceId);
    let work: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    function stopWork() {
      work?.abort();
      work = undefined;
      clearTimeout(retry);
    }

    function flushQueue() {
      if (work || !navigator.onLine || document.visibilityState !== "visible") return;
      clearTimeout(retry);
      const controller = new AbortController();
      work = controller;
      void runSingleLeaderSync(userId!, workspaceId!, controller.signal).then((commands) => {
        if (controller.signal.aborted) return;
        failures = 0;
        queryClient.setQueryData(key, commands);
        const next = selectReadyOfflineCommands(commands, Infinity).map((cmd) => Date.parse(cmd.next_attempt_at ?? "") || 0);
        if (next.length) retry = setTimeout(flushQueue, Math.max(2_000, Math.min(...next) - Date.now()));
      }).catch((error: unknown) => {
        if (controller.signal.aborted || !shouldRetry(0, error)) return;
        retry = setTimeout(flushQueue, computeBackoffMs(failures++));
      }).finally(() => { if (work === controller) work = undefined; });
    }

    function visibilityChanged() {
      if (document.visibilityState === "visible") flushQueue();
      else stopWork();
    }

    function offline() {
      stopWork();
      toast.warning("AI Chat, payment verification, billing checkout, and courier rates require an internet connection.");
    }

    function queueChanged() {
      void queryClient.invalidateQueries({ queryKey: key });
      flushQueue();
    }

    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("online", flushQueue);
    window.addEventListener("offline", offline);
    window.addEventListener("pagehide", stopWork);
    window.addEventListener("pageshow", visibilityChanged);
    window.addEventListener("rekordly:offline-queued", queueChanged);
    flushQueue();
    return () => {
      stopWatching();
      stopWork();
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("online", flushQueue);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pagehide", stopWork);
      window.removeEventListener("pageshow", visibilityChanged);
      window.removeEventListener("rekordly:offline-queued", queueChanged);
    };
  }, [queryClient, userId, workspaceId]);

  return null;
}

export function AppProviders({ children }: Readonly<{ children: ReactNode }>) {
  const router = useRouter();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // Any write that hits a plan limit gets one toast with an "Upgrade plan" action.
        mutationCache: new MutationCache({ onError: (error) => { showUpgradeToast(error, (path) => router.push(path)); } }),
        defaultOptions: {
          queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        {/* Phosphor duotone is the default icon style across the app. */}
        <IconContext.Provider value={{ weight: "duotone", size: 20, color: "currentColor" }}>
          <SessionLifecycle />
          <WorkspaceSyncLifecycle />
          {children}
          <Toast.Provider placement="top end" />
        </IconContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
