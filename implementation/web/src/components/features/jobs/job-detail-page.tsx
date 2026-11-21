"use client";

import { ArrowLeft, HandCoins, LinkSimple, Plus, Receipt, Trash } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { MoneyInput } from "@/components/ui/money-input";
import { Page } from "@/components/ui/page";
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
    return <p className="py-12 text-center text-[14px] text-muted">Loading job…</p>;
  }
  if (jobQuery.isError || !jobQuery.data) {
    return (
      <Alert
        status="danger"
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
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link href="/jobs" className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-foreground">
              <ArrowLeft size={14} weight="bold" />
              Back to jobs
            </Link>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[24px] font-bold tracking-[-0.02em] text-foreground">
                {detail.job.job_number} · {detail.job.title}
              </h1>
              <StatusBadge status={detail.job.status} />
            </div>
            <p className="mt-1 text-[14px] text-muted">
              {detail.job.customer_name || "No customer"}
              {detail.job.due_date ? ` · Due ${formatDate(detail.job.due_date)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Job status"
              value={detail.job.status}
              onChange={(e) => statusAction.mutate(e.target.value as JobStatus)}
              className="field-shell h-10 rounded-xl px-3 text-[13px] font-medium text-foreground"
            >
              {JOB_STATUS_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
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
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-border/70 bg-surface p-4">
            <p className="text-[12px] font-medium text-muted">Invoiced income</p>
            <p className="mt-1 tabular text-[20px] font-bold text-foreground">{fmt(detail.invoiced_income_minor)}</p>
            <p className="mt-0.5 text-[11px] text-muted">Total billed: {fmt(detail.invoiced_total_minor)}</p>
          </div>
          <div className="rounded-2xl border border-border/70 bg-surface p-4">
            <p className="text-[12px] font-medium text-muted">Linked costs</p>
            <p className="mt-1 tabular text-[20px] font-bold text-foreground">{fmt(detail.costs_total_minor)}</p>
            <p className="mt-0.5 text-[11px] text-muted">{detail.costs.length} linked cost{detail.costs.length === 1 ? "" : "s"}</p>
          </div>
          <div className="rounded-2xl border border-border/70 bg-surface p-4">
            <p className="text-[12px] font-medium text-muted">Job profit</p>
            <p className="mt-1 tabular text-[20px] font-bold text-foreground">{fmt(detail.profit_minor)}</p>
            <p className="mt-0.5 text-[11px] text-muted">Income minus linked costs</p>
          </div>
          <div className="rounded-2xl border border-border/70 bg-surface p-4">
            <p className="text-[12px] font-medium text-muted">Customer deposits left</p>
            <p className="mt-1 tabular text-[20px] font-bold text-foreground">{fmt(detail.deposits_left_minor)}</p>
            <p className="mt-0.5 text-[11px] text-muted">
              Received {fmt(detail.deposits_received_minor)} · Applied {fmt(detail.deposits_applied_minor)}
            </p>
          </div>
        </div>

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

          {/* Deposits Card */}
          <section className="rounded-2xl border border-border/70 bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">Customer deposits</h2>
                <p className="text-[12px] text-muted">Held as money owed to the customer until applied to an invoice.</p>
              </div>
              <AppButton size="sm" variant="ghost" startContent={<Plus size={14} />} label="Deposit" onPress={() => setDepositOpen(true)} />
            </div>
            {detail.deposits.length === 0 ? (
              <p className="text-[13px] text-muted">No deposits recorded yet.</p>
            ) : (
              <div className="divide-y divide-border/50">
                {detail.deposits.map((dep) => {
                  const left = BigInt(String(dep.amount_minor)) - BigInt(String(dep.applied_minor));
                  return (
                    <div key={dep.id} className="flex items-center justify-between gap-2 py-2.5 text-[13px]">
                      <div>
                        <p className="font-medium text-foreground">{formatDate(dep.deposit_date)}</p>
                        {dep.notes ? <p className="text-[12px] text-muted">{dep.notes}</p> : null}
                      </div>
                      <div className="text-right tabular">
                        <p className="font-semibold text-foreground">{fmt(dep.amount_minor)}</p>
                        <p className="text-[11px] text-muted">Left: {fmt(left.toString())}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Invoices Card */}
          <section className="rounded-2xl border border-border/70 bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">Invoices</h2>
                <p className="text-[12px] text-muted">Bill the client and apply deposits here.</p>
              </div>
              <Link href={`/invoices/new?job_id=${detail.job.id}`}>
                <AppButton size="sm" variant="ghost" startContent={<Receipt size={14} />} label="New invoice" />
              </Link>
            </div>
            {detail.invoices.length === 0 ? (
              <p className="text-[13px] text-muted">No invoices linked to this job yet.</p>
            ) : (
              <div className="divide-y divide-border/50">
                {detail.invoices.map((inv) => {
                  const canApply =
                    availableDeposits.length > 0 &&
                    (inv.status === "finalized" || inv.status === "partially_paid");
                  return (
                    <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">{inv.invoice_number}</span>
                          <StatusBadge status={inv.status} />
                        </div>
                        <p className="text-[12px] text-muted">
                          Paid {fmt(inv.paid_amount_minor)} of {fmt(inv.total_amount_minor)}
                        </p>
                      </div>
                      {canApply ? (
                        <AppButton
                          size="sm"
                          variant="secondary"
                          label="Apply deposit"
                          onPress={() => {
                            setApplyInvoice(inv);
                            setApplyDepositId(String(availableDeposits[0].id));
                            setApplyAmount("");
                          }}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Linked Costs Card */}
          <section className="rounded-2xl border border-border/70 bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">Linked costs</h2>
                <p className="text-[12px] text-muted">Tag expenses, purchases, bills, or helper payouts to this job.</p>
              </div>
              <AppButton size="sm" variant="ghost" startContent={<LinkSimple size={14} />} label="Link cost" onPress={() => setCostOpen(true)} />
            </div>
            {detail.costs.length === 0 ? (
              <p className="text-[13px] text-muted">No costs linked yet.</p>
            ) : (
              <div className="divide-y divide-border/50">
                {detail.costs.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 py-2.5 text-[13px]">
                    <div>
                      <p className="font-medium text-foreground">
                        {SOURCE_LABELS[c.source_type] ?? c.source_type} #{c.source_id}
                      </p>
                      <p className="text-[11px] text-muted">Linked {formatDate(c.linked_at)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="tabular font-semibold text-foreground">{fmt(c.amount_minor)}</span>
                      <AppButton
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        aria-label="Unlink cost"
                        onPress={() => unlinkCostAction.mutate(c.id)}
                      >
                        <Trash size={14} className="text-danger" />
                      </AppButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Record Deposit SideSheet */}
      <SideSheet
        isOpen={depositOpen}
        onOpenChange={setDepositOpen}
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
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Paid into account</label>
            <select
              value={depAccountId || String(accounts.data?.[0]?.id ?? "")}
              onChange={(e) => setDepAccountId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              {(accounts.data ?? []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency})
                </option>
              ))}
            </select>
          </div>
          <AppInput label="Note (optional)" placeholder="e.g. 50% mobilisation deposit" value={depNotes} onChange={(e) => setDepNotes(e.target.value)} />
        </div>
      </SideSheet>

      {/* Apply Deposit to Invoice SideSheet */}
      <SideSheet
        isOpen={applyInvoice !== null}
        onOpenChange={(open) => !open && setApplyInvoice(null)}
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
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Deposit</label>
            <select
              value={applyDepositId}
              onChange={(e) => setApplyDepositId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              {availableDeposits.map((d) => {
                const left = BigInt(String(d.amount_minor)) - BigInt(String(d.applied_minor));
                return (
                  <option key={d.id} value={d.id}>
                    {formatDate(d.deposit_date)} · {fmt(left.toString())} left
                  </option>
                );
              })}
            </select>
          </div>
          <MoneyInput label="Amount to apply" isRequired currency={currency} value={applyAmount} onValueChange={setApplyAmount} placeholder="0.00" />
        </div>
      </SideSheet>

      {/* Link Cost SideSheet */}
      <SideSheet
        isOpen={costOpen}
        onOpenChange={setCostOpen}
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
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Cost type</label>
            <select
              value={costSourceType}
              onChange={(e) => {
                setCostSourceType(e.target.value as typeof costSourceType);
                setCostSourceId("");
              }}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              <option value="money_transaction">Expense (money out)</option>
              <option value="purchase">Purchase</option>
              <option value="contractor_payout">Helper / contractor payout</option>
              <option value="supplier_bill">Supplier bill</option>
            </select>
          </div>

          {costSourceType === "money_transaction" && (recentExpenses.data ?? []).length > 0 ? (
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-foreground">Pick an expense</label>
              <select
                value={costSourceId}
                onChange={(e) => setCostSourceId(e.target.value)}
                className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
              >
                <option value="">Choose an expense…</option>
                {(recentExpenses.data ?? []).map((tx) => (
                  <option key={tx.id} value={tx.id}>
                    #{tx.id} · {tx.purpose || tx.counterparty_name || "Expense"} · {formatMinorAmount(tx.amount_minor, tx.currency, tx.currency_exponent || 2)}
                  </option>
                ))}
              </select>
            </div>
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
