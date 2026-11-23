"use client";

import { Bank, Coins, HandCoins, Plus, Prohibit } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useRef, useState } from "react";

import { ContactPicker, type ContactValue } from "@/components/pickers/contact-picker";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { PermissionGuard, usePermission } from "@/components/auth/can";
import { KpiCard } from "@/components/ui/cards";
import { EntityField, PickerDrawer, RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys } from "@/lib/jobs";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type ContractorPayout } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function ContractorsContent({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const queryClient = useQueryClient();

  const [voiding, setVoiding] = useState<ContractorPayout | null>(null);

  const payoutsQuery = useQuery({
    queryKey: peopleKeys.contractors(workspaceId),
    queryFn: () => peopleApi.listContractorPayouts(workspaceId),
  });

  const voidAction = useMutation({
    mutationFn: (id: number) => peopleApi.voidContractorPayout(workspaceId, id, "Voided from Contractors page"),
    onSuccess: () => {
      toast.success("Payout voided and reversed");
      setVoiding(null);
      void queryClient.invalidateQueries({ queryKey: peopleKeys.contractors(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const rowActions = (row: ContractorPayout) => (
    <AppRowActions
      ariaLabel="Payout actions"
      items={[
        {
          key: "void",
          label: "Void payout",
          icon: <Prohibit size={16} />,
          danger: true,
          disabled: row.status === "voided",
          onClick: () => setVoiding(row),
        },
      ]}
    />
  );

  const paidPayouts = (payoutsQuery.data ?? []).filter((row) => row.status === "paid");
  const payoutMoney = (minor: string) => formatMinorAmount(minor, paidPayouts[0]?.currency ?? "NGN", paidPayouts[0]?.currency_exponent || 2);

  return (
    <Page>
      <PageHeader
        title="Contractors & helpers"
        description="Pay casual helpers, artisans, or contractors, with optional WHT and job cost linking."
        actions={canWrite && <AppButton startContent={<Plus weight="bold" />} label="Pay a helper" onPress={() => router.push("/people/contractors/new")} />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={HandCoins} label="Posted payouts" loading={payoutsQuery.isPending}
          value={payoutsQuery.data?.filter((row) => row.status === "paid").length.toString() ?? "—"} />
        <KpiCard icon={HandCoins} label="Payouts on record" loading={payoutsQuery.isPending}
          value={payoutsQuery.data?.length.toString() ?? "—"} />
        <KpiCard icon={Coins} label="Paid out" loading={payoutsQuery.isPending}
          value={payoutMoney(sumMinor(paidPayouts.map((row) => row.net_minor)))} hint="Net, after WHT" />
        <KpiCard icon={Bank} label="WHT withheld" loading={payoutsQuery.isPending}
          value={payoutMoney(sumMinor(paidPayouts.map((row) => row.wht_minor)))} hint="To remit to tax office" />
      </KpiRow>

      <DataView<ContractorPayout>
        selectable={false}
        title="Contractor payouts"
        rows={payoutsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={payoutsQuery.isPending}
        isError={payoutsQuery.isError}
        searchPlaceholder="Search person or work done"
        getSearchText={(row) => `${row.person_name} ${row.work_description}`}
        empty={
          <EmptyState
            icon={HandCoins}
            title="No helper payouts yet"
            description="Record one-off payments to artisans, delivery riders, or freelance helpers."
            action={canWrite ? <AppButton startContent={<Plus weight="bold" />} label="Pay a helper" onPress={() => router.push("/people/contractors/new")} /> : undefined}
          />
        }
        columns={[
          { key: "person", label: "Person", render: (row) => <span className="font-semibold text-foreground">{row.person_name}</span> },
          { key: "work", label: "Work done", render: (row) => row.work_description },
          { key: "date", label: "Date", render: (row) => formatDate(row.payout_date) },
          {
            key: "gross",
            label: "Gross",
            align: "right",
            render: (row) => <span className="tabular">{formatMinorAmount(row.gross_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          {
            key: "net",
            label: "Net paid",
            align: "right",
            render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.net_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "actions", label: "", align: "right", render: rowActions },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<HandCoins size={18} aria-hidden="true" />}
            iconClassName="bg-primary-soft text-primary"
            reference={formatDate(row.payout_date)}
            title={row.person_name}
            amount={formatMinorAmount(row.net_minor, row.currency, row.currency_exponent || 2)}
            status={<StatusBadge status={row.status} />}
            meta={[
              { label: "Work", value: row.work_description },
              { label: "WHT", value: formatMinorAmount(row.wht_minor, row.currency, row.currency_exponent || 2) },
            ]}
            actions={rowActions(row)}
          />
        )}
      />



      <ConfirmDialog
        isOpen={voiding !== null}
        onOpenChange={(open) => !open && setVoiding(null)}
        title="Void this payout?"
        description="A reversing entry will be posted and your account balance restored."
        confirmLabel="Void payout"
        isLoading={voidAction.isPending}
        onConfirm={() => voiding && voidAction.mutate(voiding.id)}
      />
    </Page>
  );
}

export function ContractorsPage() {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <ContractorsContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}
    </WorkspaceGate>
  );
}

function NewRecord({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requestKey = useRef(createIdempotencyKey());
  const searchParams = useSearchParams();
  const accounts = useAccountOptions(workspaceId);
  const [payee, setPayee] = useState<ContactValue | null>(null);
  const [workDesc, setWorkDesc] = useState("");
  const [payoutDate, setPayoutDate] = useState(today());
  const [gross, setGross] = useState("");
  const [wht, setWht] = useState("");
  const [accountId, setAccountId] = useState("");
  const [jobId, setJobId] = useState(searchParams.get("job_id")?.match(/^\d+$/)?.[0] ?? "");

  const [jobsOpen, setJobsOpen] = useState(false);
  const [jobSearch, setJobSearch] = useState("");
  const search = useDeferredValue(jobSearch.trim());
  const jobsQuery = useQuery({
    queryKey: jobsKeys.list(workspaceId, undefined, search),
    queryFn: () => jobsApi.list(workspaceId, { search, limit: 100 }),
    enabled: jobsOpen,
  });
  const selectedJob = useQuery({
    queryKey: [...jobsKeys.all(workspaceId), "picker-job", jobId],
    queryFn: () => jobsApi.get(workspaceId, Number(jobId)),
    enabled: Boolean(jobId),
  });
  const job = selectedJob.data?.job;

  const createAction = useMutation({
    mutationFn: () => {
      const acc = Number(accountId || accounts.data?.[0]?.id || 0);
      if (!acc) throw new Error("Choose an account");
      if (!payee || !workDesc.trim() || !gross.trim()) {
        throw new Error("Fill in person, work done, and amount");
      }
      return peopleApi.createContractorPayout(
        workspaceId,
        {
          counterparty_id: Number(payee.id),
          person_name: payee.name,
          work_description: workDesc.trim(),
          payout_date: payoutDate,
          gross: gross.trim(),
          wht: wht.trim() || "0",
          currency,
          money_account_id: acc,
          job_id: jobId ? Number(jobId) : 0,
        },
        requestKey.current,
      );
    },
    onSuccess: () => {
      toast.success("Helper payout recorded");
      router.push("/people/contractors");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.contractors(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  return (
    <RecordFormFlow title="Pay a helper" back={{ href: "/people/contractors", label: "Contractors & helpers" }}
      aside={<SummaryPanel rows={[{ label: "Payee", value: payee?.name ?? "—" }]}
        total={{ label: "Gross amount", value: gross ? `${currency} ${gross}` : "—" }} />}
      pending={createAction.isPending} submitLabel="Record payout"
      onSubmit={() => createAction.mutate()}
      steps={[
        { label: "Payee and work", validate: () => {
          if (payee && workDesc.trim()) return true;
          toast.danger("Choose a payee and describe the work");
          return false;
        }, fields: <>
          <ContactPicker workspaceId={workspaceId} kind="suppliers" label="Payee" value={payee} onChange={setPayee} />
          <EntityField label="Linked job (optional)" placeholder="Choose a job"
            value={jobId ? (job ? `${job.job_number} · ${job.title}` : `Job #${jobId}`) : undefined}
            meta={job?.customer_name || undefined} onOpen={() => setJobsOpen(true)} onClear={() => setJobId("")} />
          <PickerDrawer title="Link a job" isOpen={jobsOpen} onOpenChange={setJobsOpen}
            searchPlaceholder="Search job number or title" onSearchChange={setJobSearch}
            items={(jobsQuery.data ?? []).map((item) => ({
              id: String(item.id),
              label: `${item.job_number} · ${item.title}`,
              description: item.customer_name || undefined,
            }))}
            selectedId={jobId} onSelect={(item) => setJobId(item.id)}
            isLoading={jobsQuery.isFetching} emptyText={jobsQuery.isError ? "Jobs could not be loaded." : "No jobs found."} />
          <AppInput label="What work did they do?" isRequired placeholder="e.g. Roof framing, shop painting" value={workDesc} onChange={(e) => setWorkDesc(e.target.value)} />
        </> },
        { label: "Amount", validate: () => {
          if (gross.trim()) return true;
          toast.danger("Enter the gross payout amount");
          return false;
        }, fields: <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MoneyInput label="Gross amount" isRequired currency={currency} value={gross} onValueChange={setGross} placeholder="0.00" />
            <MoneyInput label="WHT withheld (optional)" currency={currency} value={wht} onValueChange={setWht} placeholder="0.00" />
          </div>
        </> },
        { label: "Payment", fields: <>
          <AppInput label="Date paid" type="date" isRequired value={payoutDate} onChange={(e) => setPayoutDate(e.target.value)} />
          <AppSelect
            label="Paid from account"
            isRequired
            options={accounts.options}
            selectedKey={accountId || accounts.options[0]?.key}
            onSelectionChange={setAccountId}
          />
        </> },
      ]}
    />
  );
}

export function ContractorNewPage() {
  return <WorkspaceGate businessOnly>{(workspace) => (
    <PermissionGuard permission="money.create"><NewRecord key={workspace.workspaceId} {...workspace} /></PermissionGuard>
  )}</WorkspaceGate>;
}
