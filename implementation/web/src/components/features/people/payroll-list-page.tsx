"use client";

import { Bank, HandCoins, Plus, UsersFour } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { KpiCard } from "@/components/ui/cards";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { StatusBadge, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { peopleApi, peopleKeys, type PayRun } from "@/lib/people";

function PayrollListContent({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const runsQuery = useQuery({
    queryKey: peopleKeys.payRuns(workspaceId),
    queryFn: () => peopleApi.listPayRuns(workspaceId),
  });

  const paidRuns = (runsQuery.data ?? []).filter((run) => run.status === "paid");
  const latest = paidRuns.reduce<PayRun | undefined>((best, run) => (!best || run.pay_date > best.pay_date ? run : best), undefined);
  const runMoney = (minor: string) => formatMinorAmount(minor, latest?.currency ?? paidRuns[0]?.currency ?? "NGN", latest?.currency_exponent ?? 2);

  return (
    <Page>
      <PageHeader
        title="Payroll"
        description="Pay staff and keep PAYE, pension and NHF in order."
        actions={
          <HeaderActions
            items={[{ key: "staff", label: "Manage staff", icon: <UsersFour />, href: "/people/staff" }]}
            primary={<AppButton startContent={<Plus weight="bold" />} label="New pay run" onPress={() => router.push("/people/payroll/new")} />}
          />
        }
      />

      <KpiRow>
        <KpiCard tone="accent" icon={UsersFour} label="Draft pay runs" loading={runsQuery.isPending}
          value={runsQuery.data?.filter((run) => run.status === "draft").length.toString() ?? "—"} />
        <KpiCard icon={UsersFour} label="Paid runs on record" loading={runsQuery.isPending}
          value={runsQuery.data?.filter((run) => run.status === "paid").length.toString() ?? "—"} />
        <KpiCard icon={HandCoins} label="Last net pay" loading={runsQuery.isPending}
          value={latest ? runMoney(String(latest.net_total_minor)) : "—"} hint={latest ? `Paid ${formatDate(latest.pay_date)}` : "No paid runs yet"} />
        <KpiCard icon={Bank} label="Deductions withheld" loading={runsQuery.isPending}
          value={runMoney(sumMinor(paidRuns.map((run) => run.deductions_total_minor)))} hint="PAYE, pension and NHF on paid runs" />
      </KpiRow>

      <DataView<PayRun>
        selectable={false}
        title="Pay runs"
        rows={runsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={runsQuery.isPending}
        isError={runsQuery.isError}
        searchPlaceholder="Search pay date or status"
        getSearchText={(row) => `${row.pay_date} ${row.status}`}
        empty={
          <EmptyState
            icon={UsersFour}
            title="No pay runs yet"
            description="Create a pay run to pay your staff and record statutory deductions."
            action={
              <Link href="/people/payroll/new">
                <AppButton startContent={<Plus weight="bold" />} label="New pay run" />
              </Link>
            }
          />
        }
        columns={[
          {
            key: "period",
            label: "Period",
            render: (row) => (
              <Link href={`/people/payroll/${row.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                {formatDate(row.period_start)} – {formatDate(row.period_end)}
              </Link>
            ),
          },
          { key: "pay_date", label: "Pay date", render: (row) => formatDate(row.pay_date) },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          {
            key: "gross",
            label: "Gross",
            align: "right",
            render: (row) => <span className="tabular">{formatMinorAmount(row.gross_total_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          {
            key: "net",
            label: "Net paid",
            align: "right",
            render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.net_total_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
        ]}
        renderCard={(row) => (
          <Link href={`/people/payroll/${row.id}`} className="block">
            <RecordCard
              icon={<UsersFour size={18} aria-hidden="true" />}
              iconClassName="bg-primary-soft text-primary"
              reference={formatDate(row.pay_date)}
              title={`${formatDate(row.period_start)} – ${formatDate(row.period_end)}`}
              amount={formatMinorAmount(row.net_total_minor, row.currency, row.currency_exponent || 2)}
              status={<StatusBadge status={row.status} />}
              meta={[
                { label: "Gross", value: formatMinorAmount(row.gross_total_minor, row.currency, row.currency_exponent || 2) },
                { label: "Deductions", value: formatMinorAmount(row.deductions_total_minor, row.currency, row.currency_exponent || 2) },
              ]}
            />
          </Link>
        )}
      />
    </Page>
  );
}

export function PayrollListPage() {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <PayrollListContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}
    </WorkspaceGate>
  );
}
