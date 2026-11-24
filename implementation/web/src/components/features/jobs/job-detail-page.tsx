"use client";

import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";

import { ArrowCounterClockwise, ChartLineUp, CheckCircle, HandCoins, LinkSimple, Pause, Play, Plus, Receipt, Trash, XCircle } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useRef, useState } from "react";

import { usePermission } from "@/components/auth/can";
import { PickerDrawer } from "@/components/ui/form-kit";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { KpiCard } from "@/components/ui/cards";
import { DetailsPanel, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, DocumentTabs, ItemsTable, SummaryRow } from "@/components/features/finance/document-page";

import { MoneyInput } from "@/components/ui/money-input";

import { FormDrawer } from "@/components/ui/form-drawer";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys, type JobStatus } from "@/lib/jobs";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { createIdempotencyKey } from "@/lib/utils";
import type { Invoice } from "@/types/finance";

const COST_SOURCE_OPTIONS = [
  { key: "money_transaction", label: "Expense (money out)" },
  { key: "purchase", label: "Purchase" },
  { key: "contractor_payout", label: "Helper / contractor payout" },
  { key: "supplier_bill", label: "Supplier bill" },
] as const;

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
  const router = useRouter();
  const params = useSearchParams();
  const canManage = usePermission(["invoices.create", "sales.create"]);
  const canExpense = usePermission("money.create");
  const canPurchase = usePermission("purchases.create");
  const canViewMoney = usePermission(["money.view", "money.create"]);
  const canViewPurchases = usePermission(["purchases.view", "purchases.create", "purchases.create_bill"]);
  const allowedSources = COST_SOURCE_OPTIONS.filter(({ key }) =>
    key === "money_transaction" || key === "contractor_payout" ? canViewMoney : canViewPurchases);
  const [addCostOpen, setAddCostOpen] = useState(params.get("add_cost") === "1" && canManage);
  const [completionOpen, setCompletionOpen] = useState(false);
  const [costSearch, setCostSearch] = useState("");
  const search = useDeferredValue(costSearch.trim());
  const queryClient = useQueryClient();

  const depositKey = useRef(createIdempotencyKey());
  const [depositOpen, setDepositOpen] = useState(false);
  const [depAmount, setDepAmount] = useState("");
  const [depDate, setDepDate] = useState(today());
  const [depAccountId, setDepAccountId] = useState("");
  const [depNotes, setDepNotes] = useState("");

  const [applyInvoice, setApplyInvoice] = useState<Invoice | null>(null);
  const [applyDepositId, setApplyDepositId] = useState("");
  const [applyAmount, setApplyAmount] = useState("");

  const [costOpen, setCostOpen] = useState(false);
  const [costSourceType, setCostSourceType] = useState<"money_transaction" | "purchase" | "contractor_payout" | "supplier_bill">(canViewMoney ? "money_transaction" : "purchase");

  const jobQuery = useQuery({
    queryKey: jobsKeys.detail(workspaceId, jobId),
    queryFn: () => jobsApi.get(workspaceId, jobId),
  });

  const costsQuery = useQuery({
    queryKey: [...jobsKeys.detail(workspaceId, jobId), "cost-candidates", costSourceType, search],
    queryFn: () => jobsApi.costCandidates(workspaceId, jobId, costSourceType, search),
    enabled: costOpen && canManage && allowedSources.some(({ key }) => key === costSourceType),
  });

  const statusAction = useMutation({
    mutationFn: (status: JobStatus) => jobsApi.update(workspaceId, jobId, { status }),
    onSuccess: () => {
      toast.success("Job status updated");
      setCompletionOpen(false);
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const recordDepositAction = useMutation({
    mutationFn: () => {
      const accountId = Number(depAccountId || 0);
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
        depositKey.current,
      );
    },
    onSuccess: () => {
      toast.success("Customer deposit recorded");
      depositKey.current = createIdempotencyKey();
      setDepositOpen(false);
      setDepAmount("");
      setDepNotes("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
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
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const linkCostAction = useMutation({
    mutationFn: (sourceId: number) => jobsApi.linkCost(workspaceId, jobId, { source_type: costSourceType, source_id: sourceId }),
    onSuccess: () => {
      toast.success("Cost linked to job");
      setCostOpen(false);
      setCostSearch("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const unlinkCostAction = useMutation({
    mutationFn: (linkId: number) => jobsApi.unlinkCost(workspaceId, jobId, linkId),
    onSuccess: () => {
      toast.success("Cost unlinked");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const back = { href: "/jobs", label: "Jobs" };
  if (jobQuery.isPending) return <DocumentSkeleton />;
  if (jobQuery.isError || !jobQuery.data) {
    return <DocumentError back={back} message={jobQuery.error instanceof Error ? jobQuery.error.message : "Job not found."} />;
  }

  const detail = jobQuery.data;
  const fmt = (minor: string | number) => formatMinorAmount(minor, currency, 2);
  const availableDeposits = detail.deposits.filter(
    (d) => BigInt(String(d.amount_minor)) > BigInt(String(d.applied_minor)),
  );
  const status = detail.job.status;
  const active = status === "open" || status === "in_progress" || status === "on_hold";
  const newCostOptions = [
    ...(canExpense ? [{ id: "/expenses/new", label: "Expense" }, { id: "/people/contractors/new", label: "Pay a helper" }] : []),
    ...(canPurchase ? [{ id: "/purchases/new", label: "Purchase" }] : []),
  ];
  const applyButton = (invoice: (typeof detail.invoices)[number]) =>
    availableDeposits.length > 0 && (invoice.status === "finalized" || invoice.status === "partially_paid")
      ? <AppButton size="sm" variant="secondary" label="Apply deposit" onPress={() => {
          setApplyInvoice(invoice);
          setApplyDepositId(String(availableDeposits[0].id));
          setApplyAmount("");
        }} />
      : null;
  const unlinkButton = (linkId: number, sourceId: number) => (
    <AppButton size="sm" variant="ghost" isIconOnly aria-label={`Unlink cost #${sourceId}`} onPress={() => unlinkCostAction.mutate(linkId)}>
      <Trash size={14} className="text-danger" />
    </AppButton>
  );
  const evsa = detail.estimate_vs_actual;

  return (
    <>
      <DocumentShell
        back={back}
        title={`${detail.job.job_number} · ${detail.job.title}`}
        subtitle={[detail.job.customer_name || "No customer", detail.job.due_date ? `Due ${formatDate(detail.job.due_date)}` : null].filter(Boolean).join(" · ")}
        status={<StatusBadge status={status} />}
        actions={
          <DocumentActions
            primary={canManage ? <AppButton startContent={<Plus weight="bold" />} label="New invoice" onPress={() => router.push(`/invoices/new?job_id=${detail.job.id}`)} /> : undefined}
            more={[
              canManage && newCostOptions.length > 0 && { key: "add-cost", label: "Add cost", icon: <Plus />, onClick: () => setAddCostOpen(true) },
              canManage && { key: "deposit", label: "Record deposit", icon: <HandCoins />, onClick: () => setDepositOpen(true) },
              canManage && allowedSources.length > 0 && { key: "cost", label: "Link an existing cost", icon: <LinkSimple />, onClick: () => setCostOpen(true) },
              canManage && (status === "open" || status === "on_hold") && { key: "start", label: "Mark in progress", icon: <Play />, onClick: () => statusAction.mutate("in_progress") },
              canManage && active && status !== "on_hold" && { key: "hold", label: "Put on hold", icon: <Pause />, onClick: () => statusAction.mutate("on_hold") },
              canManage && active && { key: "complete", label: "Mark completed", icon: <CheckCircle />, onClick: () => {
                if (BigInt(detail.deposits_left_minor) > BigInt(0)) setCompletionOpen(true);
                else statusAction.mutate("completed");
              } },
              canManage && !active && { key: "reopen", label: "Reopen job", icon: <ArrowCounterClockwise />, onClick: () => statusAction.mutate("open") },
              canManage && active && { key: "cancel", label: "Cancel job", icon: <XCircle />, danger: true, onClick: () => statusAction.mutate("cancelled") },
            ]}
          />
        }
        kpis={<>
          <KpiCard tone="accent" icon={Receipt} label="Invoiced income" value={fmt(detail.invoiced_income_minor)} hint={`Total billed ${fmt(detail.invoiced_total_minor)}`} />
          <KpiCard icon={LinkSimple} label="Linked costs" value={fmt(detail.costs_total_minor)} hint={`${detail.costs.length} cost${detail.costs.length === 1 ? "" : "s"}`} />
          <KpiCard icon={ChartLineUp} label="Job profit" value={fmt(detail.profit_minor)} hint="Income minus costs" />
          <KpiCard icon={HandCoins} label="Deposits left" value={fmt(detail.deposits_left_minor)} hint={`${fmt(detail.deposits_applied_minor)} applied`} />
        </>}
        aside={<>
          <DetailsPanel>
            <SummaryRow label="Customer">{detail.job.customer_name || "—"}</SummaryRow>
            {detail.job.start_date ? <SummaryRow label="Start">{formatDate(detail.job.start_date)}</SummaryRow> : null}
            {detail.job.due_date ? <SummaryRow label="Due">{formatDate(detail.job.due_date)}</SummaryRow> : null}
            <SummaryRow label="Status"><StatusBadge status={status} /></SummaryRow>
            {detail.job.notes ? <SummaryRow label="Notes">{detail.job.notes}</SummaryRow> : null}
          </DetailsPanel>
          {detail.quote ? (
            <DetailsPanel title={`Quote · ${detail.quote.estimate_number}`} action={<StatusBadge status={detail.quote.status} />}>
              {evsa ? <>
                <SummaryRow label="Income">{fmt(evsa.actual_income_minor)} <span className="text-muted">of {fmt(evsa.estimated_income_minor)}</span></SummaryRow>
                <SummaryRow label="Costs">{fmt(evsa.actual_cost_minor)} <span className="text-muted">of {fmt(evsa.estimated_cost_minor)}</span></SummaryRow>
                <SummaryRow label="Profit">{fmt(evsa.actual_profit_minor)} <span className="text-muted">of {fmt(evsa.estimated_profit_minor)}</span></SummaryRow>
              </> : <SummaryRow label="Estimate">—</SummaryRow>}
              {detail.quote.cost_lines?.map((section) => (
                <SummaryRow key={section.section} label={section.label}>{section.cost_minor === null ? "—" : fmt(section.cost_minor)}</SummaryRow>
              ))}
              <Link href={`/quotes/${detail.quote.id}`} className="text-sm font-medium hover:underline">View quotation</Link>
            </DetailsPanel>
          ) : null}
        </>}
      >
        <DocumentTabs tabs={[
          {
            key: "invoices", label: "Invoices", count: detail.invoices.length,
            content: (
              <ItemsTable
                rows={detail.invoices}
                rowKey={(invoice) => invoice.id}
                empty="No invoices for this job yet."
                columns={[
                  { key: "number", label: "Invoice", render: (invoice) => <Link className="font-medium hover:underline" href={`/invoices/${invoice.id}`}>{invoice.invoice_number}</Link> },
                  { key: "status", label: "Status", render: (invoice) => <StatusBadge status={invoice.status} /> },
                  { key: "paid", label: "Paid", align: "right", render: (invoice) => <span className="tabular text-muted">{fmt(invoice.paid_amount_minor)}</span> },
                  { key: "total", label: "Total", align: "right", render: (invoice) => <span className="tabular font-semibold">{fmt(invoice.total_amount_minor)}</span> },
                  { key: "action", label: "", align: "right", render: (invoice) => applyButton(invoice) },
                ]}
                card={(invoice) => ({ title: <Link href={`/invoices/${invoice.id}`}>{invoice.invoice_number}</Link>, sub: invoice.status.replaceAll("_", " "), amount: fmt(invoice.total_amount_minor), action: applyButton(invoice) })}
              />
            ),
          },
          {
            key: "deposits", label: "Deposits", count: detail.deposits.length,
            content: (
              <ItemsTable
                rows={detail.deposits}
                rowKey={(deposit) => deposit.id}
                empty="No deposits yet."
                columns={[
                  { key: "date", label: "Date", render: (deposit) => formatDate(deposit.deposit_date) },
                  { key: "notes", label: "Note", render: (deposit) => <span className="text-muted">{deposit.notes || "—"}</span> },
                  { key: "left", label: "Unapplied", align: "right", render: (deposit) => <span className="tabular text-muted">{fmt((BigInt(deposit.amount_minor) - BigInt(deposit.applied_minor)).toString())}</span> },
                  { key: "amount", label: "Amount", align: "right", render: (deposit) => <span className="tabular font-semibold">{fmt(deposit.amount_minor)}</span> },
                ]}
                card={(deposit) => ({ title: formatDate(deposit.deposit_date), sub: deposit.notes || undefined, amount: fmt(deposit.amount_minor) })}
              />
            ),
          },
          {
            key: "costs", label: "Costs", count: detail.costs.length,
            content: (
              <ItemsTable
                rows={detail.costs}
                rowKey={(cost) => cost.id}
                empty="No costs linked yet."
                columns={[
                  { key: "source", label: "Source", render: (cost) => <span className="font-medium">{SOURCE_LABELS[cost.source_type] ?? cost.source_type} #{cost.source_id}</span> },
                  { key: "date", label: "Linked", render: (cost) => <span className="text-muted">{formatDate(cost.linked_at)}</span> },
                  { key: "amount", label: "Amount", align: "right", render: (cost) => <span className="tabular font-semibold">{fmt(cost.amount_minor)}</span> },
                  { key: "action", label: "", align: "right", render: (cost) => unlinkButton(cost.id, cost.source_id) },
                ]}
                card={(cost) => ({ title: `${SOURCE_LABELS[cost.source_type] ?? cost.source_type} #${cost.source_id}`, sub: formatDate(cost.linked_at), amount: fmt(cost.amount_minor), action: unlinkButton(cost.id, cost.source_id) })}
              />
            ),
          },
        ]} />
      </DocumentShell>

      <FormDrawer
        isOpen={depositOpen}
        onOpenChange={setDepositOpen}
        title="Record customer deposit"
        submitLabel="Save deposit" isSubmitting={recordDepositAction.isPending}
        onSubmit={() => recordDepositAction.mutate()}
      >
        <div className="space-y-4">
          <MoneyInput label="Deposit amount" isRequired currency={currency} value={depAmount} onValueChange={setDepAmount} placeholder="0.00" />
          <AppInput label="Date received" type="date" isRequired value={depDate} onChange={(e) => setDepDate(e.target.value)} />
          <PaymentAccountPicker workspaceId={workspaceId} currency={currency} label="Paid into account"
            value={depAccountId} onChange={setDepAccountId} isRequired />
          <AppInput label="Note (optional)" placeholder="e.g. 50% mobilisation deposit" value={depNotes} onChange={(e) => setDepNotes(e.target.value)} />
        </div>
      </FormDrawer>

      <FormDrawer
        isOpen={applyInvoice !== null}
        onOpenChange={(open) => { if (!open) setApplyInvoice(null); }}
        title="Apply customer deposit"
        submitLabel="Apply deposit" isSubmitting={applyDepositAction.isPending}
        onSubmit={() => applyDepositAction.mutate()}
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
      </FormDrawer>

      <PickerDrawer title="Add cost" isOpen={addCostOpen} onOpenChange={setAddCostOpen}
        items={newCostOptions} searchPlaceholder="Search cost type"
        onSelect={(item) => router.push(`${item.id}?job_id=${jobId}`)} />

      <PickerDrawer title="Link an existing cost" isOpen={costOpen} onOpenChange={setCostOpen}
        searchPlaceholder="Search cost description or reference" onSearchChange={setCostSearch}
        isLoading={costsQuery.isFetching || linkCostAction.isPending}
        emptyText={costsQuery.isError ? "Could not load costs" : "No matching unlinked costs"}
        items={(costsQuery.data ?? []).map((cost) => ({
          id: String(cost.source_id), label: cost.label, description: formatDate(cost.date),
          meta: formatMinorAmount(cost.amount_minor, cost.currency, cost.exponent),
        }))}
        onSelect={(item) => linkCostAction.mutate(Number(item.id))}
        footer={<AppSelect label="Cost type" options={allowedSources} selectedKey={costSourceType}
          onSelectionChange={(key) => setCostSourceType(key as typeof costSourceType)} />} />

      <ConfirmDialog isOpen={completionOpen} onOpenChange={setCompletionOpen}
        title="Complete this job?" description={`${fmt(detail.deposits_left_minor)} in customer deposits is still unapplied.`}
        confirmLabel="Mark completed" isLoading={statusAction.isPending}
        onConfirm={() => statusAction.mutate("completed")} />
    </>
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
