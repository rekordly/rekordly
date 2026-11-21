"use client";

// Settings → Charges: the presets that pre-fill the Charges row on payments.
// They never charge anything on their own; they only fill the form.

import { toast } from "@heroui/react";
import { Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppSwitch } from "@/components/ui/app-switch";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { ChipMultiSelect, ChoiceCards } from "@/components/ui/form-kit";
import { ListAddRow, ListItemRow, ListRowIconButton } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import {
  CHARGE_CATEGORIES,
  chargesTaxesApi,
  chargesTaxesKeys,
  minorToMajorString,
  type ChargeCategoryKey,
  type ChargePreset,
  type ChargePresetBody,
} from "@/lib/charges-taxes";
import { formatMinorAmount } from "@/lib/money";

const ACCOUNT_TYPES = [
  { key: "bank", label: "Bank" },
  { key: "mobile_wallet", label: "Wallet" },
  { key: "cash", label: "Cash" },
  { key: "card", label: "Card" },
  { key: "clearing", label: "Card or link payments" },
];

const DIRECTIONS = [
  { key: "money_out", label: "Money out" },
  { key: "money_in", label: "Money in" },
  { key: "both", label: "Both" },
];

function money(minor: string | undefined) {
  return formatMinorAmount(minor || "0", "NGN", 2);
}

/** One line saying what a preset does, e.g. "₦50 on money out from ₦10,000". */
function describe(preset: ChargePreset): string {
  const amount =
    preset.kind === "flat"
      ? money(preset.flat_minor)
      : preset.kind === "percent"
        ? `${minorToMajorString(BigInt(preset.percent_bps), 2).replace(/\.?0+$/, "")}%${preset.cap_minor ? ` up to ${money(preset.cap_minor)}` : ""}`
        : `${preset.tiers.length} bands`;
  const vat = preset.add_vat ? " + VAT" : "";
  const side = preset.direction === "both" ? "money in and out" : preset.direction === "money_in" ? "money in" : "money out";
  const from = BigInt(preset.min_amount_minor || "0") > BigInt(0) ? ` from ${money(preset.min_amount_minor)}` : "";
  return `${amount}${vat} on ${side}${from}`;
}

interface Draft {
  id?: number;
  name: string;
  kind: ChargePreset["kind"];
  direction: ChargePreset["direction"];
  flat: string;
  percent: string;
  cap: string;
  tiers: { up_to: string; amount: string }[];
  min_amount: string;
  add_vat: boolean;
  account_types: string[];
  money_account_ids: number[];
  exempt_purposes: string[];
  category_key: ChargeCategoryKey;
  is_active: boolean;
  position: number;
}

const major = (minor?: string) => (minor ? minorToMajorString(BigInt(minor), 2) : "");

function toDraft(preset?: ChargePreset): Draft {
  if (!preset) {
    return {
      name: "", kind: "flat", direction: "money_out", flat: "", percent: "", cap: "", tiers: [{ up_to: "", amount: "" }],
      min_amount: "", add_vat: false, account_types: [], money_account_ids: [], exempt_purposes: [],
      category_key: "bank_charges", is_active: true, position: 0,
    };
  }
  return {
    id: preset.id,
    name: preset.name,
    kind: preset.kind,
    direction: preset.direction,
    flat: major(preset.flat_minor),
    percent: preset.percent_bps ? minorToMajorString(BigInt(preset.percent_bps), 2) : "",
    cap: major(preset.cap_minor),
    tiers: preset.tiers.length ? preset.tiers.map((tier) => ({ up_to: major(tier.up_to_minor), amount: major(tier.amount_minor) })) : [{ up_to: "", amount: "" }],
    min_amount: BigInt(preset.min_amount_minor || "0") > BigInt(0) ? major(preset.min_amount_minor) : "",
    add_vat: preset.add_vat,
    account_types: preset.account_types,
    money_account_ids: preset.money_account_ids,
    exempt_purposes: preset.exempt_purposes,
    category_key: preset.category_key,
    is_active: preset.is_active,
    position: preset.position,
  };
}

function toBody(draft: Draft): ChargePresetBody {
  return {
    name: draft.name.trim(),
    kind: draft.kind,
    direction: draft.direction,
    flat: draft.kind === "flat" ? draft.flat : undefined,
    percent: draft.kind === "percent" ? draft.percent : undefined,
    cap: draft.kind === "percent" ? draft.cap : undefined,
    tiers: draft.kind === "tiered" ? draft.tiers.filter((tier) => tier.amount.trim()) : [],
    min_amount: draft.min_amount,
    add_vat: draft.add_vat,
    account_types: draft.account_types,
    money_account_ids: draft.money_account_ids,
    exempt_purposes: draft.exempt_purposes,
    category_key: draft.category_key,
    is_active: draft.is_active,
    position: draft.position,
  };
}

