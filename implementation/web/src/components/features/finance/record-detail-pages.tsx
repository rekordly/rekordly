"use client";

import { FileText, Receipt } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { DetailList, EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";

import { DocumentError, DocumentSkeleton } from "./document-page";
import { StatusBadge, useAccountOptions, useCategoryOptions, WorkspaceGate } from "./shared";

export function MoneyRecordPage({ id, income }: { id: number; income: boolean }) {
  return <WorkspaceGate>{({ workspaceId }) => <PermissionGuard permission="money.view">
    <MoneyRecord key={workspaceId} workspaceId={workspaceId} id={id} income={income} />
  </PermissionGuard>}</WorkspaceGate>;
}

function MoneyRecord({ workspaceId, id, income }: { workspaceId: number; id: number; income: boolean }) {
  const direction = income ? "money_in" : "money_out";
  const kind = income ? "Income" : "Expense";
  const back = { href: income ? "/income" : "/expenses", label: income ? "Income" : "Expenses" };
  const query = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "transaction", id],
    queryFn: () => moneyApi.getTransaction(workspaceId, id),
  });
  const categories = useCategoryOptions(workspaceId, direction);
  const accounts = useAccountOptions(workspaceId);
  const record = query.data?.transaction;
  if (query.isPending) return <DocumentSkeleton />;
  if (!record || record.direction !== direction) return <DocumentError back={back} message={query.error?.message ?? "This record could not be found."} />;

  const category = categories.find(({ key }) => key === String(record.category_id))?.label;
  const purpose = record.purpose !== "other" ? record.purpose : undefined;
  const title = income ? record.counterparty_name : purpose || category;

  return <Page>
    <PageHeader title={title || `${kind} #${id}`} back={<Link href={back.href}>{back.label}</Link>}
      badge={<StatusBadge status={record.status} />} />
    <KpiRow>
      <KpiCard tone="accent" icon={Receipt} label={!income && record.status === "posted" ? "Amount paid" : `${kind} amount`} value={formatMinorAmount(record.amount_minor, record.currency, record.currency_exponent)} />
    </KpiRow>
    <DetailList items={[
      { label: "Date", value: formatDate(record.effective_date) },
      { label: "Category", value: category ?? "—" },
      { label: "Supplier", value: record.counterparty_name, hidden: income || !record.counterparty_name },
      { label: "Account", value: accounts.data?.find((account) => account.id === record.money_account_id)?.name ?? "—" },
      { label: "Purpose", value: record.purpose || "—" },
      { label: "Reference", value: record.reference, hidden: !record.reference },
      { label: "Notes", value: record.notes, hidden: !record.notes },
    ]} />
  </Page>;
}

export function InvoiceRecordPage({ id }: { id: number }) {
  return <WorkspaceGate businessOnly>{({ workspaceId }) => <PermissionGuard permission={["invoices.view", "sales.view"]}>
    <InvoiceRecord key={workspaceId} workspaceId={workspaceId} id={id} />
  </PermissionGuard>}</WorkspaceGate>;
}

function InvoiceRecord({ workspaceId, id }: { workspaceId: number; id: number }) {
  const back = { href: "/invoices", label: "Invoices" };
  const canEdit = usePermission(["invoices.create", "sales.create"]);
  const query = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "invoice", id],
    queryFn: () => financeApi.getInvoice(workspaceId, id),
  });
  if (query.isPending) return <DocumentSkeleton />;
  if (!query.data) return <DocumentError back={back} message={query.error?.message ?? "Invoice could not be found."} />;
  const { invoice, items, payments } = query.data;
  const money = (amount: string | number) => formatMinorAmount(amount, invoice.currency, invoice.currency_exponent);
  return <Page>
    <PageHeader title={invoice.invoice_number} description={invoice.customer_name}
      back={<Link href={back.href}>{back.label}</Link>} badge={<StatusBadge status={invoice.status} />}
      actions={canEdit && invoice.status === "draft" ? <Link className="font-medium text-primary hover:underline" href={`/invoices/${id}/edit`}>Edit draft</Link> : undefined} />
    <KpiRow>
      <KpiCard tone="accent" icon={FileText} label="Total" value={money(invoice.total_amount_minor)} />
      <KpiCard icon={Receipt} label="Paid" value={money(invoice.paid_amount_minor)} />
      <KpiCard icon={Receipt} label="Subtotal" value={money(invoice.subtotal_minor)} />
      <KpiCard icon={Receipt} label="Tax" value={money(invoice.tax_amount_minor)} />
    </KpiRow>
    <DetailList items={[
      { label: "Customer", value: invoice.customer_id ? <Link href={`/customers/${invoice.customer_id}`} className="font-medium text-foreground hover:underline">{invoice.customer_name}</Link> : invoice.customer_name },
      { label: "Issued", value: formatDate(invoice.issue_date) },
      { label: "Due", value: formatDate(invoice.due_date) },
      { label: "Notes", value: invoice.notes, hidden: !invoice.notes },
      { label: "Terms", value: invoice.terms, hidden: !invoice.terms },
    ]} />
    <DataView selectable={false} title="Invoice items" rows={items ?? []} rowKey={(row) => row.id}
      searchPlaceholder="Search invoice items" getSearchText={(row) => row.description}
      empty={<EmptyState icon={FileText} title="No invoice items" />}
      columns={[
        { key: "description", label: "Item", render: (row) => row.description },
        { key: "quantity", label: "Quantity", render: (row) => row.quantity },
        { key: "price", label: "Unit price", align: "right", render: (row) => money(row.unit_price_minor) },
        { key: "amount", label: "Amount", align: "right", render: (row) => money(row.amount_minor) },
      ]}
      renderCard={(row) => <RecordCard icon={<FileText />} title={row.description} amount={money(row.amount_minor)}
        meta={[{ label: "Quantity", value: row.quantity }]} />} />
    <DataView selectable={false} title="Invoice payments"
      rows={(payments ?? []).map(({ payment }) => payment)} rowKey={(row) => row.id}
      searchPlaceholder="Search payments" getSearchText={(row) => `${row.reference ?? ""} ${row.payment_date} ${row.status}`}
      empty={<EmptyState icon={Receipt} title="No payments recorded" />}
      columns={[
        { key: "date", label: "Date", render: (row) => formatDate(row.payment_date) },
        { key: "reference", label: "Reference", render: (row) => row.reference || "—" },
        { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
        { key: "amount", label: "Amount", align: "right", render: (row) => formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent) },
      ]}
      renderCard={(row) => <RecordCard icon={<Receipt />} title={row.reference || "Payment"}
        reference={formatDate(row.payment_date)} status={<StatusBadge status={row.status} />}
        amount={formatMinorAmount(row.total_amount_minor, row.currency, row.currency_exponent)} />} />
  </Page>;
}
