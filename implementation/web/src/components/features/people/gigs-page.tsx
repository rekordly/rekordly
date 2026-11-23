"use client";

import { CheckCircle, Clock, HandCoins, Plus, Receipt } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { KpiCard } from "@/components/ui/cards";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { SideSheet } from "@/components/ui/side-sheet";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { minorToMajorInput } from "@/lib/documents-editor";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type Gig } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

const STATUS_TABS = [
  { key: "all", label: "All gigs" },
  { key: "promised", label: "Promised" },
  { key: "invoiced", label: "Invoiced" },
  { key: "paid", label: "Paid" },
];

function GigsContent({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);

  const [statusFilter, setStatusFilter] = useState("all");
  const [drawerOpen, setDrawerOpen] = useState(searchParams.get("new") === "1");

  const [title, setTitle] = useState("");
  const [clientName, setClientName] = useState("");
  const [amount, setAmount] = useState("");
  const [platformFee, setPlatformFee] = useState("");
  const [status, setStatus] = useState<"promised" | "invoiced">("promised");
  const [dueDate, setDueDate] = useState("");

  // Mark paid sheet
  const [payingGig, setPayingGig] = useState<Gig | null>(null);
  const [paidDate, setPaidDate] = useState(today());
  const [paidFee, setPaidFee] = useState("");
  const [paidAccountId, setPaidAccountId] = useState("");

  const gigsQuery = useQuery({
    queryKey: peopleKeys.gigs(workspaceId, statusFilter === "all" ? undefined : statusFilter),
    queryFn: () => peopleApi.listGigs(workspaceId, statusFilter === "all" ? undefined : statusFilter),
  });

  const createAction = useMutation({
    mutationFn: () => {
      if (!title.trim() || !amount.trim()) throw new Error("Enter a gig title and amount");
      return peopleApi.createGig(
        workspaceId,
        {
          title: title.trim(),
          client_name: clientName.trim() || "Client",
          amount: amount.trim(),
          platform_fee: platformFee.trim() || "0",
          currency,
          status,
          due_date: dueDate || undefined,
        },
        createIdempotencyKey(),
      );
    },
    onSuccess: () => {
      toast.success("Gig saved");
      setDrawerOpen(false);
      setTitle("");
      setClientName("");
      setAmount("");
      setPlatformFee("");
      setDueDate("");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.gigs(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const markPaidAction = useMutation({
    mutationFn: () => {
      if (!payingGig) throw new Error("Choose a gig");
      const acc = Number(paidAccountId || accounts.data?.[0]?.id || 0);
      if (!acc) throw new Error("Choose an account");
      return peopleApi.markGigPaid(workspaceId, payingGig.id, {
        money_account_id: acc,
        paid_date: paidDate,
        platform_fee: paidFee.trim() || "0",
      });
    },
    onSuccess: () => {
      toast.success("Gig marked paid and added to your account");
      setPayingGig(null);
      void queryClient.invalidateQueries({ queryKey: peopleKeys.gigs(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const rowActions = (row: Gig) => (
    <AppRowActions
      ariaLabel="Gig actions"
      items={[
        {
          key: "mark_paid",
          label: "Mark paid",
          icon: <CheckCircle size={16} />,
          disabled: row.status === "paid" || row.status === "cancelled",
          onClick: () => {
            setPayingGig(row);
            setPaidDate(today());
            setPaidFee(minorToMajorInput(row.platform_fee_minor, row.currency_exponent || 2));
            setPaidAccountId(String(accounts.data?.[0]?.id ?? ""));
          },
        },
      ]}
    />
  );

  return (
    <Page>
      <PageHeader
        title="Gigs"
        description="Track side jobs and freelance work. Nothing hits your balance until you mark a gig paid."
        actions={<AppButton startContent={<Plus weight="bold" />} label="New gig" onPress={() => setDrawerOpen(true)} />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={HandCoins} label="Gigs in view" loading={gigsQuery.isPending}
          value={gigsQuery.data?.length.toString() ?? "—"} />
        <KpiCard icon={CheckCircle} label="Paid gigs in this view" loading={gigsQuery.isPending}
          value={gigsQuery.data?.filter((gig) => gig.status === "paid").length.toString() ?? "—"} />
        <KpiCard icon={Clock} label="Waiting to be paid" loading={gigsQuery.isPending}
          value={formatMinorAmount(sumMinor((gigsQuery.data ?? []).filter((gig) => gig.status === "promised" || gig.status === "invoiced").map((gig) => gig.amount_minor)), currency, gigsQuery.data?.[0]?.currency_exponent || 2)}
          hint="Promised or invoiced" />
        <KpiCard icon={Receipt} label="Platform fees" loading={gigsQuery.isPending}
          value={formatMinorAmount(sumMinor((gigsQuery.data ?? []).filter((gig) => gig.status === "paid").map((gig) => gig.platform_fee_minor)), currency, gigsQuery.data?.[0]?.currency_exponent || 2)}
          hint="On paid gigs in this view" />
      </KpiRow>

      <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-border/40 pb-3">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
              statusFilter === tab.key
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted hover:bg-surface-secondary hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <DataView<Gig>
        selectable={false}
        title="Gigs"
        rows={gigsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={gigsQuery.isPending}
        isError={gigsQuery.isError}
        searchPlaceholder="Search gig or client"
        getSearchText={(row) => `${row.title} ${row.client_name}`}
        empty={
          <EmptyState
            icon={Receipt}
            title="No gigs yet"
            description="Add a freelance job or side hustle to keep track of who owes you."
            action={<AppButton startContent={<Plus weight="bold" />} label="New gig" onPress={() => setDrawerOpen(true)} />}
          />
        }
        columns={[
          { key: "title", label: "Gig", render: (row) => <span className="font-semibold text-foreground">{row.title}</span> },
          { key: "client", label: "Client", render: (row) => row.client_name },
          { key: "due", label: "Due / paid", render: (row) => (row.paid_date ? formatDate(row.paid_date) : row.due_date ? formatDate(row.due_date) : "—") },
          {
            key: "amount",
            label: "Amount",
            align: "right",
            render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.amount_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "actions", label: "", align: "right", render: rowActions },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<Receipt size={18} aria-hidden="true" />}
            iconClassName="bg-primary-soft text-primary"
            reference={row.client_name}
            title={row.title}
            amount={formatMinorAmount(row.amount_minor, row.currency, row.currency_exponent || 2)}
            status={<StatusBadge status={row.status} />}
            meta={[
              { label: "Platform fee", value: formatMinorAmount(row.platform_fee_minor, row.currency, row.currency_exponent || 2) },
              { label: "Date", value: row.paid_date ? formatDate(row.paid_date) : row.due_date ? formatDate(row.due_date) : "Not set" },
            ]}
            actions={rowActions(row)}
          />
        )}
      />

      <FormDrawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="New gig"
        description="Track promised or invoiced freelance work. Mark it paid when the money lands."
        submitLabel="Save gig"
        isSubmitting={createAction.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          createAction.mutate();
        }}
      >
        <div className="space-y-4">
          <AppInput label="What is the gig?" isRequired autoFocus placeholder="e.g. Logo design, Event MC" value={title} onChange={(e) => setTitle(e.target.value)} />
          <AppInput label="Client" placeholder="e.g. Upwork, Chidi Ventures" value={clientName} onChange={(e) => setClientName(e.target.value)} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MoneyInput label="Agreed amount" isRequired currency={currency} value={amount} onValueChange={setAmount} placeholder="0.00" />
            <MoneyInput label="Platform fee (optional)" currency={currency} value={platformFee} onValueChange={setPlatformFee} placeholder="0.00" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppSelect
              label="Status"
              options={[
                { key: "promised", label: "Promised" },
                { key: "invoiced", label: "Invoiced" },
              ]}
              selectedKey={status}
              onSelectionChange={(key) => setStatus(key as "promised" | "invoiced")}
            />
            <AppInput label="Expected date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>
      </FormDrawer>

      <SideSheet
        isOpen={payingGig !== null}
        onClose={() => setPayingGig(null)}
        title="Mark gig paid"
        description={payingGig ? `Record payment for "${payingGig.title}".` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <AppButton variant="ghost" label="Cancel" onPress={() => setPayingGig(null)} />
            <AppButton variant="primary" label="Confirm payment" isLoading={markPaidAction.isPending} onPress={() => markPaidAction.mutate()} />
          </div>
        }
      >
        <div className="space-y-4">
          <AppInput label="Date paid" type="date" isRequired value={paidDate} onChange={(e) => setPaidDate(e.target.value)} />
          <AppSelect
            label="Paid into account"
            isRequired
            options={accounts.options}
            selectedKey={paidAccountId || accounts.options[0]?.key}
            onSelectionChange={setPaidAccountId}
          />
          <MoneyInput
            label="Platform fee deducted (optional)"
            description="e.g. Upwork or Fiverr fee. Logged separately as Platform fees."
            currency={payingGig?.currency || currency}
            value={paidFee}
            onValueChange={setPaidFee}
            placeholder="0.00"
          />
        </div>
      </SideSheet>
    </Page>
  );
}

export function GigsPage() {
  return (
    <WorkspaceGate>
      {(workspace) => <GigsContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}