export function ChargePresetsPanel({ workspaceId, canManage }: { workspaceId: number; canManage: boolean }) {
  const queryClient = useQueryClient();
  const presets = useQuery({ queryKey: chargesTaxesKeys.presets(workspaceId), queryFn: () => chargesTaxesApi.listPresets(workspaceId) });
  const [draft, setDraft] = useState<Draft | null>(null);

  const save = useMutation({
    mutationFn: (next: Draft) =>
      next.id ? chargesTaxesApi.updatePreset(workspaceId, next.id, toBody(next)) : chargesTaxesApi.createPreset(workspaceId, toBody(next)),
    onSuccess: () => {
      toast.success("Charge saved");
      setDraft(null);
      void queryClient.invalidateQueries({ queryKey: chargesTaxesKeys.presets(workspaceId) });
    },
    onError: (error: Error) => toast.danger(error.message),
  });
  const toggle = useMutation({
    mutationFn: ({ preset, active }: { preset: ChargePreset; active: boolean }) =>
      chargesTaxesApi.updatePreset(workspaceId, preset.id, { ...toBody(toDraft(preset)), is_active: active }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: chargesTaxesKeys.presets(workspaceId) }),
    onError: (error: Error) => toast.danger(error.message),
  });

  const set = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));

  return (
    <DashboardCard className="gap-4">
      <div>
        <h2 className="font-heading text-sm font-bold text-foreground">Charges</h2>
        <p className="mt-1 text-[13px] text-muted">These fill the Charges row when you record a payment. You can change or remove them each time. Nothing is charged on its own.</p>
      </div>
      {presets.isError ? <Alert status="error" description={presets.error.message} /> : null}
      <ul className="space-y-0.5">
        {(presets.data ?? []).map((preset) => (
          <ListItemRow
            key={preset.id}
            title={preset.name}
            description={describe(preset)}
            onPress={canManage ? () => setDraft(toDraft(preset)) : undefined}
            trailing={
              <AppSwitch
                aria-label={`${preset.name} ${preset.is_active ? "on" : "off"}`}
                isSelected={preset.is_active}
                isDisabled={!canManage || toggle.isPending}
                onChange={(active) => toggle.mutate({ preset, active })}
              />
            }
          />
        ))}
        {presets.isPending ? <li className="px-2 py-3 text-[13px] text-muted">Loading charges…</li> : null}
      </ul>
      {canManage ? <ListAddRow label="Add a charge" onPress={() => setDraft(toDraft())} /> : null}

      <SideSheet
        isOpen={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit charge" : "Add a charge"}
        footer={
          <>
            <AppButton variant="ghost" label="Cancel" onPress={() => setDraft(null)} />
            <AppButton label="Save" isLoading={save.isPending} isDisabled={!draft?.name.trim()} onPress={() => draft && save.mutate(draft)} />
          </>
        }
      >
        {draft ? (
          <div className="space-y-4">
            <AppInput label="Name" placeholder="e.g. SMS alert fee" value={draft.name} onChange={(event) => set({ name: event.target.value })} />
            <ChoiceCards
              label="How it is worked out"
              value={draft.kind}
              onChange={(kind) => set({ kind })}
              options={[
                { key: "flat", label: "Fixed amount" },
                { key: "percent", label: "Percentage" },
                { key: "tiered", label: "By amount" },
              ]}
            />
            {draft.kind === "flat" ? (
              <MoneyInput label="Amount" value={draft.flat} onValueChange={(flat) => set({ flat })} />
            ) : null}
            {draft.kind === "percent" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <AppInput label="Percentage" placeholder="1.5" inputMode="decimal" value={draft.percent} onChange={(event) => set({ percent: event.target.value })} />
                <MoneyInput label="Up to (optional)" value={draft.cap} onValueChange={(cap) => set({ cap })} />
              </div>
            ) : null}
            {draft.kind === "tiered" ? (
              <div className="space-y-2">
                <p className="text-[13px] font-medium">Bands</p>
                {draft.tiers.map((tier, index) => (
                  <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                    <MoneyInput
                      label={index === draft.tiers.length - 1 ? "Up to (empty = above)" : "Up to"}
                      value={tier.up_to}
                      onValueChange={(upTo) => set({ tiers: draft.tiers.map((item, i) => (i === index ? { ...item, up_to: upTo } : item)) })}
                    />
                    <MoneyInput
                      label="Charge"
                      value={tier.amount}
                      onValueChange={(amount) => set({ tiers: draft.tiers.map((item, i) => (i === index ? { ...item, amount } : item)) })}
                    />
                    <div className="pb-0.5">
                      <ListRowIconButton label="Remove band" icon={<Trash size={16} />} tone="danger" onPress={() => set({ tiers: draft.tiers.filter((_, i) => i !== index) })} />
                    </div>
                  </div>
                ))}
                <button type="button" onClick={() => set({ tiers: [...draft.tiers, { up_to: "", amount: "" }] })} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-primary">
                  <Plus size={14} aria-hidden="true" />
                  Add band
                </button>
              </div>
            ) : null}
            <AppSwitch label="Add 7.5% VAT on top" isSelected={draft.add_vat} onChange={(add_vat) => set({ add_vat })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <AppSelect label="Applies to" options={DIRECTIONS} selectedKey={draft.direction} onSelectionChange={(key) => set({ direction: key as Draft["direction"] })} />
              <MoneyInput label="Only from (optional)" value={draft.min_amount} onValueChange={(min_amount) => set({ min_amount })} />
            </div>
            <ChipMultiSelect
              label="On these accounts"
              description="Leave all off to use it on every account."
              options={ACCOUNT_TYPES}
              value={draft.account_types}
              onChange={(account_types) => set({ account_types })}
            />
            <AppSelect
              label="Recorded as"
              options={CHARGE_CATEGORIES.map((category) => ({ key: category.key, label: category.label }))}
              selectedKey={draft.category_key}
              onSelectionChange={(key) => set({ category_key: key as ChargeCategoryKey })}
            />
          </div>
        ) : null}
      </SideSheet>
    </DashboardCard>
  );
}
