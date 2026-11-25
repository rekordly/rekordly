"use client";

import { Buildings, Check } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { WorkspaceGate, type WorkspaceInfo } from "@/components/features/finance/shared";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { Page, PageHeader } from "@/components/ui/page";
import { BUSINESS_TYPES, businessTypeLabel, workspaceModulesKey } from "@/lib/workspace-modules";
import { financeApi } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

function WorkspaceProfile({ workspaceId, isBusiness }: WorkspaceInfo) {
  const queryClient = useQueryClient();
  const scope = useActiveWorkspace();
  const canManageSettings = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const profileQuery = useQuery({
    queryKey: ["settings-profile", workspaceId],
    queryFn: () => financeApi.getWorkspaceSettings(workspaceId),
  });

  // Profile form state (draft overrides until saved or profile reloads)
  const [nameDraft, setName] = useState<string | null>(null);
  const [timezoneDraft, setTimezone] = useState<string | null>(null);
  const [businessTypeDraft, setBusinessType] = useState<string | null>(null);
  const [countryDraft, setCountry] = useState<string | null>(null);
  const [phoneDraft, setPhone] = useState<string | null>(null);
  const [emailDraft, setEmail] = useState<string | null>(null);
  const [addressDraft, setAddress] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const w = profileQuery.data;
  const name = nameDraft ?? w?.name ?? "";
  const timezone = timezoneDraft ?? w?.timezone ?? "Africa/Lagos";
  const businessType = businessTypeDraft ?? w?.business_type ?? "";
  const country = countryDraft ?? w?.country ?? "NG";
  const phone = phoneDraft ?? w?.contact_phone ?? "";
  const email = emailDraft ?? w?.contact_email ?? "";
  const address = addressDraft ?? w?.address ?? "";

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSettings || !name.trim()) return;
    setSavingProfile(true);
    try {
      await financeApi.updateWorkspaceSettings(workspaceId, {
        name: name.trim(),
        timezone: timezone.trim() || "Africa/Lagos",
        business_type: businessType.trim(),
        country: country.trim(),
        contact_phone: phone.trim(),
        contact_email: email.trim(),
        address: address.trim(),
      });
      toast.success("Workspace profile saved");
      profileQuery.refetch();
      // A new business type changes which features start on.
      void queryClient.invalidateQueries({ queryKey: workspaceModulesKey(workspaceId) });
    } catch (err: unknown) {
      toast.danger(err instanceof Error ? err.message : "Failed to save workspace settings");
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <Page>
      <PageHeader title="Workspace profile" description={scope.active?.name} />
      {profileQuery.isError ? (
        <Alert status="error" description="Could not load workspace details." />
      ) : profileQuery.isPending ? (
        <p role="status" className="text-sm text-muted">Loading workspace details…</p>
      ) : (
        <form onSubmit={handleSaveProfile} className="max-w-3xl space-y-5 rounded-3xl border border-border/60 bg-surface p-6">
          <div className="flex items-center gap-2 border-b border-border/40 pb-3">
            <Buildings size={18} className="text-primary" />
            <h2 className="font-heading text-sm font-bold text-foreground">Workspace details</h2>
          </div>

          <fieldset disabled={!canManageSettings} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="workspace-name" className="text-xs font-semibold text-foreground">Workspace name</label>
              <input
                type="text"
                required
                id="workspace-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-11 px-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            {isBusiness ? (
              <AppSelect
                isDisabled={!canManageSettings}
                label="Business type"
                description="Sets the default features for this workspace."
                options={[
                  ...BUSINESS_TYPES.map((type) => ({ key: type.key, label: type.label })),
                  ...(businessType && !BUSINESS_TYPES.some((type) => type.key === businessType)
                    ? [{ key: businessType, label: businessTypeLabel(businessType) }]
                    : []),
                ]}
                selectedKey={businessType || undefined}
                onSelectionChange={(key) => setBusinessType(key)}
              />
            ) : null}
            <div className="space-y-1">
              <label htmlFor="workspace-country" className="text-xs font-semibold text-foreground">Country</label>
              <input
                type="text"
                id="workspace-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full h-11 px-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="workspace-timezone" className="text-xs font-semibold text-foreground">Timezone</label>
              <input
                type="text"
                id="workspace-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full h-11 px-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="workspace-phone" className="text-xs font-semibold text-foreground">Contact Phone</label>
              <input
                type="tel"
                id="workspace-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-11 px-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="workspace-email" className="text-xs font-semibold text-foreground">Contact Email</label>
              <input
                type="email"
                id="workspace-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-11 px-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor="workspace-address" className="text-xs font-semibold text-foreground">Business Address</label>
              <textarea
                rows={2}
                id="workspace-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full p-3 rounded-2xl border border-border bg-background text-sm text-foreground"
              />
            </div>
          </fieldset>

          <div className="flex justify-end">
            <AppButton type="submit" startContent={<Check size={16} />} label="Save changes" isLoading={savingProfile} isDisabled={!canManageSettings} />
          </div>
        </form>
      )}
    </Page>
  );
}

export default function SettingsPage() {
  return <WorkspaceGate>{(workspace) => <WorkspaceProfile key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
