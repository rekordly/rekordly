"use client";

import { HandCoins, Plus, Prohibit } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys } from "@/lib/jobs";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type ContractorPayout } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function ContractorsContent({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);

  const [drawerOpen, setDrawerOpen] = useState(searchParams.get("new") === "1");
  const [voiding, setVoiding] = useState<ContractorPayout | null>(null);

  const [personName, setPersonName] = useState("");
  const [workDesc, setWorkDesc] = useState("");
  const [payoutDate, setPayoutDate] = useState(today());
  const [gross, setGross] = useState("");
  const [wht, setWht] = useState("");
  const [accountId, setAccountId] = useState("");
  const [jobId, setJobId] = useState("");

  const payoutsQuery = useQuery({
    queryKey: peopleKeys.contractors(workspaceId),
    queryFn: () => peopleApi.listContractorPayouts(workspaceId),
  });

  const jobsQuery = useQuery({
    queryKey: jobsKeys.list(workspaceId),
    queryFn: () => jobsApi.list(workspaceId, { limit: 50 }),
    enabled: drawerOpen,
  });

  const createAction = useMutation({
    mutationFn: () => {
      const acc = Number(accountId || accounts.data?.[0]?.id || 0);
      if (!acc) throw new Error("Choose an account");
      if (!personName.trim() || !workDesc.trim() || !gross.trim()) {
        throw new Error("Fill in person, work done, and amount");
      }
      return peopleApi.createContractorPayout(
        workspaceId,
        {
          person_name: personName.trim(),
          work_description: workDesc.trim(),
          payout_date: payoutDate,
          gross: gross.trim(),
          wht: wht.trim() || "0",
          currency,
          money_account_id: acc,
          job_id: jobId ? Number(jobId) : 0,
        },
        createIdempotencyKey(),
      );
    },
    onSuccess: () => {
      toast.success("Helper payout recorded");
      setDrawerOpen(false);
      setPersonName("");
      setWorkDesc("");
      setGross("");
      setWht("");
      setJobId("");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.contractors(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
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

  return (
    <Page>
      <PageHeader
        title="Contractors & helpers"
        description="Pay casual helpers, artisans, or contractors, with optional WHT and job cost linking."
        actions={<AppButton startContent={<Plus weight="bold" />} label="Pay a helper" onPress={() => setDrawerOpen(true)} />}
      />

      <DataView<ContractorPayout>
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
            action={<AppButton startContent={<Plus weight="bold" />} label="Pay a helper" onPress={() => setDrawerOpen(true)} />}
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

      <FormDrawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Pay a helper"
        description="Posts as Contractors and casual labour, and tracks any WHT you need to remit."
        submitLabel="Record payout"
        isSubmitting={createAction.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          createAction.mutate();
        }}
      >
        <div className="space-y-4">
          <AppInput label="Who did you pay?" isRequired autoFocus placeholder="e.g. Musa Carpenter" value={personName} onChange={(e) => setPersonName(e.target.value)} />
          <AppInput label="What work did they do?" isRequired placeholder="e.g. Roof framing, shop painting" value={workDesc} onChange={(e) => setWorkDesc(e.target.value)} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <MoneyInput label="Gross amount" isRequired currency={currency} value={gross} onValueChange={setGross} placeholder="0.00" />
            <MoneyInput label="WHT withheld (optional)" currency={currency} value={wht} onValueChange={setWht} placeholder="0.00" />
          </div>
          <AppInput label="Date paid" type="date" isRequired value={payoutDate} onChange={(e) => setPayoutDate(e.target.value)} />
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Paid from account</label>
            <select
              value={accountId || String(accounts.data?.[0]?.id ?? "")}
              onChange={(e) => setAccountId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              {(accounts.data ?? []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Link to a job (optional)</label>
            <select
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              <option value="">Not linked to a job</option>
              {(jobsQuery.data ?? []).map((j) => (
                <option key={j.id} value={j.id}>
                  {j.job_number} · {j.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </FormDrawer>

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
      {(workspace) => <ContractorsContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}
