"use client";

import { KpiCard, KpiRow } from "@/components/ui/cards";
import { FilterDropdown } from "@/components/ui/filter-dropdown";

import { HeaderActions } from "@/components/ui/actions-menu";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDownLeft, ArrowUpRight, ArrowsLeftRight, ChartLineUp } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyApi } from "@/lib/money";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { ownerTransferSchema, type OwnerTransferValues } from "@/lib/schemas/personal-finance.schemas";
import { useActiveWorkspace } from "@/stores/workspace-store";

import { MoneyField, NotesField, SelectField, TextInputField } from "../finance/fields";
import { useFinanceAction } from "../finance/shared";

/** What the money was for, in plain words. `into` = personal → business. */
const PURPOSES = [
  { key: "owner_capital_contribution", label: "Put money into the business", into: true },
  { key: "owner_loan", label: "Lent money to the business", into: true },
  { key: "personal_expense_paid_for_business", label: "Paid a business cost from my pocket", into: true },
  { key: "owner_drawing_distribution", label: "Took money out of the business", into: false },
  { key: "owner_loan_repayment", label: "Business paid back my loan", into: false },
  { key: "business_expense_reimbursement", label: "Business paid me back for a cost", into: false },
];
const purposeLabel = (key: string) => PURPOSES.find((purpose) => purpose.key === key)?.label ?? key.replace(/_/g, " ");

