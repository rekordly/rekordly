"use client";

// Settings → Features: switch features on or off for this workspace. The
// business type decides which start on; a switch that differs from it is
// marked "Changed", and "Use default" puts it back.

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Alert } from "@/components/ui/alert";
import { AppSwitch } from "@/components/ui/app-switch";
import { SquaresFour } from "@phosphor-icons/react";

import { CardSkeleton } from "@/components/ui/cards";
import { SettingsPanel } from "@/components/ui/settings";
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
  });

  if (query.isPending) return <CardSkeleton lines={6} />;
  if (query.isError || !query.data) {
    return <Alert status="error" title="Could not load features" description={query.error?.message ?? "Try again in a moment."} />;
  }
  const data = query.data;

  return (
    <SettingsPanel
      icon={SquaresFour}
      title={data.kind === "business" ? `Optional features · ${businessTypeLabel(data.business_type)}` : "Optional features"}
    >
      {save.isError ? <Alert status="error" description={save.error.message} /> : null}
      {!canManage ? <Alert status="info" description="Only people who can manage workspace settings can change features." /> : null}
      <ul className="divide-y divide-separator border-t border-separator">
        {data.modules.map((feature) => {
          const text = MODULE_TEXT[feature.key] ?? { label: feature.key, description: "" };
          return (
            <li key={feature.key} className="flex items-center gap-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                  {text.label}
                  {feature.custom ? (
                    <button
                      type="button"
                      disabled={!canManage || save.isPending}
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
                <p className="mt-0.5 text-[12.5px] text-muted">{text.description}</p>
              </div>
              <AppSwitch
                aria-label={`${text.label} ${feature.enabled ? "on" : "off"}`}
                isSelected={feature.enabled}
                isDisabled={!canManage || save.isPending}
                onChange={(enabled) => save.mutate({ key: feature.key, enabled })}
              />
            </li>
          );
        })}
      </ul>
    </SettingsPanel>
  );
}
