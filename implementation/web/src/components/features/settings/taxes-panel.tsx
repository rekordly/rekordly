"use client";

// Settings → Taxes: whether the business charges VAT, and its list of taxes
// (percentage or fixed, for sales, purchases or both). Line items pick from
// this list.

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppSwitch } from "@/components/ui/app-switch";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { ChoiceCards } from "@/components/ui/form-kit";
import { ListAddRow, ListItemRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { StatusPill } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { chargesTaxesApi, chargesTaxesKeys, minorToMajorString, type WorkspaceTax, type WorkspaceTaxBody } from "@/lib/charges-taxes";
import { financeApi, formatMinorAmount } from "@/lib/money";

const TAX_TYPES = [
  { key: "vat", label: "VAT" },
  { key: "wht", label: "Withholding tax" },
  { key: "stamp_duty", label: "Stamp duty" },
  { key: "levy", label: "Levy" },
  { key: "other", label: "Other" },
];

const APPLIES = [
  { key: "both", label: "Sales and purchases" },
  { key: "sales", label: "Sales only" },
  { key: "purchases", label: "Purchases only" },
];

function describe(tax: WorkspaceTax): string {
  const amount = tax.amount_type === "fixed" ? formatMinorAmount(tax.fixed_minor, "NGN", 2) : `${tax.rate.replace(/\.?0+$/, "") || "0"}%`;
  const where = APPLIES.find((item) => item.key === tax.applies_to)?.label.toLowerCase() ?? "";
  const included = tax.price_includes_tax ? " · included in price" : "";
  return `${amount} · ${where}${included}`;
}

type Draft = WorkspaceTaxBody & { id?: number; fixed: string; rate: string };

function toDraft(tax?: WorkspaceTax): Draft {
  if (!tax) {
    return { name: "", tax_type: "other", classification: "taxable", amount_type: "percent", rate: "", fixed: "", applies_to: "both", price_includes_tax: false, is_default: false, is_active: true };
  }
  return {
    id: tax.id,
    name: tax.name,
    tax_type: tax.tax_type,
    classification: tax.classification,
    amount_type: tax.amount_type,
    rate: tax.rate,
    fixed: tax.fixed_minor !== "0" ? minorToMajorString(BigInt(tax.fixed_minor), 2) : "",
    applies_to: tax.applies_to,
    price_includes_tax: tax.price_includes_tax,
    is_default: tax.is_default,
    is_active: tax.is_active,
    position: tax.position,
  };
}

function toBody(draft: Draft): WorkspaceTaxBody {
  const { id: _id, ...body } = draft;
  void _id;
  return {
    ...body,
    name: body.name.trim(),
    rate: body.amount_type === "percent" ? body.rate : undefined,
    fixed: body.amount_type === "fixed" ? body.fixed : undefined,
  };
}

export function TaxesPanel({ workspaceId, canManage }: { workspaceId: number; canManage: boolean }) {
  const queryClient = useQueryClient();
  const taxes = useQuery({ queryKey: chargesTaxesKeys.taxes(workspaceId), queryFn: () => chargesTaxesApi.listTaxes(workspaceId) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: chargesTaxesKeys.taxes(workspaceId) });

  const save = useMutation({
    mutationFn: (next: Draft) => (next.id ? chargesTaxesApi.updateTax(workspaceId, next.id, toBody(next)) : chargesTaxesApi.createTax(workspaceId, toBody(next))),
    onSuccess: () => {
      toast.success("Tax saved");
      setDraft(null);
      refresh();
    },
    onError: (error: Error) => toast.danger(error.message),
  });
  const registration = useMutation({
    mutationFn: (registered: boolean) => financeApi.updateTaxSettings(workspaceId, { is_vat_registered: registered }),
    onSuccess: refresh,
    onError: (error: Error) => toast.danger(error.message),
  });

  const set = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));
  const data = taxes.data;

  return (
    <DashboardCard className="gap-4">
      <div>
        <h2 className="font-heading text-sm font-bold text-foreground">Taxes</h2>
        <p className="mt-1 text-[13px] text-muted">VAT you collect is owed to the government, not your income. Pick a tax on each line when you sell or buy.</p>
      </div>
      {taxes.isError ? <Alert status="error" description={taxes.error.message} /> : null}
      <AppSwitch
        label="My business charges VAT"
        description="Turn on if you are registered for VAT. VAT then starts on for new lines."
        isSelected={Boolean(data?.is_vat_registered)}
        isDisabled={!canManage || !data || registration.isPending}
        onChange={(registered) => registration.mutate(registered)}
      />
      <ul className="space-y-0.5">
        {(data?.taxes ?? []).map((tax) => (
          <ListItemRow
            key={tax.id}
            title={tax.name}
            tile={tax.amount_type === "fixed" ? "₦" : "%"}
            description={describe(tax)}
            onPress={canManage ? () => setDraft(toDraft(tax)) : undefined}
            trailing={
              !tax.is_active ? <StatusPill tone="neutral">Off</StatusPill> : tax.is_default ? <StatusPill tone="success">Default</StatusPill> : null
            }
          />
        ))}
        {taxes.isPending ? <li className="px-2 py-3 text-[13px] text-muted">Loading taxes…</li> : null}
      </ul>
      {canManage ? <ListAddRow label="Add a tax" onPress={() => setDraft(toDraft())} /> : null}

      <SideSheet
        isOpen={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit tax" : "Add a tax"}
        footer={
          <>
            <AppButton variant="ghost" label="Cancel" onPress={() => setDraft(null)} />
            <AppButton label="Save" isLoading={save.isPending} isDisabled={!draft?.name.trim()} onPress={() => draft && save.mutate(draft)} />
          </>
        }
      >
        {draft ? (
          <div className="space-y-4">
            <AppInput label="Name" placeholder="e.g. State levy" value={draft.name} onChange={(event) => set({ name: event.target.value })} />
            <AppSelect label="Kind" options={TAX_TYPES} selectedKey={draft.tax_type} onSelectionChange={(key) => set({ tax_type: key as Draft["tax_type"] })} />
            <ChoiceCards
              label="Amount"
              value={draft.amount_type}
              onChange={(amount_type) => set({ amount_type })}
              options={[
                { key: "percent", label: "Percentage" },
                { key: "fixed", label: "Fixed amount" },
              ]}
            />
            {draft.amount_type === "percent" ? (
              <AppInput label="Rate (%)" placeholder="7.5" inputMode="decimal" value={draft.rate} onChange={(event) => set({ rate: event.target.value })} />
            ) : (
              <MoneyInput label="Amount per line" value={draft.fixed} onValueChange={(fixed) => set({ fixed })} />
            )}
            <AppSelect label="Used on" options={APPLIES} selectedKey={draft.applies_to} onSelectionChange={(key) => set({ applies_to: key as Draft["applies_to"] })} />
            <AppSwitch label="Already included in my prices" isSelected={draft.price_includes_tax} onChange={(price_includes_tax) => set({ price_includes_tax })} />
            <AppSwitch label="Use on new lines by default" isSelected={draft.is_default} onChange={(is_default) => set({ is_default })} />
            {draft.id ? <AppSwitch label="Available" isSelected={draft.is_active !== false} onChange={(is_active) => set({ is_active })} /> : null}
          </div>
        ) : null}
      </SideSheet>
    </DashboardCard>
  );
}
