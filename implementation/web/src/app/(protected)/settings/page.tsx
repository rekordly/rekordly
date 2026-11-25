"use client";

import { Check } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { WorkspaceGate, type WorkspaceInfo } from "@/components/features/finance/shared";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { SettingsBody, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "@/components/ui/settings";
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

  const field = (id: string, label: string, value: string, set: (v: string) => void, type = "text") => (
    <AppInput id={id} label={label} type={type} value={value} onChange={(event) => set(event.target.value)} isDisabled={!canManageSettings} />
  );

  return (
    <SettingsPage
      title="General"
      description="Your workspace's name, location and contact details."
      actions={canManageSettings && profileQuery.data ? (
        <AppButton type="submit" form="workspace-profile" startContent={<Check size={16} />} label="Save changes" isLoading={savingProfile} />
      ) : undefined}
    >
      {!canManageSettings ? <Alert status="info" description="Only people who can manage settings can change these details." /> : null}
      {profileQuery.isError ? (
        <Alert status="error" description="Could not load workspace details." />
      ) : profileQuery.isPending ? (
        <div role="status" aria-label="Loading workspace details" className="h-64 animate-pulse rounded-2xl bg-surface-secondary" />
      ) : (
        <form id="workspace-profile" onSubmit={handleSaveProfile} className="space-y-8">
          <SettingsSection title="Workspace">
            <SettingsCard>
              <SettingsBody className="grid gap-4 sm:grid-cols-2">
                <AppInput id="workspace-name" label="Workspace name" isRequired value={name} onChange={(event) => setName(event.target.value)} isDisabled={!canManageSettings} />
                {isBusiness ? (
                  <AppSelect
                    isDisabled={!canManageSettings}
                    label="Business type"
                    description="Sets which features start on."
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
                {field("workspace-country", "Country", country, setCountry)}
                {field("workspace-timezone", "Timezone", timezone, setTimezone)}
              </SettingsBody>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title="Contact details" description="Shown on invoices, receipts and your store.">
            <SettingsCard>
              <SettingsBody className="grid gap-4 sm:grid-cols-2">
                {field("workspace-phone", "Phone", phone, setPhone, "tel")}
                {field("workspace-email", "Email", email, setEmail, "email")}
                <div className="sm:col-span-2">
                  <AppTextarea id="workspace-address" label="Address" rows={2} value={address} onChange={(event) => setAddress(event.target.value)} isDisabled={!canManageSettings} />
                </div>
              </SettingsBody>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title="Workspace info">
            <SettingsCard>
              <SettingsRow title="Type" description={isBusiness ? "Business workspace" : "Personal workspace"} />
              <SettingsRow title="Currency" description={w?.base_currency ?? "NGN"} />
            </SettingsCard>
          </SettingsSection>
        </form>
      )}
    </SettingsPage>
  );
}

export default function WorkspaceGeneralRoute() {
  return <WorkspaceGate>{(workspace) => <WorkspaceProfile key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
