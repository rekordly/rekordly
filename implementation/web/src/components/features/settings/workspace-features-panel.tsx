"use client";

// Settings → Features: switch features on or off for this workspace. The
// business type decides which start on; a switch that differs from it is
// marked "Changed", and "Use default" puts it back.

import { toast } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Alert } from "@/components/ui/alert";
import { AppSwitch } from "@/components/ui/app-switch";
import { DashboardCard } from "@/components/ui/dashboard-card";
import {
  businessTypeLabel,
  MODULE_TEXT,
  useWorkspaceModules,
  workspaceModulesApi,
  workspaceModulesKey,
  type ModuleKey,
} from "@/lib/workspace-modules";

export function WorkspaceFeaturesPanel({ workspaceId, canManage }: { workspaceId: number; canManage: boolean }) {
  const queryClient = useQueryClient();
  const { query } = useWorkspaceModules(workspaceId);
  const save = useMutation({
    mutationFn: ({ key, enabled }: { key: ModuleKey; enabled: boolean }) => workspaceModulesApi.set(workspaceId, key, enabled),
    onSuccess: (data) => queryClient.setQueryData(workspaceModulesKey(workspaceId), data),
    onError: (error: Error) => toast.danger(error.message),
  });

  if (query.isPending) return <DashboardCard><p className="text-sm text-muted">Loading features…</p></DashboardCard>;
  if (query.isError || !query.data) {
    return <Alert status="error" title="Could not load features" description={query.error?.message ?? "Try again in a moment."} />;
  }
  const data = query.data;

  return (
    <DashboardCard className="gap-4">
      <div>
        <h2 className="font-heading text-sm font-bold text-foreground">Features</h2>
        <p className="mt-1 text-[13px] text-muted">
          {data.kind === "business"
            ? `Turn on only what your business uses. ${businessTypeLabel(data.business_type)} starts with the ones marked default. Sales, invoices, customers, records and reports are always on.`
            : "Turn on only what you use. Records, accounts and reports are always on."}
        </p>
      </div>
      {!canManage ? <Alert status="info" description="Only people who can manage workspace settings can change features." /> : null}
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {data.modules.map((feature) => {
          const text = MODULE_TEXT[feature.key] ?? { label: feature.key, description: "" };
          const busy = save.isPending && save.variables?.key === feature.key;
          return (
            <li key={feature.key} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                  {text.label}
                  {feature.custom ? (
                    <button
                      type="button"
                      disabled={!canManage || busy}
                      onClick={() => save.mutate({ key: feature.key, enabled: feature.default })}
                      className="cursor-pointer rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-muted hover:text-foreground disabled:cursor-default"
                      title="Go back to what your business type gives"
                    >
                      Changed · use default
                    </button>
                  ) : feature.default ? (
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">Default</span>
                  ) : null}
                </p>
                <p className="text-[12.5px] text-muted">{text.description}</p>
              </div>
              <AppSwitch
                aria-label={`${text.label} ${feature.enabled ? "on" : "off"}`}
                isSelected={feature.enabled}
                isDisabled={!canManage || busy}
                onChange={(enabled) => save.mutate({ key: feature.key, enabled })}
              />
            </li>
          );
        })}
      </ul>
    </DashboardCard>
  );
}
