// One upgrade prompt for every plan limit (402 PLAN_FEATURE_LOCKED, 409
// PLAN_LIMIT_REACHED / SEAT_LIMIT_REACHED, FEATURE_NOT_INCLUDED).
//
// A global MutationCache handler shows the toast with an "Upgrade plan" action.
// Many screens also call toast.danger(error.message) in their own onError; the
// guard below drops that duplicate so the user sees one prompt, with the action.

import { toast } from "@heroui/react";

import { isPlanError, upgradePath } from "./errors";

let lastPlanMessage: { text: string; at: number } | null = null;
let installed = false;

export function showUpgradeToast(error: unknown, navigate: (path: string) => void) {
  if (!isPlanError(error)) return false;
  lastPlanMessage = { text: error.message, at: Date.now() };
  const path = upgradePath(error);
  toast.warning(error.message, {
    timeout: 8000,
    actionProps: { children: "Upgrade plan", onPress: () => navigate(path) },
  });
  return true;
}

/** Drop a plain danger toast that repeats a plan error we just showed with an action. */
export function installPlanToastGuard() {
  if (installed) return;
  installed = true;
  const danger = toast.danger;
  toast.danger = ((message: Parameters<typeof danger>[0], options?: Parameters<typeof danger>[1]) => {
    if (lastPlanMessage && typeof message === "string" && message === lastPlanMessage.text && Date.now() - lastPlanMessage.at < 3000) {
      return "";
    }
    return danger(message, options);
  }) as typeof danger;
}
