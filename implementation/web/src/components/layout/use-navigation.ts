"use client";

import { useMemo } from "react";

import { useWorkspaceModules } from "@/lib/workspace-modules";
import {
  hasWorkspacePermission,
  useActiveWorkspace,
} from "@/stores/workspace-store";

import { accountLinksFor, addActionsFor, navigationFor, settingsNavigationFor } from "./navigation";

/** Navigation and add actions for the workspace in view, filtered by its permissions and switched-on features. */
export function useNavigation() {
  const scope = useActiveWorkspace();
  const workspaceId = scope.mode === "all" ? null : scope.active?.id ?? null;
  const { query, isOn } = useWorkspaceModules(workspaceId);
  const modules = query.data;
  return useMemo(
    () => {
      const can = (permission: string) => hasWorkspacePermission(scope, permission);
      return {
        scope,
        groups: navigationFor(scope.mode, can, isOn),
        addActions: addActionsFor(scope.mode, can, isOn),
        accountLinks: accountLinksFor(can),
      };
    },
    // isOn changes with the loaded modules.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, modules],
  );
}

/** The grouped menu inside Settings for the workspace in view. */
export function useSettingsNavigation() {
  const scope = useActiveWorkspace();
  return useMemo(() => {
    const mode = scope.mode === "all" ? "personal" : scope.mode;
    return settingsNavigationFor(mode, (permission: string) => hasWorkspacePermission(scope, permission));
  }, [scope]);
}
