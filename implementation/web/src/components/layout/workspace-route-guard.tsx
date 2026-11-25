"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import { accountLinksFor, activeHrefFor, addActionsFor, navigationFor } from "./navigation";

const WORKSPACE_ROUTE_PARENTS: Record<string, string> = {
  "/documents": "/invoices",
  "/suppliers": "/bills",
  "/split-payments": "/payments",
};
const SHARED_ROUTES = new Set(["/support", "/privacy", "/sync", "/settings/entitlements"]);

export function WorkspaceRouteGuard() {
  const scope = useActiveWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const { query, isOn } = useWorkspaceModules(scope.mode === "all" ? null : scope.workspaceId);
  const workspace = scope.mode === "all" ? "all" : scope.workspaceId;
  const previous = useRef(workspace);
  const switchPath = useRef<string | null>(null);

  useEffect(() => {
    if (previous.current !== workspace) {
      switchPath.current = previous.current === null ? null : pathname;
      previous.current = workspace;
    }
    const path = switchPath.current;
    if (!path) return;
    if (path !== pathname) {
      switchPath.current = null;
      return;
    }

    const can = (permission: string) => hasWorkspacePermission(scope, permission);
    const root = `/${path.split("/")[1]}`;
    const menuPath = WORKSPACE_ROUTE_PARENTS[root] ?? path;
    const hasRoute = (moduleEnabled: typeof isOn) =>
      SHARED_ROUTES.has(path) ||
      Boolean(activeHrefFor(navigationFor(scope.mode, can, moduleEnabled), menuPath)) ||
      accountLinksFor(can).some(({ href }) => path === href || path.startsWith(`${href}/`)) ||
      addActionsFor(scope.mode, can, moduleEnabled).some(({ href }) => href?.split("?")[0] === path);
    const recordDetail = /\/\d+(?:\/|$)/.test(path);
    const available = !recordDetail && hasRoute(() => true);
    if (available && workspace !== "all" && query.isPending) return;
    switchPath.current = null;
    if (!available || !hasRoute(isOn)) router.replace("/dashboard");
  }, [workspace, pathname, scope, query.isPending, isOn, router]);

  return null;
}
