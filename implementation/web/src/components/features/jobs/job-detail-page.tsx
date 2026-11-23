"use client";

import { ArrowLeft, ChartLineUp, HandCoins, LinkSimple, Plus, Receipt, Trash } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys, type JobStatus } from "@/lib/jobs";
import { formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { createIdempotencyKey } from "@/lib/utils";
import type { Invoice } from "@/types/finance";

const JOB_STATUS_OPTIONS: Array<{ key: JobStatus; label: string }> = [
  { key: "open", label: "Open" },
  { key: "in_progress", label: "In progress" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
];

const COST_SOURCE_OPTIONS = [
  { key: "money_transaction", label: "Expense (money out)" },
  { key: "purchase", label: "Purchase" },
  { key: "contractor_payout", label: "Helper / contractor payout" },
  { key: "supplier_bill", label: "Supplier bill" },
];

const SOURCE_LABELS: Record<string, string> = {
  purchase: "Purchase",
  money_transaction: "Expense",
  contractor_payout: "Helper / contractor",
  supplier_bill: "Supplier bill",
};

function JobDetailContent({
  workspaceId,
  currency,
  jobId,
}: {
  workspaceId: number;
  currency: string;
  jobId: number;
}) {
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);

  const [depositOpen, setDepositOpen] = useState(false);
  const [depAmount, setDepAmount] = useState("");
  const [depDate, setDepDate] = useState(today());
  const [depAccountId, setDepAccountId] = useState("");
  const [depNotes, setDepNotes] = useState("");

  const [applyInvoice, setApplyInvoice] = useState<Invoice | null>(null);
  const [applyDepositId, setApplyDepositId] = useState("");
  const [applyAmount, setApplyAmount] = useState("");

  const [costOpen, setCostOpen] = useState(false);
  const [costSourceType, setCostSourceType] = useState<"money_transaction" | "purchase" | "contractor_payout" | "supplier_bill">("money_transaction");
  const [costSourceId, setCostSourceId] = useState("");

  const jobQuery = useQuery({
    queryKey: jobsKeys.detail(workspaceId, jobId),
    queryFn: () => jobsApi.get(workspaceId, jobId),
  });

  const recentExpenses = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "job-linkable-expenses"],
    queryFn: () => moneyApi.listTransactions({ workspaceId, direction: "money_out", status: "posted" }),
    enabled: costOpen && costSourceType === "money_transaction",
  });

  const statusAction = useMutation({
    mutationFn: (status: JobStatus) => jobsApi.update(workspaceId, jobId, { status }),
    onSuccess: () => {
      toast.success("Job status updated");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const recordDepositAction = useMutation({
    mutationFn: () => {
      const accountId = Number(depAccountId || accounts.data?.[0]?.id || 0);
      if (!accountId) throw new Error("Choose an account");
      if (!depAmount.trim()) throw new Error("Enter a deposit amount");
      return jobsApi.recordDeposit(
        workspaceId,
        jobId,
        {
          amount: depAmount.trim(),
          currency,
          deposit_date: depDate,
          money_account_id: accountId,
          notes: depNotes.trim() || undefined,
        },
        createIdempotencyKey(),
      );
    },
    onSuccess: () => {
      toast.success("Customer deposit recorded");
      setDepositOpen(false);
      setDepAmount("");
      setDepNotes("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.detail(workspaceId, jobId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const applyDepositAction = useMutation({
    mutationFn: () => {
      if (!applyInvoice) throw new Error("Choose an invoice");
      const depositId = Number(applyDepositId);
      if (!depositId) throw new Error("Choose a deposit");
      if (!applyAmount.trim()) throw new Error("Enter an amount to apply");
      return jobsApi.applyDepositToInvoice(workspaceId, applyInvoice.id, {
        job_deposit_id: depositId,
        amount: applyAmount.trim(),
        applied_date: today(),
      });
    },
    onSuccess: () => {
      toast.success("Deposit applied to invoice");
      setApplyInvoice(null);
      setApplyAmount("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.detail(workspaceId, jobId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const linkCostAction = useMutation({
    mutationFn: () => {
      const id = Number(costSourceId);
      if (!id) throw new Error("Choose or enter a record ID to link");
      return jobsApi.linkCost(workspaceId, jobId, { source_type: costSourceType, source_id: id });
    },
    onSuccess: () => {
      toast.success("Cost linked to job");
      setCostOpen(false);
      setCostSourceId("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.detail(workspaceId, jobId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const unlinkCostAction = useMutation({
    mutationFn: (linkId: number) => jobsApi.unlinkCost(workspaceId, jobId, linkId),
    onSuccess: () => {
      toast.success("Cost unlinked");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.detail(workspaceId, jobId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  if (jobQuery.isPending) {
    return (
      <Page>
        <PageHeader title="Job" />
        <div className="h-64 animate-pulse rounded-2xl bg-surface" aria-label="Loading job" />
      </Page>
    );
  }
  if (jobQuery.isError || !jobQuery.data) {
    return (
      <Alert
        status="error"
        title="Could not load job"
        description={jobQuery.error instanceof Error ? jobQuery.error.message : "Job not found."}
      />
    );
  }

  const detail = jobQuery.data;
  const fmt = (minor: string | number) => formatMinorAmount(minor, currency, 2);
  const availableDeposits = detail.deposits.filter(
    (d) => BigInt(String(d.amount_minor)) > BigInt(String(d.applied_minor)),
  );

  return (
    <Page>
      <div className="space-y-6">
        <PageHeader
          title={`${detail.job.job_number} · ${detail.job.title}`}
          description={`${detail.job.customer_name || "No customer"}${detail.job.due_date ? ` · Due ${formatDate(detail.job.due_date)}` : ""}`}
          back={<Link href="/jobs" className="inline-flex items-center gap-2 text-muted hover:text-foreground"><ArrowLeft /> Jobs</Link>}
          badge={<StatusBadge status={detail.job.status} />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <AppSelect
                aria-label="Job status"
                size="sm"
                className="w-36"
                options={JOB_STATUS_OPTIONS}
                selectedKey={detail.job.status}
                onSelectionChange={(key) => statusAction.mutate(key as JobStatus)}
              />
              <AppButton
                size="sm"
                variant="secondary"
                startContent={<HandCoins size={15} />}
                label="Record deposit"
                onPress={() => setDepositOpen(true)}
              />
              <Link href={`/invoices/new?job_id=${detail.job.id}`}>
                <AppButton size="sm" variant="primary" startContent={<Plus size={15} />} label="New invoice" />
              </Link>
            </div>
          }
        />

        <KpiRow>
          <KpiCard tone="accent" icon={Receipt} label="Invoiced income" value={fmt(detail.invoiced_income_minor)} hint={`Total billed: ${fmt(detail.invoiced_total_minor)}`} />
          <KpiCard icon={LinkSimple} label="Linked costs" value={fmt(detail.costs_total_minor)} hint={`${detail.costs.length} linked cost${detail.costs.length === 1 ? "" : "s"}`} />
          <KpiCard icon={ChartLineUp} label="Job profit" value={fmt(detail.profit_minor)} hint="Income minus linked costs" />
          <KpiCard icon={HandCoins} label="Customer deposits left" value={fmt(detail.deposits_left_minor)} hint={`Received ${fmt(detail.deposits_received_minor)} · Applied ${fmt(detail.deposits_applied_minor)}`} />
        </KpiRow>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Quote & Estimate vs Actual */}
          {detail.quote ? (
            <section className="rounded-2xl border border-border/70 bg-surface p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">Quote · {detail.quote.estimate_number}</h2>
                <StatusBadge status={detail.quote.status} />
              </div>
              {detail.estimate_vs_actual ? (
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-secondary/40 p-3 text-[12px]">
                  <div>
                    <p className="text-muted">Income</p>
                    <p className="font-semibold text-foreground tabular">{fmt(detail.estimate_vs_actual.actual_income_minor)}</p>
                    <p className="text-[11px] text-muted">Est. {fmt(detail.estimate_vs_actual.estimated_income_minor)}</p>
                  </div>
                  <div>
                    <p className="text-muted">Costs</p>
                    <p className="font-semibold text-foreground tabular">{fmt(detail.estimate_vs_actual.actual_cost_minor)}</p>
                    <p className="text-[11px] text-muted">Est. {fmt(detail.estimate_vs_actual.estimated_cost_minor)}</p>
                  </div>
                  <div>
                    <p className="text-muted">Profit</p>
                    <p className="font-semibold text-foreground tabular">{fmt(detail.estimate_vs_actual.actual_profit_minor)}</p>
                    <p className="text-[11px] text-muted">Est. {fmt(detail.estimate_vs_actual.estimated_profit_minor)}</p>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          <DataView title="Customer deposits" heading="Customer deposits" rows={detail.deposits}
            rowKey={(deposit) => deposit.id} selectable={false}
            searchPlaceholder="Search deposit date or notes"
            getSearchText={(deposit) => `${formatDate(deposit.deposit_date)} ${deposit.notes ?? ""}`}
            toolbarActions={<AppButton size="sm" variant="secondary" startContent={<Plus size={14} />} label="Deposit" onPress={() => setDepositOpen(true)} />}
            empty={<EmptyState icon={HandCoins} title="No deposits recorded" />}
            columns={[
              { key: "date", label: "Date", sortValue: (deposit) => deposit.deposit_date, render: (deposit) => formatDate(deposit.deposit_date) },
              { key: "notes", label: "Notes", render: (deposit) => deposit.notes || "—" },
              { key: "amount", label: "Amount", align: "right", render: (deposit) => fmt(deposit.amount_minor) },
              { key: "left", label: "Unapplied", align: "right", render: (deposit) => fmt((BigInt(deposit.amount_minor) - BigInt(deposit.applied_minor)).toString()) },
            ]}
          />

          <DataView title="Invoices" heading="Invoices" rows={detail.invoices}
            rowKey={(invoice) => invoice.id} selectable={false}
            searchPlaceholder="Search invoice number or status"
            getSearchText={(invoice) => `${invoice.invoice_number} ${invoice.status.replaceAll("_", " ")}`}
            toolbarActions={<Link className="text-sm font-semibold text-primary hover:underline" href={`/invoices/new?job_id=${detail.job.id}`}>New invoice</Link>}
            empty={<EmptyState icon={Receipt} title="No invoices linked to this job" />}
            columns={[
              { key: "number", label: "Invoice", render: (invoice) => <Link className="font-semibold hover:underline" href={`/invoices/${invoice.id}`}>{invoice.invoice_number}</Link> },
              { key: "status", label: "Status", render: (invoice) => <StatusBadge status={invoice.status} /> },
              { key: "paid", label: "Paid", align: "right", render: (invoice) => fmt(invoice.paid_amount_minor) },
              { key: "total", label: "Total", align: "right", render: (invoice) => fmt(invoice.total_amount_minor) },
              { key: "action", label: "", align: "right", render: (invoice) =>
                availableDeposits.length > 0 && (invoice.status === "finalized" || invoice.status === "partially_paid")
                  ? <AppButton size="sm" variant="secondary" label="Apply deposit" onPress={() => {
                      setApplyInvoice(invoice);
                      setApplyDepositId(String(availableDeposits[0].id));
                      setApplyAmount("");
                    }} />
                  : null },
            ]}
          />

          <DataView title="Linked costs" heading="Linked costs" rows={detail.costs}
            rowKey={(cost) => cost.id} selectable={false}
            searchPlaceholder="Search source or record number"
            getSearchText={(cost) => `${SOURCE_LABELS[cost.source_type] ?? cost.source_type} #${cost.source_id}`}
            toolbarActions={<AppButton size="sm" variant="secondary" startContent={<LinkSimple size={14} />} label="Link cost" onPress={() => setCostOpen(true)} />}
            empty={<EmptyState icon={LinkSimple} title="No costs linked" />}
            columns={[
              { key: "source", label: "Source", render: (cost) => `${SOURCE_LABELS[cost.source_type] ?? cost.source_type} #${cost.source_id}` },
              { key: "date", label: "Linked", render: (cost) => formatDate(cost.linked_at) },
              { key: "amount", label: "Amount", align: "right", render: (cost) => fmt(cost.amount_minor) },
              { key: "action", label: "", align: "right", render: (cost) =>
                <AppButton size="sm" variant="ghost" isIconOnly aria-label={`Unlink cost #${cost.source_id}`} onPress={() => unlinkCostAction.mutate(cost.id)}>
                  <Trash size={14} className="text-danger" />
                </AppButton> },
            ]}
          />
        </div>
      </div>

      {/* Record Deposit SideSheet */}
      <SideSheet
        isOpen={depositOpen}
        onClose={() => setDepositOpen(false)}
        title="Record customer deposit"
        description="Adds money to your account and records it as a customer deposit until invoiced."
        footer={
          <div className="flex justify-end gap-2">
            <AppButton variant="ghost" label="Cancel" onPress={() => setDepositOpen(false)} />
            <AppButton variant="primary" label="Save deposit" isLoading={recordDepositAction.isPending} onPress={() => recordDepositAction.mutate()} />
          </div>
        }
      >
        <div className="space-y-4">
          <MoneyInput label="Deposit amount" isRequired currency={currency} value={depAmount} onValueChange={setDepAmount} placeholder="0.00" />
          <AppInput label="Date received" type="date" isRequired value={depDate} onChange={(e) => setDepDate(e.target.value)} />
          <AppSelect
            label="Paid into account"
            isRequired
            options={accounts.options}
            selectedKey={depAccountId || accounts.options[0]?.key}
            onSelectionChange={setDepAccountId}
          />
          <AppInput label="Note (optional)" placeholder="e.g. 50% mobilisation deposit" value={depNotes} onChange={(e) => setDepNotes(e.target.value)} />
        </div>
      </SideSheet>

      {/* Apply Deposit to Invoice SideSheet */}
      <SideSheet
        isOpen={applyInvoice !== null}
        onClose={() => setApplyInvoice(null)}
        title="Apply customer deposit"
        description={applyInvoice ? `Apply a deposit toward ${applyInvoice.invoice_number}.` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <AppButton variant="ghost" label="Cancel" onPress={() => setApplyInvoice(null)} />
            <AppButton variant="primary" label="Apply deposit" isLoading={applyDepositAction.isPending} onPress={() => applyDepositAction.mutate()} />
          </div>
        }
      >
        <div className="space-y-4">
          <AppSelect
            label="Deposit"
            isRequired
            options={availableDeposits.map((d) => ({
              key: String(d.id),
              label: `${formatDate(d.deposit_date)} · ${fmt((BigInt(String(d.amount_minor)) - BigInt(String(d.applied_minor))).toString())} left`,
            }))}
            selectedKey={applyDepositId || undefined}
            onSelectionChange={setApplyDepositId}
          />
          <MoneyInput label="Amount to apply" isRequired currency={currency} value={applyAmount} onValueChange={setApplyAmount} placeholder="0.00" />
        </div>
      </SideSheet>

      {/* Link Cost SideSheet */}
      <SideSheet
        isOpen={costOpen}
        onClose={() => setCostOpen(false)}
        title="Link a cost to this job"
        description="Linking tags an existing expense or purchase to this job without posting again."
        footer={
          <div className="flex justify-end gap-2">
            <AppButton variant="ghost" label="Cancel" onPress={() => setCostOpen(false)} />
            <AppButton variant="primary" label="Link cost" isLoading={linkCostAction.isPending} onPress={() => linkCostAction.mutate()} />
          </div>
        }
      >
        <div className="space-y-4">
          <AppSelect
            label="Cost type"
            options={COST_SOURCE_OPTIONS}
            selectedKey={costSourceType}
            onSelectionChange={(key) => {
              setCostSourceType(key as typeof costSourceType);
              setCostSourceId("");
            }}
          />

          {costSourceType === "money_transaction" && (recentExpenses.data ?? []).length > 0 ? (
            <AppSelect
              label="Pick an expense"
              placeholder="Choose an expense"
              options={(recentExpenses.data ?? []).map((tx) => ({
                key: String(tx.id),
                label: `${tx.purpose || tx.counterparty_name || "Expense"} · ${formatMinorAmount(tx.amount_minor, tx.currency, tx.currency_exponent || 2)}`,
                description: `#${tx.id}`,
              }))}
              selectedKey={costSourceId || undefined}
              onSelectionChange={setCostSourceId}
            />
          ) : (
            <AppInput
              label="Record ID"
              isRequired
              placeholder="Enter the ID of the purchase, bill, or payout"
              value={costSourceId}
              onChange={(e) => setCostSourceId(e.target.value)}
            />
          )}
        </div>
      </SideSheet>
    </Page>
  );
}

export function JobDetailPage({ jobId }: { jobId: number }) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => (
        <JobDetailContent
          key={`${workspace.workspaceId}-${jobId}`}
          workspaceId={workspace.workspaceId}
          currency={workspace.currency}
          jobId={jobId}
        />
      )}
    </WorkspaceGate>
  );
}
