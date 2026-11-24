"use client";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Armchair, ChartLineDown, Coins, HandCoins, Plus, Prohibit, Scales } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { usePermission } from "@/components/auth/can";
import { AccountField, ContactField } from "@/components/pickers";

import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { ChoiceCards } from "@/components/ui/form-kit";
import { StatusPill } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { assetsApi, assetsKeys, assetTypeLabel, type Asset } from "@/lib/assets";
import { openPrivateEvidence } from "@/lib/evidence";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { personalApi } from "@/lib/personal-finance";
import { DetailsPanel, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, DocumentTabs, ItemsTable, SummaryRow } from "../finance/document-page";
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
  const back = { href: "/assets", label: "Assets" };

  if (detail.isPending) return <DocumentSkeleton />;
  if (detail.isError) return <DocumentError back={back} message={detail.error.message} />;

  const { asset, book_value_minor, rent_earned_minor, depreciation_due_minor, events } = detail.data;
  const money = (minor: string) => formatMinorAmount(minor, asset.currency, asset.currency_exponent);
  const active = asset.status === "active";
  const draft = asset.status === "draft";
  const primaryAction: AssetAction | null = !canWrite ? null : active ? "rent" : !isBusiness && draft ? "acquire" : null;
  const primaryIcon = { rent: <HandCoins />, acquire: <Plus />, depreciate: <ChartLineDown />, dispose: <Prohibit />, valuation: <Scales /> };

  return (
    <>
      <DocumentShell
        back={back}
        title={asset.name}
        subtitle={[assetTypeLabel(asset.asset_type), asset.acquisition_date ? `Acquired ${formatDate(asset.acquisition_date)}` : null].filter(Boolean).join(" · ")}
        status={<StatusPill tone={active ? "success" : "neutral"}>{active ? "Active" : draft ? "Draft" : asset.status === "archived" ? "Archived" : "Disposed"}</StatusPill>}
        actions={canWrite ? (
          <DocumentActions
            primary={primaryAction ? <AppButton startContent={primaryIcon[primaryAction]} label={titles[primaryAction]} onPress={() => setAction(primaryAction)} /> : undefined}
            more={[
              active && Boolean(asset.useful_life_months) && { key: "depreciate", label: titles.depreciate, icon: <ChartLineDown />, onClick: () => setAction("depreciate") },
              !isBusiness && (active || draft) && { key: "valuation", label: titles.valuation, icon: <Scales />, onClick: () => setAction("valuation") },
              active && { key: "dispose", label: titles.dispose, icon: <Prohibit />, danger: true, onClick: () => setAction("dispose") },
            ]}
          />
        ) : undefined}
        kpis={<>
          <KpiCard tone="accent" icon={Coins} label="Book value" value={money(book_value_minor)} />
          <KpiCard icon={Armchair} label="Acquisition cost" value={money(asset.acquisition_cost_minor)} />
          <KpiCard icon={HandCoins} label="Rent earned" value={money(rent_earned_minor)} />
          <KpiCard icon={ChartLineDown} label="Depreciation to post" value={asset.useful_life_months ? money(depreciation_due_minor) : "—"} hint={asset.useful_life_months ? "Due up to today" : "No useful life set"} />
        </>}
        aside={
          <DetailsPanel>
            {asset.acquisition_date ? <SummaryRow label="Acquired">{formatDate(asset.acquisition_date)}</SummaryRow> : null}
            {asset.useful_life_months ? <SummaryRow label="Useful life">{asset.useful_life_months} months</SummaryRow> : null}
            {asset.useful_life_months ? <SummaryRow label="Residual value">{money(asset.residual_value_minor)}</SummaryRow> : null}
            {asset.latest_manual_value_minor != null ? <SummaryRow label="Manual valuation">{money(asset.latest_manual_value_minor)}</SummaryRow> : null}
            {asset.realized_gain_loss_minor != null ? <SummaryRow label="Gain or loss">{money(asset.realized_gain_loss_minor)}</SummaryRow> : null}
            {asset.serial_number ? <SummaryRow label="Serial number">{asset.serial_number}</SummaryRow> : null}
            {asset.supplier_bill_id ? <SummaryRow label="Supplier bill"><Link className="text-primary hover:underline" href={`/bills/${asset.supplier_bill_id}`}>View bill</Link></SummaryRow> : null}
            {asset.evidence_key && /^\d+$/.test(asset.evidence_key) ? (
              <SummaryRow label="Receipt">
                <button type="button" className="cursor-pointer text-primary hover:underline" onClick={() => {
                  if (asset.evidence_key) void openPrivateEvidence(workspaceId, asset.evidence_key).catch((error: Error) => toast.danger(error.message));
                }}>Open receipt</button>
              </SummaryRow>
            ) : null}
            {asset.notes ? <SummaryRow label="Notes">{asset.notes}</SummaryRow> : null}
          </DetailsPanel>
        }
      >
        {events.length > 0 && <DocumentTabs tabs={[{
          key: "activity",
          label: "Activity",
          count: events.length,
          content: (
            <ItemsTable
              rows={events}
              rowKey={(event) => event.id}
              empty="No activity yet."
              columns={[
                { key: "event", label: "Activity", render: (event) => <span className="font-medium">{eventLabels[event.event_type] ?? "Asset activity"}</span> },
                { key: "date", label: "Date", render: (event) => <span className="text-muted">{formatDate(event.effective_date)}</span> },
                { key: "notes", label: "Note", render: (event) => <span className="text-muted">{event.notes || "—"}</span> },
                { key: "amount", label: "Amount", align: "right", render: (event) => <span className="tabular font-semibold">{money(event.amount_minor)}</span> },
              ]}
              card={(event) => ({ title: eventLabels[event.event_type] ?? "Asset activity", sub: [formatDate(event.effective_date), event.notes].filter(Boolean).join(" · "), amount: money(event.amount_minor) })}
            />
          ),
        }]} />}
      </DocumentShell>
      {action && <AssetActionSheet key={action} workspaceId={workspaceId} asset={asset} action={action} onClose={() => setAction(null)} />}
    </>
  );
}

export function AssetDetailPage({ id }: { id: number }) {
  return <WorkspaceGate>{(workspace) => <AssetDetailContent key={`${workspace.workspaceId}:${id}`} {...workspace} id={id} />}</WorkspaceGate>;
}
