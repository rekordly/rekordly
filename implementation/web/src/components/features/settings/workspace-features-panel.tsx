"use client";

// Settings → Features: your plan decides which features you can use; here you
// hide the ones you don't need so the menu stays short. Features your plan
// doesn't include show a lock and an Upgrade link.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AppSwitch } from "@/components/ui/app-switch";
import { LockSimple, SquaresFour } from "@phosphor-icons/react";

import { CardSkeleton } from "@/components/ui/cards";
import { SettingsPanel } from "@/components/ui/settings";
import { billingApi, billingKeys } from "@/lib/billing";
import { moduleAllowed } from "@/lib/plan-features";
import { ErrorOrUpgrade } from "@/components/ui/upgrade-alert";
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
  const subjectQ = useQuery({ queryKey: billingKeys.workspaceSubject(workspaceId), queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId) });
  const subjectId = subjectQ.data?.subject.id;
  const planQ = useQuery({ queryKey: billingKeys.subscription(subjectId ?? 0), queryFn: () => billingApi.getSubscription(subjectId!), enabled: Boolean(subjectId) });
  const planFeatures = planQ.data?.features;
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
      title={data.kind === "business" ? `Features · ${businessTypeLabel(data.business_type)}` : "Features"}
    >
      {save.isError ? <ErrorOrUpgrade error={save.error} /> : null}
      {!canManage ? <Alert status="info" description="Only admins can change features." /> : null}
      <ul className="divide-y divide-separator border-t border-separator">
        {data.modules.map((feature) => {
          const text = MODULE_TEXT[feature.key] ?? { label: feature.key, description: "" };
          // The modules API is authoritative; the plan snapshot is a fallback while it loads.
          const allowed = feature.allowed ?? moduleAllowed(planFeatures, feature.key);
          return (
            <li key={feature.key} className="flex items-center gap-4 py-3">
              <div className="min-w-0 flex-1">
                <p className={`flex items-center gap-1.5 text-[14px] font-medium ${allowed ? "" : "text-muted"}`}>
                  {allowed ? null : <LockSimple size={13} aria-hidden="true" />}
                  {text.label}
                </p>
                <p className="mt-0.5 truncate text-[12.5px] text-muted">{text.description}</p>
              </div>
              {allowed ? (
                <AppSwitch
                  aria-label={`${text.label} ${feature.enabled ? "on" : "off"}`}
                  isSelected={feature.enabled}
                  isDisabled={!canManage || save.isPending}
                  onChange={(enabled) => save.mutate({ key: feature.key, enabled })}
                />
              ) : (
                <Link href="/plans" className="shrink-0 rounded-full bg-primary-soft px-3 py-1 text-[12px] font-semibold text-primary hover:bg-primary-soft/70">Upgrade</Link>
              )}
            </li>
          );
        })}
      </ul>
    </SettingsPanel>
  );
}
