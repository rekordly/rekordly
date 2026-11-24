"use client";

import { PaymentAccountField } from "@/components/pickers/payment-account-picker";

import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "@heroui/react";
import { Armchair, HandCoins, Wallet } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { z } from "zod";

import { PermissionGuard } from "@/components/auth/can";
import { ContactField, useOutlets } from "@/components/pickers";
import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { ChoiceCards, FormGrid, FormSection, RecordFormFlow, SummaryPanel, type Choice } from "@/components/ui/form-kit";
import { assetsApi, assetsKeys, assetTypes, uploadAssetReceipt } from "@/lib/assets";
import { formatDraftAmount, moneyKeys } from "@/lib/money";
import { createIdempotencyKey } from "@/lib/utils";
import { MoneyField, NotesField, SelectField, TextInputField } from "../finance/fields";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const paymentOptions: Choice<"paid_now" | "owed" | "already_owned">[] = [
  { key: "paid_now", label: "Paid now", icon: Wallet },
  { key: "owed", label: "Owe the supplier", icon: HandCoins },
  { key: "already_owned", label: "Already owned", icon: Armchair },
];

const contact = z.object({ id: z.string().regex(/^\d+$/), name: z.string() }).nullable();
const amount = z.string().regex(/^\d+(\.\d+)?$/, "Enter an amount.");
const optionalAmount = z.union([z.literal(""), amount]);

const assetSchema = z.object({
  name: z.string().trim().min(1, "Enter the asset name.").max(120),
  asset_type: z.string().min(1, "Choose an asset type."),
  acquisition_date: z.iso.date(),
  cost: amount,
  paid_how: z.enum(["paid_now", "owed", "already_owned"]),
  money_account_id: z.string(),
  supplier: contact,
  location_id: z.string(),
  useful_life_months: z.string().regex(/^(|[1-9]\d{0,5})$/, "Enter whole months."),
  residual_value: optionalAmount,
  serial_number: z.string().trim().max(120),
  notes: z.string().trim().max(2000),
}).superRefine((value, ctx) => {
  if (value.paid_how === "paid_now" && !value.money_account_id) {
    ctx.addIssue({ code: "custom", path: ["money_account_id"], message: "Choose an account." });
  }
  if (value.paid_how === "owed" && !value.supplier) {
    ctx.addIssue({ code: "custom", path: ["supplier"], message: "Choose a supplier." });
  }
});

type AssetForm = z.infer<typeof assetSchema>;

export function assetToday() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function useAssetMutation<T>(
  workspaceId: number,
  run: (values: T, key: string) => Promise<unknown>,
  success: string,
  onDone: () => void,
) {
  const client = useQueryClient();
  const requestKey = useRef(createIdempotencyKey("asset"));
  return useMutation({
    mutationFn: (values: T) => run(values, requestKey.current),
    onSuccess: () => {
      requestKey.current = createIdempotencyKey("asset");
      void client.invalidateQueries({ queryKey: assetsKeys.all(workspaceId) });
      void client.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      toast.success(success);
      onDone();
    },
    onError: (error: Error) => toast.danger(error.message),
  });
}

