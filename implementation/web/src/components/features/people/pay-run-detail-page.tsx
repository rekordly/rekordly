"use client";

// One pay run: who was paid, how much, and what was withheld.
// Drafts continue in the pay run form; paid runs can be exported or voided.

import { Bank, Coins, DownloadSimple, HandCoins, PencilSimple, Prohibit, UsersFour } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DetailsPanel,
  DocumentActions,
  DocumentError,
  DocumentShell,
  DocumentSkeleton,
  DocumentTabs,
  ItemsTable,
  SummaryRow,
} from "@/components/features/finance/document-page";
import { StatusBadge, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type PayRunLine } from "@/lib/people";

import { downloadTransferList } from "./payroll-export";

const big = (value: string | number | null | undefined) => {
  const raw = String(value ?? "0");
  return /^-?\d+$/.test(raw) ? BigInt(raw) : BigInt(0);
};

function lineAmounts(line: PayRunLine) {
  const deductions = big(line.paye_minor) + big(line.pension_minor) + big(line.nhf_minor) + big(line.other_deductions_minor);
  return { gross: big(line.base_pay_minor) + big(line.bonus_minor), deductions, net: big(line.net_pay_minor) };
}

function PayRunDetailContent({ workspaceId, payRunId }: { workspaceId: number; payRunId: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);
  const [voidOpen, setVoidOpen] = useState(false);
  const detail = useQuery({
    queryKey: peopleKeys.payRun(workspaceId, payRunId),
    queryFn: () => peopleApi.getPayRun(workspaceId, payRunId),
  });

  const exportAction = useMutation({
    mutationFn: () => downloadTransferList(workspaceId, payRunId, detail.data?.pay_run.currency_exponent ?? 2),
    onSuccess: () => toast.success("Transfer list downloaded"),
    onError: (error: Error) => toast.danger(error.message),
  });
  const voidAction = useMutation({
    mutationFn: () => peopleApi.voidPayRun(workspaceId, payRunId, "Voided from payroll page"),
    onSuccess: () => {
      toast.success("Pay run voided and reversed");
      setVoidOpen(false);
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRuns(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRun(workspaceId, payRunId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (error: Error) => toast.danger(error.message),
  });

  const back = { href: "/people/payroll", label: "Payroll" };
  if (detail.isPending) return <DocumentSkeleton />;
  if (detail.isError) return <DocumentError back={back} message={detail.error.message} />;

  const { pay_run: run, lines } = detail.data;
  const money = (minor: bigint | string | number) => formatMinorAmount(String(minor), run.currency, run.currency_exponent);
  const deductions = lines.reduce((sum, line) => sum + lineAmounts(line).deductions, BigInt(0));
  const account = accounts.options.find((option) => option.key === String(run.money_account_id ?? ""))?.label;
  const editHref = `/people/payroll/${run.id}/edit`;

  return (
    <>
      <DocumentShell
        back={back}
        title={`${formatDate(run.period_start)} – ${formatDate(run.period_end)}`}
        subtitle={`Pay run #${run.id} · ${run.status === "draft" ? "Pay date" : "Paid"} ${formatDate(run.pay_date)}`}
        status={<StatusBadge status={run.status} />}
        actions={
          <DocumentActions
            primary={run.status === "draft"
              ? <AppButton startContent={<PencilSimple />} label="Continue pay run" onPress={() => router.push(editHref)} />
              : undefined}
            more={[
              run.status !== "voided" && { key: "export", label: "Download transfer list", icon: <DownloadSimple />, onClick: () => exportAction.mutate() },
              run.status === "paid" && { key: "void", label: "Void pay run", icon: <Prohibit />, danger: true, onClick: () => setVoidOpen(true) },
            ]}
          />
        }
        kpis={<>
          <KpiCard tone="accent" icon={HandCoins} label="Net pay" value={money(run.net_total_minor)} hint="Paid to staff" />
          <KpiCard icon={Coins} label="Gross pay" value={money(run.gross_total_minor)} hint="Salaries and wages" />
          <KpiCard icon={Bank} label="Deductions" value={money(deductions)} hint="PAYE, pension, NHF" />
          <KpiCard icon={UsersFour} label="Staff" value={String(lines.length)} hint={lines.length === 1 ? "person paid" : "people paid"} />
        </>}
        aside={
          <DetailsPanel>
            <SummaryRow label="Period">{formatDate(run.period_start)} – {formatDate(run.period_end)}</SummaryRow>
            <SummaryRow label="Pay date">{formatDate(run.pay_date)}</SummaryRow>
            <SummaryRow label="Paid from">{account ?? "—"}</SummaryRow>
            <SummaryRow label="Status"><StatusBadge status={run.status} /></SummaryRow>
            {run.void_reason ? <SummaryRow label="Void reason">{run.void_reason}</SummaryRow> : null}
          </DetailsPanel>
        }
      >
        <DocumentTabs
          tabs={[{
            key: "staff",
            label: "Staff",
            count: lines.length,
            content: (
              <ItemsTable<PayRunLine>
                rows={lines}
                rowKey={(line) => line.id}
                empty="No staff on this pay run."
                columns={[
                  { key: "staff", label: "Staff", render: (line) => <span className="font-medium">{line.staff_name}</span> },
                  { key: "gross", label: "Gross", align: "right", render: (line) => <span className="tabular">{money(lineAmounts(line).gross)}</span> },
                  { key: "deductions", label: "Deductions", align: "right", render: (line) => <span className="tabular text-muted">{money(lineAmounts(line).deductions)}</span> },
                  { key: "net", label: "Net pay", align: "right", render: (line) => <span className="tabular font-semibold">{money(line.net_pay_minor)}</span> },
                ]}
                card={(line) => ({
                  title: line.staff_name,
                  sub: `Gross ${money(lineAmounts(line).gross)} · Deductions ${money(lineAmounts(line).deductions)}`,
                  amount: money(line.net_pay_minor),
                })}
                total={{ label: "Net pay", amount: money(run.net_total_minor) }}
              />
            ),
          }]}
        />
      </DocumentShell>

      <ConfirmDialog
        isOpen={voidOpen}
        onOpenChange={setVoidOpen}
        title="Void this pay run?"
        description="A reversing entry is posted and the account balance is restored."
        confirmLabel="Void pay run"
        isLoading={voidAction.isPending}
        onConfirm={() => voidAction.mutate()}
      />
    </>
  );
}

export function PayRunDetailPage({ payRunId }: { payRunId: number }) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <PayRunDetailContent key={`${workspace.workspaceId}-${payRunId}`} workspaceId={workspace.workspaceId} payRunId={payRunId} />}
    </WorkspaceGate>
  );
}
