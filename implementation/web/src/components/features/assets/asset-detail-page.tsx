"use client";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Armchair, ArrowLeft, ChartLineDown, Coins, HandCoins } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { usePermission } from "@/components/auth/can";
import { AccountField, ContactField } from "@/components/pickers";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { ChoiceCards } from "@/components/ui/form-kit";
import { DetailList, EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { assetsApi, assetsKeys, assetTypeLabel, type Asset } from "@/lib/assets";
import { openPrivateEvidence } from "@/lib/evidence";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { personalApi } from "@/lib/personal-finance";
import { KpiRow } from "../finance/dashboard-parts";
import { MoneyField, NotesField, TextInputField } from "../finance/fields";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { assetToday, useAssetMutation } from "./asset-form";

type AssetAction = "rent" | "depreciate" | "dispose" | "valuation" | "acquire";
const titles: Record<AssetAction, string> = {
  rent: "Record rent",
  depreciate: "Depreciate",
  dispose: "Sell or write off",
  valuation: "Record valuation",
  acquire: "Record acquisition",
};
const success: Record<AssetAction, string> = {
  rent: "Rent recorded",
  depreciate: "Depreciation run completed",
  dispose: "Asset disposed",
  valuation: "Valuation recorded",
  acquire: "Acquisition recorded",
};
const eventLabels: Record<string, string> = {
  acquisition: "Asset acquired", opening: "Opening asset", rent_income: "Rent received",
  depreciation: "Depreciation", disposal: "Asset sold", write_off: "Asset written off",
  reversal: "Posting reversed", valuation_change: "Valuation recorded",
};

function AssetActionSheet({ workspaceId, asset, action, onClose }: {
  workspaceId: number; asset: Asset; action: AssetAction; onClose: () => void;
}) {
  const wantsMoney = action !== "depreciate";
  const schema = z.object({
    date: z.iso.date(),
    amount: z.string(),
    account: z.string(),
    mode: z.enum(["sale", "write_off", "paid", "opening"]),
    customer: z.object({ id: z.string().regex(/^\d+$/), name: z.string() }).nullable(),
    note: z.string().trim().max(2000),
  }).superRefine((value, ctx) => {
    const writingOff = action === "dispose" && value.mode === "write_off";
    if (wantsMoney && !writingOff && (!/^\d+(\.\d+)?$/.test(value.amount) || !/[1-9]/.test(value.amount))) {
      ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter an amount greater than zero." });
    }
    if ((action === "rent" || (action === "dispose" && !writingOff) ||
      (action === "acquire" && value.mode === "paid")) && !value.account) {
      ctx.addIssue({ code: "custom", path: ["account"], message: "Choose an account." });
    }
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { date: assetToday(), amount: "", account: "", customer: null, note: "", mode: action === "acquire" ? "paid" : "sale" },
  });
  const mode = useWatch({ control: form.control, name: "mode" });
  const submit = useAssetMutation(workspaceId, (form: Values, key) => {
    switch (action) {
      case "rent":
        return assetsApi.post(workspaceId, `/${asset.id}/rent-income`, {
          amount: form.amount, date: form.date, money_account_id: Number(form.account),
          customer_id: form.customer ? Number(form.customer.id) : undefined, note: form.note,
        }, key);
      case "depreciate":
        return assetsApi.post(workspaceId, `/${asset.id}/depreciate`, { through_date: form.date }, key);
      case "dispose":
        return assetsApi.post(workspaceId, `/${asset.id}/dispose`, {
          disposal_date: form.date, proceeds: form.mode === "write_off" ? undefined : form.amount,
          money_account_id: form.mode === "write_off" ? undefined : Number(form.account), note: form.note,
        }, key);
      case "valuation":
        return personalApi.recordAssetValuation(workspaceId, asset.id, {
          valuation_date: form.date, value: form.amount, source: "user_manual", notes: form.note,
        });
      case "acquire":
        return personalApi.acquireAsset(workspaceId, {
          asset_id: asset.id, acquisition_date: form.date, cost: form.amount, is_opening_asset: form.mode === "opening",
          money_account_id: form.mode === "paid" ? Number(form.account) : undefined, notes: form.note,
        }, key);
    }
  }, success[action], onClose);
  const needsAccount = action === "rent" || (action === "dispose" && mode === "sale") || (action === "acquire" && mode === "paid");
  const buttonLabel = action === "dispose" ? (mode === "write_off" ? "Write off asset" : "Record sale") : titles[action];

  return (
    <SideSheet isOpen title={titles[action]} description={asset.name} onClose={() => { if (!submit.isPending) onClose(); }}
      footer={<>
        <AppButton variant="ghost" label="Cancel" isDisabled={submit.isPending} onPress={onClose} />
        <AppButton label={buttonLabel} type="submit" form="asset-action-form" isLoading={submit.isPending} />
      </>}
    >
      <form id="asset-action-form" onSubmit={form.handleSubmit((values) => submit.mutate(values))} className="grid gap-4">
        {(action === "dispose" || action === "acquire") && (
          <Controller control={form.control} name="mode" render={({ field }) => (
            <ChoiceCards label={action === "dispose" ? "What happened?" : "Paid how?"} value={field.value} onChange={field.onChange}
              options={action === "dispose" ? [{ key: "sale", label: "Sold it" }, { key: "write_off", label: "Write it off" }] :
                [{ key: "paid", label: "Paid now" }, { key: "opening", label: "Already owned" }]}
            />
          )} />
        )}
        <TextInputField control={form.control} name="date" label={action === "depreciate" ? "Depreciate through" : "Date"} type="date" isRequired />
        {wantsMoney && mode !== "write_off" && <MoneyField control={form.control} name="amount" label={action === "dispose" ? "Sale proceeds" : action === "acquire" ? "Cost" : "Amount"} currency={asset.currency} exponent={asset.currency_exponent} isRequired />}
        {needsAccount && <AccountField control={form.control} name="account" workspaceId={workspaceId} currency={asset.currency} isRequired />}
        {action === "rent" && <ContactField control={form.control} name="customer" workspaceId={workspaceId} kind="customers" label="Customer (optional)" />}
        {wantsMoney && <NotesField control={form.control} name="note" label="Note (optional)" />}
      </form>
    </SideSheet>
  );
}

function AssetDetailContent({ workspaceId, isBusiness, id }: WorkspaceInfo & { id: number }) {
  const [action, setAction] = useState<AssetAction | null>(null);
  const canWrite = usePermission("money.create");
  const detail = useQuery({
    queryKey: assetsKeys.detail(workspaceId, id),
    queryFn: () => assetsApi.detail(workspaceId, id),
  });
  const back = <Link href="/assets" className="inline-flex items-center gap-2 text-muted hover:text-foreground"><ArrowLeft /> Assets</Link>;

  if (!detail.data) {
    return <Page>
      <PageHeader title="Asset details" back={back} />
      {detail.isError
        ? <Alert status="error" description={detail.error.message} />
        : <div className="h-64 animate-pulse rounded-2xl bg-surface" aria-label="Loading asset" />}
    </Page>;
  }

  const { asset, book_value_minor, rent_earned_minor, depreciation_due_minor, events } = detail.data;
  const money = (minor: string) => formatMinorAmount(minor, asset.currency, asset.currency_exponent);
  const active = asset.status === "active";
  return (
    <Page>
      <PageHeader
        title={asset.name}
        description={assetTypeLabel(asset.asset_type)}
        back={back}
        badge={<StatusPill tone={active ? "success" : "neutral"}>{active ? "Active" : asset.status === "draft" ? "Draft" : asset.status === "archived" ? "Archived" : "Disposed"}</StatusPill>}
        actions={canWrite && (
          <div className="flex flex-wrap gap-2">
            {active && <AppButton label={titles.rent} onPress={() => setAction("rent")} />}
            {active && asset.useful_life_months && <AppButton variant="secondary" label={titles.depreciate} onPress={() => setAction("depreciate")} />}
            {active && <AppButton variant="ghost" label={titles.dispose} onPress={() => setAction("dispose")} />}
            {!isBusiness && asset.status === "draft" && <AppButton label={titles.acquire} onPress={() => setAction("acquire")} />}
            {!isBusiness && (active || asset.status === "draft") && <AppButton variant="ghost" label={titles.valuation} onPress={() => setAction("valuation")} />}
          </div>
        )}
      />
      <KpiRow>
        <KpiCard tone="accent" icon={Coins} label="Book value" value={money(book_value_minor)} />
        <KpiCard icon={Armchair} label="Acquisition cost" value={money(asset.acquisition_cost_minor)} />
        <KpiCard icon={HandCoins} label="Rent earned" value={money(rent_earned_minor)} />
        <KpiCard icon={ChartLineDown} label="Depreciation to post" value={asset.useful_life_months ? money(depreciation_due_minor) : "—"} hint={asset.useful_life_months ? "Due up to today" : "No useful life set"} />
      </KpiRow>
      <div className="grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
        <section className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-4 font-semibold">Asset details</h2>
          <DetailList items={[
            { label: "Acquired", value: formatDate(asset.acquisition_date), hidden: !asset.acquisition_date },
            { label: "Useful life", value: `${asset.useful_life_months} months`, hidden: !asset.useful_life_months },
            { label: "Residual value", value: money(asset.residual_value_minor), hidden: !asset.useful_life_months },
            { label: "Depreciation to post", value: money(depreciation_due_minor), hidden: !active || !asset.useful_life_months },
            { label: "Manual valuation", value: asset.latest_manual_value_minor == null ? null : money(asset.latest_manual_value_minor), hidden: asset.latest_manual_value_minor == null },
            { label: "Gain or loss", value: asset.realized_gain_loss_minor == null ? null : money(asset.realized_gain_loss_minor), hidden: asset.realized_gain_loss_minor == null },
            { label: "Serial number", value: asset.serial_number, hidden: !asset.serial_number },
            { label: "Supplier bill", value: asset.supplier_bill_id && <Link className="text-primary hover:underline" href={`/bills/${asset.supplier_bill_id}`}>View supplier bill</Link>, hidden: !asset.supplier_bill_id },
            { label: "Receipt", hidden: !asset.evidence_key || !/^\d+$/.test(asset.evidence_key), value: (
              <button type="button" className="text-primary hover:underline" onClick={() => {
                if (asset.evidence_key) void openPrivateEvidence(workspaceId, asset.evidence_key).catch((error: Error) => toast.danger(error.message));
              }}>Open receipt</button>
            ) },
            { label: "Notes", value: asset.notes, hidden: !asset.notes },
          ]} />
        </section>
        <section className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 font-semibold">Activity</h2>
          {events.length === 0 ? <EmptyState icon={Armchair} title="No activity yet" /> : (
            <ol className="divide-y divide-separator">
              {events.map((event) => (
                <li key={event.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{eventLabels[event.event_type] ?? "Asset activity"}</p>
                    <p className="break-words text-sm text-muted">{formatDate(event.effective_date)}{event.notes ? ` · ${event.notes}` : ""}</p>
                  </div>
                  <span className="shrink-0 text-sm font-medium">{money(event.amount_minor)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      {action && <AssetActionSheet key={action} workspaceId={workspaceId} asset={asset} action={action} onClose={() => setAction(null)} />}
    </Page>
  );
}

export function AssetDetailPage({ id }: { id: number }) {
  return <WorkspaceGate>{(workspace) => <AssetDetailContent key={`${workspace.workspaceId}:${id}`} {...workspace} id={id} />}</WorkspaceGate>;
}
