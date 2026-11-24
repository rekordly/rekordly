"use client";

import { ArrowCounterClockwise, ArrowUUpLeft, Clock, FileText, Wallet } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";

import { StatusBadge, WorkspaceGate } from "./shared";

export function ReturnsHistoryPage() {
  return <WorkspaceGate businessOnly>{({ workspaceId }) => <Page>
    <PageHeader title="Returns & refunds" back={<Link href="/sales">Sales</Link>} />
    <AdjustmentHistory workspaceId={workspaceId} showStats />
  </Page>}</WorkspaceGate>;
}

export function AdjustmentHistory({ workspaceId, customerId, invoiceId, showReturns = !invoiceId, showStats = false }: {
  workspaceId: number;
  customerId?: number;
  invoiceId?: number;
  showReturns?: boolean;
  showStats?: boolean;
}) {
  const router = useRouter();
  const returns = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "adjustment-returns", customerId, invoiceId, showStats],
    queryFn: async () => showStats ? financeApi.listSalesReturnsWithSummary(workspaceId) : {
      sales_returns: await financeApi.listSalesReturns(workspaceId, { limit: 200, customer_id: customerId, invoice_id: invoiceId }),
      summary: undefined,
    },
    enabled: showReturns,
  });
  const debitNotes = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "adjustment-debit-notes", customerId, invoiceId],
    queryFn: () => financeApi.listDebitNotes(workspaceId, { limit: 100, customer_id: customerId, invoice_id: invoiceId }),
    enabled: Boolean(customerId || invoiceId),
  });
  const rows = returns.data?.sales_returns ?? [];
  const stats = returns.data?.summary;
  const counts = (predicate: (row: (typeof rows)[number]) => boolean) => String(rows.filter(predicate).length);
  return <>
    {showStats && <KpiRow>
      <KpiCard tone="accent" icon={ArrowUUpLeft} label={stats ? "Return and refund records" : "Recent return and refund records"} value={returns.isError ? "—" : String(stats?.total ?? rows.length)} loading={returns.isPending} />
      <KpiCard icon={ArrowCounterClockwise} label="Refunds paid" value={returns.isError ? "—" : String(stats?.refunded ?? counts((row) => row.status === "refunded"))} loading={returns.isPending} />
      <KpiCard icon={Clock} label="Refunds pending" value={returns.isError ? "—" : String(stats?.pending ?? counts((row) => row.status === "issued" && row.action_taken === "refund_later"))} loading={returns.isPending} />
      <KpiCard icon={Wallet} label="Store credits issued" value={returns.isError ? "—" : String(stats?.credited ?? counts((row) => row.status === "issued" && row.action_taken === "customer_credit"))} loading={returns.isPending} />
    </KpiRow>}
    {showReturns && <DataView selectable={false} title="Returns & refunds" rows={rows} rowKey={(row) => row.id}
      isLoading={returns.isPending} isError={returns.isError}
      searchPlaceholder="Search reference, customer or reason" getSearchText={(row) => `${row.return_number} ${row.customer_name} ${row.reason}`}
      empty={<EmptyState icon={ArrowUUpLeft} title="No returns or refunds" />}
      columns={[
        { key: "number", label: "Reference", render: (row) => {
          const href = row.sale_id ? `/sales/${row.sale_id}` : row.invoice_id ? `/invoices/${row.invoice_id}` : null;
          return href ? <Link className="font-medium hover:underline" href={href}>{row.return_number}</Link> : row.return_number;
        } },
        { key: "customer", label: "Customer", render: (row) => row.customer_name },
        { key: "date", label: "Date", render: (row) => formatDate(row.return_date) },
        { key: "reason", label: "Reason", render: (row) => row.reason },
        { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
        { key: "total", label: "Amount", align: "right", render: (row) => formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent) },
      ]}
      renderCard={(row) => <RecordCard icon={<ArrowUUpLeft />} title={row.return_number}
        onView={row.sale_id ? () => router.push(`/sales/${row.sale_id}`) : row.invoice_id ? () => router.push(`/invoices/${row.invoice_id}`) : undefined}
        reference={row.customer_name} status={<StatusBadge status={row.status} />}
        amount={formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent)} />} />}
    {Boolean(customerId || invoiceId) && <DataView selectable={false} title="Debit notes" rows={debitNotes.data ?? []} rowKey={(row) => row.id}
      isLoading={debitNotes.isPending} isError={debitNotes.isError}
      searchPlaceholder="Search debit notes" getSearchText={(row) => `${row.debit_note_number} ${row.reason ?? ""}`}
      empty={<EmptyState icon={FileText} title="No debit notes" />}
      columns={[
        { key: "number", label: "Debit note", render: (row) => row.invoice_id && !invoiceId ? <Link href={`/invoices/${row.invoice_id}`}>{row.debit_note_number}</Link> : row.debit_note_number },
        { key: "date", label: "Date", render: (row) => formatDate(row.issue_date) },
        { key: "reason", label: "Reason", render: (row) => row.reason || "—" },
        { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
        { key: "total", label: "Amount", align: "right", render: (row) => formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent) },
      ]}
      renderCard={(row) => <RecordCard icon={<FileText />} title={row.debit_note_number}
        reference={formatDate(row.issue_date)} status={<StatusBadge status={row.status} />}
        amount={formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent)} />} />}
  </>;
}