export function OwnerTransfersPage() {
  const { workspaces, canViewAll, workspaceId } = useActiveWorkspace();
  const ownedWorkspaces = workspaces.filter((w) => w.is_owner);
  const anchorWsId = workspaceId ?? ownedWorkspaces[0]?.id ?? 0;

  const [purposeFilter, setPurposeFilter] = useState("all");
  const searchParams = useSearchParams();
  const [isOpen, setIsOpen] = useState(searchParams.get("new") === "1");
  const transfers = useQuery({
    queryKey: personalKeys.ownerTransfers(),
    queryFn: () => personalApi.listOwnerTransfers(anchorWsId),
    enabled: anchorWsId > 0 && canViewAll,
  });

  const today = new Date().toISOString().split("T")[0];
  const defaultFrom = ownedWorkspaces.find((w) => w.kind === "personal")?.id ?? ownedWorkspaces[0]?.id ?? 0;
  const defaultTo = ownedWorkspaces.find((w) => w.kind === "business")?.id ?? ownedWorkspaces[1]?.id ?? 0;

  const form = useForm<OwnerTransferValues>({
    resolver: zodResolver(ownerTransferSchema),
    defaultValues: {
      from_workspace_id: defaultFrom ? String(defaultFrom) : "",
      to_workspace_id: defaultTo ? String(defaultTo) : "",
      from_money_account_id: "",
      to_money_account_id: "",
      purpose: "owner_capital_contribution",
      amount: "",
      effective_date: today,
      notes: "",
      reference: "",
    },
  });

  const purpose = form.watch("purpose");
  useEffect(() => {
    const into = PURPOSES.find((item) => item.key === purpose)?.into ?? true;
    const personal = ownedWorkspaces.find((w) => w.kind === "personal")?.id;
    const business = Number(form.getValues(into ? "to_workspace_id" : "from_workspace_id")) || ownedWorkspaces.find((w) => w.kind === "business")?.id;
    if (!personal || !business) return;
    form.setValue("from_workspace_id", String(into ? personal : business));
    form.setValue("to_workspace_id", String(into ? business : personal));
    form.setValue("from_money_account_id", "");
    form.setValue("to_money_account_id", "");
    // Only when the purpose changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purpose]);
  const fromWsId = Number(form.watch("from_workspace_id") || 0);
  const toWsId = Number(form.watch("to_workspace_id") || 0);

  const fromAccounts = useQuery({
    queryKey: ["owner-transfer-acc", fromWsId],
    queryFn: () => moneyApi.listAccounts({ workspaceId: fromWsId }),
    enabled: fromWsId > 0,
  });
  const toAccounts = useQuery({
    queryKey: ["owner-transfer-acc", toWsId],
    queryFn: () => moneyApi.listAccounts({ workspaceId: toWsId }),
    enabled: toWsId > 0,
  });

  const submitTransfer = useFinanceAction(
    anchorWsId,
    (v: OwnerTransferValues, key: string) => {
      const fromWs = ownedWorkspaces.find((w) => w.id === Number(v.from_workspace_id));
      return personalApi.transferBetweenSpaces(
        anchorWsId,
        {
          from_workspace_id: Number(v.from_workspace_id),
          to_workspace_id: Number(v.to_workspace_id),
          from_money_account_id: Number(v.from_money_account_id),
          to_money_account_id: Number(v.to_money_account_id),
          purpose: v.purpose,
          amount: v.amount,
          currency: fromWs?.base_currency ?? "NGN",
          effective_date: v.effective_date,
          notes: v.notes || undefined,
          reference: v.reference || undefined,
        },
        key,
      );
    },
    {
      success: "Money moved. Both spaces are updated.",
      onDone: () => {
        setIsOpen(false);
        form.reset();
        transfers.refetch();
      },
    },
  );

  if (!canViewAll) {
    return (
      <Page>
        <PageHeader title="Owner transfers" description="Move funds between your Personal and owned Business spaces." />
        <Alert
          status="info"
          description="You need a personal space and a business you own to move money between them."
        />
      </Page>
    );
  }

  const wsOptions = ownedWorkspaces.map((w) => ({ key: String(w.id), label: w.kind === "personal" ? "Personal" : w.name }));
  const fromAccOptions = (fromAccounts.data ?? []).filter((a) => a.is_active).map((a) => ({ key: String(a.id), label: `${a.name} (${a.currency})` }));
  const toAccOptions = (toAccounts.data ?? []).filter((a) => a.is_active).map((a) => ({ key: String(a.id), label: `${a.name} (${a.currency})` }));

  const records = transfers.data ?? [];
  const currency = records[0]?.currency ?? ownedWorkspaces[0]?.base_currency ?? "NGN";
  const exponent = records[0]?.currency_exponent ?? 2;
  const totalFor = (into: boolean) => records
    .filter((row) => row.currency === currency && (PURPOSES.find((item) => item.key === row.purpose)?.into ?? true) === into)
    .reduce((total, row) => total + BigInt(row.amount_minor), BigInt(0));
  const sum = (into: boolean) => formatMinorAmount(totalFor(into).toString(), currency, exponent);
  const net = formatMinorAmount((totalFor(true) - totalFor(false)).toString(), currency, exponent);
  const spaceName = (id: number) => {
    const space = workspaces.find((w) => w.id === id);
    return space ? (space.kind === "personal" ? "Personal" : space.name) : `Space #${id}`;
  };
  return (
    <Page>
      <PageHeader
        title="Owner transfers"
        description="Money moved between you and your business."
        actions={<HeaderActions primary={<AppButton startContent={<ArrowsLeftRight weight="bold" />} label="Move money" onPress={() => setIsOpen(true)} />} />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={ArrowUpRight} label="Put into business" value={transfers.data ? sum(true) : "—"} loading={transfers.isPending} />
        <KpiCard icon={ArrowDownLeft} label="Taken out" value={transfers.data ? sum(false) : "—"} loading={transfers.isPending} />
        <KpiCard icon={ChartLineUp} label="Net put in" value={transfers.data ? net : "—"} loading={transfers.isPending} hint="Put in minus taken out" />
        <KpiCard icon={ArrowsLeftRight} label="Transfers" value={transfers.data ? String(records.length) : "—"} loading={transfers.isPending} hint={records[0] ? `Last on ${formatDate(records[0].effective_date)}` : undefined} />
      </KpiRow>
      <DataView
        selectable={false}
        title="Owner transfers"
        rows={records.filter((row) => purposeFilter === "all" || row.purpose === purposeFilter)}
        filters={<FilterDropdown label="Purpose" value={purposeFilter} onChange={setPurposeFilter} options={[{ key: "all", label: "All" }, ...PURPOSES]} />}
        rowKey={(r) => r.id}
        isLoading={transfers.isPending}
        isError={transfers.isError}
        searchPlaceholder="Search purpose or date"
        getSearchText={(r) => `${r.purpose.replaceAll("_", " ")} ${formatDate(r.effective_date)}`}
        columns={[
          { key: "purpose", label: "What for", render: (r) => <span className="font-semibold">{purposeLabel(r.purpose)}</span> },
          { key: "route", label: "From → To", render: (r) => <span className="text-muted">{spaceName(r.from_workspace_id)} → {spaceName(r.to_workspace_id)}</span> },
          { key: "date", label: "Date", render: (r) => <span className="text-muted">{formatDate(r.effective_date)}</span> },
          { key: "amount", label: "Amount", align: "right", render: (r) => <span className="tabular font-semibold">{formatMinorAmount(r.amount_minor, r.currency, r.currency_exponent)}</span> },
          { key: "status", label: "Status", render: (r) => <StatusPill tone="success">{r.status === "posted" ? "Done" : r.status}</StatusPill> },
        ]}
        renderCard={(r) => (
          <RecordCard
            icon={<ArrowsLeftRight size={18} weight="duotone" aria-hidden="true" />}
            reference={`${formatDate(r.effective_date)} · ${spaceName(r.from_workspace_id)} → ${spaceName(r.to_workspace_id)}`}
            title={purposeLabel(r.purpose)}
            amount={formatMinorAmount(r.amount_minor, r.currency, r.currency_exponent)}
            status={<StatusPill tone="success">{r.status}</StatusPill>}
          />
        )}
        empty={
          <EmptyState
            icon={ArrowsLeftRight}
            title={records.length ? "No transfers match this purpose" : "No owner transfers yet"}
            description={records.length ? "Change the purpose filter." : "Record money moved between you and your business."}
            action={<AppButton startContent={<ArrowsLeftRight weight="bold" />} label="Move money" onPress={() => setIsOpen(true)} />}
          />
        }
      />

      <FormDrawer
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        title="Move money"
        submitLabel="Move money"
        isSubmitting={submitTransfer.isPending}
        onSubmit={form.handleSubmit((v) => submitTransfer.mutate(v))}
      >
        <SelectField control={form.control} name="purpose" label="What is it for?" options={PURPOSES.map(({ key, label }) => ({ key, label }))} />
        <div className="grid grid-cols-2 gap-3">
          <SelectField control={form.control} name="from_workspace_id" label="From space" options={wsOptions} />
          <SelectField control={form.control} name="to_workspace_id" label="To space" options={wsOptions} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <SelectField control={form.control} name="from_money_account_id" label="From account" options={fromAccOptions} />
          <SelectField control={form.control} name="to_money_account_id" label="To account" options={toAccOptions} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <MoneyField control={form.control} name="amount" label="Amount" currency={ownedWorkspaces.find((w) => w.id === fromWsId)?.base_currency ?? "NGN"} exponent={2} />
          <TextInputField control={form.control} name="effective_date" label="Date" type="date" />
        </div>
        <TextInputField control={form.control} name="reference" label="Reference (optional)" />
        <NotesField control={form.control} name="notes" label="Notes" />
      </FormDrawer>
    </Page>
  );
}
