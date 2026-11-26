"use client";

// "+ New business" from the workspace switcher. Creates another business you
// own (POST /api/v1/workspaces), refreshes your spaces and switches into it.
// When the plan's business limit is reached, it shows an upgrade prompt.

import { toast } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { sessionQueryKey } from "@/components/providers/session-provider";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { SideSheet } from "@/components/ui/side-sheet";
import { ErrorOrUpgrade } from "@/components/ui/upgrade-alert";
import { apiClient } from "@/lib/api";
import { sessionApi } from "@/lib/auth";
import { createIdempotencyKey } from "@/lib/utils";
import { BUSINESS_TYPES } from "@/lib/workspace-modules";
import { useAuthStore } from "@/stores/auth-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const CURRENCIES = ["NGN", "GHS", "KES", "ZAR", "USD", "GBP", "EUR"].map((code) => ({ key: code, label: code }));

interface CreatedWorkspace {
  workspace: { id: number; kind: string; name: string };
}

export function NewBusinessDrawer({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("general_business");
  const [currency, setCurrency] = useState("NGN");
  const [country, setCountry] = useState("NG");
  const [timezone, setTimezone] = useState("Africa/Lagos");
  const [key] = useState(() => createIdempotencyKey("new-business"));

  const create = useMutation({
    mutationFn: () => apiClient.post<Record<string, string>, CreatedWorkspace>(
      "/api/v1/workspaces",
      { name: name.trim(), business_type: businessType, base_currency: currency, country: country.trim().toUpperCase(), timezone: timezone.trim() },
      { headers: { "Idempotency-Key": key } },
    ),
    onSuccess: async ({ workspace }) => {
      const user = await sessionApi.getCurrentUser();
      queryClient.setQueryData(sessionQueryKey, user);
      useAuthStore.getState().setAuthenticated(user);
      useWorkspaceStore.getState().select(user.id, workspace.id);
      toast.success(`${workspace.name} is ready`);
      onClose();
      router.push("/dashboard");
    },
  });

  return (
    <SideSheet
      isOpen={isOpen}
      onClose={onClose}
      title="New business"
      onSubmit={(event) => { event.preventDefault(); if (name.trim().length >= 2) create.mutate(); }}
      footer={<>
        <AppButton variant="ghost" label="Cancel" onPress={onClose} />
        <AppButton type="submit" label="Create business" isLoading={create.isPending} isDisabled={name.trim().length < 2} />
      </>}
    >
      <div className="space-y-4">
        <ErrorOrUpgrade error={create.error} label="Upgrade or add a business" />
        <AppInput label="Business name" isRequired autoFocus placeholder="e.g. Kola Ventures" value={name} onChange={(event) => setName(event.target.value)} />
        <AppSelect label="Business type" selectedKey={businessType} onSelectionChange={setBusinessType}
          options={BUSINESS_TYPES.map((type) => ({ key: type.key, label: type.label }))} />
        <div className="grid gap-4 sm:grid-cols-2">
          <AppSelect label="Currency" selectedKey={currency} onSelectionChange={setCurrency} options={CURRENCIES} />
          <AppInput label="Country" placeholder="e.g. NG" maxLength={2} value={country} onChange={(event) => setCountry(event.target.value)} />
        </div>
        <AppInput label="Timezone" placeholder="e.g. Africa/Lagos" value={timezone} onChange={(event) => setTimezone(event.target.value)} />
      </div>
    </SideSheet>
  );
}
