"use client";

import { AddressBook, Buildings, PencilSimple } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { WorkspaceGate, type WorkspaceInfo } from "@/components/features/finance/shared";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppTextarea } from "@/components/ui/app-textarea";
import { CardSkeleton } from "@/components/ui/cards";
import { FormDrawer } from "@/components/ui/form-drawer";
import { FieldList, FieldRow, SettingsPage, SettingsPanel } from "@/components/ui/settings";
import { BUSINESS_TYPES, businessTypeLabel, workspaceModulesKey } from "@/lib/workspace-modules";
import { financeApi } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { WorkspaceProfileSettings } from "@/types/finance";

type Section = "details" | "contact";
type Draft = { name: string; business_type: string; country: string; timezone: string; contact_phone: string; contact_email: string; address: string };

const toDraft = (w: WorkspaceProfileSettings): Draft => ({
  name: w.name ?? "",
  business_type: w.business_type ?? "",
  country: w.country ?? "NG",
  timezone: w.timezone ?? "Africa/Lagos",
  contact_phone: w.contact_phone ?? "",
  contact_email: w.contact_email ?? "",
  address: w.address ?? "",
});

function WorkspaceGeneral({ workspaceId, isBusiness }: WorkspaceInfo) {
  const queryClient = useQueryClient();
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const profile = useQuery({ queryKey: ["settings-profile", workspaceId], queryFn: () => financeApi.getWorkspaceSettings(workspaceId) });
  const [editing, setEditing] = useState<Section | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const save = useMutation({
    mutationFn: (next: Draft) =>
      financeApi.updateWorkspaceSettings(workspaceId, {
        name: next.name.trim(),
        timezone: next.timezone.trim() || "Africa/Lagos",
        business_type: next.business_type.trim(),
        country: next.country.trim(),
        contact_phone: next.contact_phone.trim(),
        contact_email: next.contact_email.trim(),
        address: next.address.trim(),
      }),
    onSuccess: (workspace) => {
      toast.success("Saved");
      queryClient.setQueryData(["settings-profile", workspaceId], workspace);
      // A new business type changes which features start on.
      void queryClient.invalidateQueries({ queryKey: workspaceModulesKey(workspaceId) });
      setEditing(null);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Couldn't save"),
  });

  const open = (section: Section) => {
    if (!profile.data) return;
    setDraft(toDraft(profile.data));
    setEditing(section);
  };
  const set = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));
  const edit = (section: Section) =>
    canManage && profile.data ? <AppButton size="sm" variant="secondary" startContent={<PencilSimple size={15} />} label="Edit" onPress={() => open(section)} /> : undefined;

  const w = profile.data;
  const typeOptions = [
    ...BUSINESS_TYPES.map((type) => ({ key: type.key, label: type.label })),
    ...(draft?.business_type && !BUSINESS_TYPES.some((type) => type.key === draft.business_type) ? [{ key: draft.business_type, label: businessTypeLabel(draft.business_type) }] : []),
  ];

  return (
    <SettingsPage title="General" description="Your workspace's name, location and contact details.">
      {profile.isError ? <Alert status="error" description="Couldn't load workspace details." /> : null}
      {profile.isPending ? (
        <><CardSkeleton lines={5} /><CardSkeleton lines={4} /></>
      ) : w ? (
        <>
          <SettingsPanel icon={Buildings} title="Workspace details" action={edit("details")}>
            <FieldList>
              <FieldRow label="Name">{w.name}</FieldRow>
              <FieldRow label="Type">{isBusiness ? "Business" : "Personal"}</FieldRow>
              {isBusiness ? <FieldRow label="Business type">{w.business_type ? businessTypeLabel(w.business_type) : ""}</FieldRow> : null}
              <FieldRow label="Country">{w.country}</FieldRow>
              <FieldRow label="Timezone">{w.timezone}</FieldRow>
              <FieldRow label="Currency">{w.base_currency}</FieldRow>
            </FieldList>
          </SettingsPanel>

          <SettingsPanel icon={AddressBook} title="Contact details" action={edit("contact")}>
            <FieldList>
              <FieldRow label="Phone">{w.contact_phone}</FieldRow>
              <FieldRow label="Email">{w.contact_email}</FieldRow>
              <FieldRow label="Address">{w.address}</FieldRow>
            </FieldList>
          </SettingsPanel>
        </>
      ) : null}

      <FormDrawer
        isOpen={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
        title={editing === "contact" ? "Edit contact details" : "Edit workspace details"}
        submitLabel="Save"
        isSubmitting={save.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (draft?.name.trim()) save.mutate(draft);
        }}
      >
        {draft && editing === "details" ? (
          <div className="space-y-4">
            <AppInput label="Name" isRequired value={draft.name} onChange={(event) => set({ name: event.target.value })} autoFocus />
            {isBusiness ? (
              <AppSelect label="Business type" description="Sets which features start on." options={typeOptions}
                selectedKey={draft.business_type || undefined} onSelectionChange={(key) => set({ business_type: key })} />
            ) : null}
            <AppInput label="Country" placeholder="e.g. NG" value={draft.country} onChange={(event) => set({ country: event.target.value })} />
            <AppInput label="Timezone" placeholder="e.g. Africa/Lagos" value={draft.timezone} onChange={(event) => set({ timezone: event.target.value })} />
          </div>
        ) : null}
        {draft && editing === "contact" ? (
          <div className="space-y-4">
            <AppInput label="Phone" type="tel" placeholder="e.g. 0803 000 0000" value={draft.contact_phone} onChange={(event) => set({ contact_phone: event.target.value })} autoFocus />
            <AppInput label="Email" type="email" placeholder="e.g. hello@yourbusiness.com" value={draft.contact_email} onChange={(event) => set({ contact_email: event.target.value })} />
            <AppTextarea label="Address" rows={3} placeholder="Shown on invoices and receipts" value={draft.address} onChange={(event) => set({ address: event.target.value })} />
          </div>
        ) : null}
      </FormDrawer>
    </SettingsPage>
  );
}

export default function WorkspaceGeneralRoute() {
  return <WorkspaceGate>{(workspace) => <WorkspaceGeneral key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