function AssetEditor({ workspaceId, currency, isBusiness }: WorkspaceInfo) {
  const router = useRouter();
  const onClose = () => router.push("/assets");
  const [receipt, setReceipt] = useState<{ id: string; original_file_name: string } | null>(null);
  const upload = useMutation({
    mutationFn: (file: File) => uploadAssetReceipt(workspaceId, file),
    onSuccess: setReceipt,
    onError: (error: Error) => toast.danger(error.message),
  });
  const form = useForm<AssetForm>({
    resolver: zodResolver(assetSchema),
    defaultValues: {
      name: "", asset_type: "", acquisition_date: assetToday(), cost: "",
      paid_how: "paid_now", money_account_id: "", supplier: null,
      location_id: "", useful_life_months: "", residual_value: "", serial_number: "", notes: "",
    },
  });
  const payment = useWatch({ control: form.control, name: "paid_how" });
  const type = useWatch({ control: form.control, name: "asset_type" });
  const choices = isBusiness ? paymentOptions : paymentOptions.filter(({ key }) => key !== "owed");
  const submit = useAssetMutation(workspaceId, (values: AssetForm, key) => assetsApi.post(workspaceId, "", {
    name: values.name,
    asset_type: values.asset_type,
    acquisition_date: values.acquisition_date,
    cost: values.cost,
    paid_how: values.paid_how,
    money_account_id: values.paid_how === "paid_now" ? Number(values.money_account_id) : undefined,
    supplier_id: values.supplier ? Number(values.supplier.id) : undefined,
    location_id: values.location_id ? Number(values.location_id) : undefined,
    useful_life_months: type !== "land" && values.useful_life_months ? Number(values.useful_life_months) : undefined,
    residual_value: values.residual_value,
    serial_number: values.serial_number,
    notes: values.notes,
    evidence_key: receipt?.id,
  }, key), "Asset added", onClose);

  const [name, cost] = useWatch({ control: form.control, name: ["name", "cost"] });

  return (
    <RecordFormFlow title="Add asset" back={{ href: "/assets", label: "Assets" }}
      aside={<SummaryPanel rows={[{ label: "Asset", value: name || "—" }]}
        total={{ label: "Cost", value: formatDraftAmount(cost, currency) }} />}
      submitLabel="Add asset" pending={submit.isPending} blocked={upload.isPending}
      onSubmit={form.handleSubmit((values) => submit.mutate(values))}
      steps={[
        { label: "Asset details", validate: () => form.trigger(["name", "asset_type", "acquisition_date", "serial_number"]), fields: <>
          <TextInputField control={form.control} name="name" label="Asset name" placeholder="e.g. Generator" isRequired />
          <FormGrid>
            <Controller control={form.control} name="asset_type" render={({ field, fieldState }) => (
              <AssetTypeField value={field.value} error={fieldState.error?.message} onChange={(value) => {
                field.onChange(value);
                form.setValue("useful_life_months", assetTypes.find((item) => item.key === value)?.months ?? "");
              }} />
            )} />
            <TextInputField control={form.control} name="acquisition_date" label="Acquisition date" type="date" isRequired />
          </FormGrid>
          {isBusiness && <AssetOutletField workspaceId={workspaceId} control={form.control} />}
          <TextInputField control={form.control} name="serial_number" label="Serial number (optional)" />
        </> },
        { label: "Cost & details", validate: () => form.trigger(["cost", "useful_life_months", "residual_value"]), fields: <>
          <MoneyField control={form.control} name="cost" currency={currency} label="Cost" isRequired />

        {type !== "land" && (
          <FormSection title="Depreciation" collapsible defaultOpen>
            <FormGrid>
              <TextInputField control={form.control} name="useful_life_months" label="Useful life (months)" description="How long you expect to use it" />
              <MoneyField control={form.control} name="residual_value" currency={currency} label="Residual value (optional)" />
            </FormGrid>
          </FormSection>
        )}
        <FormSection title="Notes and receipt">
          <NotesField control={form.control} name="notes" label="Notes (optional)" />
          <div className="grid gap-2 text-sm">
            <label className="font-medium" htmlFor="asset-receipt">Receipt (optional)</label>
            <input
              id="asset-receipt"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              disabled={upload.isPending || submit.isPending}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) upload.mutate(file);
              }}
              className="block w-full min-w-0 text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-surface-secondary file:px-3 file:py-2 file:text-foreground"
            />
            {upload.isPending && <p className="text-muted" role="status">Uploading receipt…</p>}
            {receipt && (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-all">{receipt.original_file_name}</span>
                <AppButton size="sm" variant="ghost" label="Remove" isDisabled={upload.isPending || submit.isPending} onPress={() => setReceipt(null)} />
              </div>
            )}
          </div>
        </FormSection>
        </> },
        { label: "Payment", fields: <>
          <Controller control={form.control} name="paid_how" render={({ field }) => (
            <ChoiceCards label="Paid how?" options={choices} value={field.value} onChange={field.onChange} />
          )} />
          {payment === "paid_now" && <PaymentAccountField control={form.control} name="money_account_id" workspaceId={workspaceId} currency={currency} label="Paid from" isRequired />}
          {isBusiness && <ContactField control={form.control} name="supplier" workspaceId={workspaceId} kind="suppliers" label={payment === "owed" ? "Supplier" : "Supplier (optional)"} clearable={payment !== "owed"} />}
        </> },
      ]}
    />
  );
}

export function AssetFormPage() {
  return <WorkspaceGate>{(workspace) => (
    <PermissionGuard permission="money.create"><AssetEditor key={workspace.workspaceId} {...workspace} /></PermissionGuard>
  )}</WorkspaceGate>;
}

function AssetTypeField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string }) {
  return <AppSelect label="Asset type" options={assetTypes} selectedKey={value || undefined} onSelectionChange={onChange} error={error} isRequired />;
}

function AssetOutletField({ workspaceId, control }: { workspaceId: number; control: Control<AssetForm> }) {
  const outlets = useOutlets(workspaceId);
  return <SelectField control={control} name="location_id" label="Outlet" options={[
    { key: "", label: "No outlet" },
    ...(outlets.data ?? []).filter((outlet) => outlet.is_active !== false).map((outlet) => ({ key: String(outlet.id), label: outlet.name })),
  ]} />;
}
