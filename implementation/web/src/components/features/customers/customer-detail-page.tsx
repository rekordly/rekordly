"use client";

// Customer page: who they are, what they owe, what they've prepaid, and their
// invoices, sales, wallet activity and store orders.

import { CreditCard, FileText, HandCoins, PencilSimple, Plus, Printer, Receipt, ShareNetwork, Wallet } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AdjustmentHistory } from "@/components/features/finance/adjustment-history";
import { DetailsPanel, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, DocumentTabs, ItemsTable, SummaryRow } from "@/components/features/finance/document-page";
import { CustomerStoreOrders } from "@/components/features/store/customer-store-orders";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { capitalise, formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";

import { RecordStatus } from "../finance/record-status";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { ContactEditDrawer } from "./contact-edit-drawer";
import { CustomerDepositDrawer } from "./customer-deposit-drawer";
import { CustomerShareDrawer } from "./customer-share-drawer";
import { CustomerStatement } from "./customer-statement";

const toBig = (value: string | number | null | undefined) => {
  const raw = String(value ?? "0").trim();
  return /^-?\d+$/.test(raw) ? BigInt(raw) : BigInt(0);
};

function CustomerDetailContent({ workspaceId, currency: workspaceCurrency, customerId }: WorkspaceInfo & { customerId: number }) {
  const canSell = usePermission("sales.create");
  const canInvoice = usePermission("invoices.create");
  const [editOpen, setEditOpen] = useState(false);
  const [depositOpen, setDepositOpen] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const detail = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "customer-detail", customerId],
    queryFn: () => financeApi.getCustomerDetail(workspaceId, customerId),
  });
  const ledger = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "wallet-ledger", customerId],
    queryFn: () => financeApi.listWalletLedger(workspaceId, customerId),
    enabled: detail.isSuccess,
  });

  const back = { href: "/customers", label: "Customers" };

  if (detail.isPending) return <DocumentSkeleton />;
  if (detail.isError || !detail.data) {
    return <DocumentError back={back} message={detail.error instanceof Error ? detail.error.message : "This customer could not be loaded."} />;
  }

  const { customer, wallet, credit } = detail.data;
  const invoices = detail.data.invoices ?? [];
  const sales = detail.data.sales ?? [];
  const currency = detail.data.currency || workspaceCurrency || "NGN";
  const money = (minor: string | number | bigint | null | undefined, exponent = 2, code = currency) =>
    formatMinorAmount(String(minor ?? "0"), code, exponent);

  const invoiced = invoices.reduce((sum, invoice) => sum + toBig(invoice.total_amount_minor), BigInt(0));
  const paid = invoices.reduce((sum, invoice) => sum + toBig(invoice.paid_amount_minor), BigInt(0));
  const owed = invoiced - paid + toBig(customer.opening_balance_minor);
  const walletExponent = wallet?.currency_exponent || 2;
  const wallets = ledger.data ?? [];

  return (
    <>
      <DocumentShell
        back={back}
        title={customer.name}
        subtitle={[customer.phone, customer.email].filter(Boolean).join(" · ") || undefined}
        actions={
          <DocumentActions
            primary={<AppButton startContent={<Plus weight="bold" />} label="Record deposit" onPress={() => setDepositOpen(true)} />}
            more={[
              { key: "edit", label: "Edit details", icon: <PencilSimple />, onClick: () => setEditOpen(true) },
              { key: "statement", label: "Statement of account", icon: <Printer />, onClick: () => setStatementOpen(true) },
              { key: "share", label: "Share statement", icon: <ShareNetwork />, onClick: () => setShareOpen(true) },
              canInvoice && { key: "invoice", label: "New invoice", icon: <FileText />, href: "/invoices/new" },
              canSell && { key: "sale", label: "New sale", icon: <Receipt />, href: "/sales/new" },
            ]}
          />
        }
        kpis={<>
          <KpiCard tone="accent" icon={HandCoins} label="Owes you" value={money(owed)} hint={toBig(customer.opening_balance_minor) > BigInt(0) ? "Includes opening balance" : "Unpaid invoices"} />
          <KpiCard icon={FileText} label="Total invoiced" value={money(invoiced)} hint={`${invoices.length} invoice${invoices.length === 1 ? "" : "s"}`} />
          <KpiCard icon={Wallet} label="Wallet balance" value={money(wallet?.balance_minor, walletExponent, wallet?.currency || currency)} hint="Prepaid, held for them" />
          <KpiCard icon={CreditCard} label="Store credit" value={money(credit?.balance_minor, 2, credit?.currency || currency)} hint="From returns" />
        </>}
        banner={statementOpen ? <CustomerStatement workspaceId={workspaceId} customerId={customerId} currency={currency} onClose={() => setStatementOpen(false)} /> : undefined}
        aside={
          <DetailsPanel action={<button type="button" onClick={() => setEditOpen(true)} className="cursor-pointer text-[13px] font-semibold text-primary hover:underline">Edit</button>}>
            <SummaryRow label="Phone">{customer.phone || "—"}</SummaryRow>
            <SummaryRow label="Email">{customer.email || "—"}</SummaryRow>
            {toBig(customer.opening_balance_minor) !== BigInt(0) ? <SummaryRow label="Opening balance">{money(customer.opening_balance_minor)}</SummaryRow> : null}
            <SummaryRow label="Customer since">{customer.created_at ? formatDate(customer.created_at) : "—"}</SummaryRow>
            {customer.notes ? <SummaryRow label="Notes">{customer.notes}</SummaryRow> : null}
          </DetailsPanel>
        }
      >
        <DocumentTabs tabs={[
          {
            key: "invoices", label: "Invoices", count: invoices.length,
            content: <CustomerRecords icon={FileText} rows={invoices.map((invoice) => ({
              id: invoice.id, name: invoice.invoice_number, date: formatDate(invoice.issue_date),
              status: invoice.status, display_status: invoice.display_status, status_tags: invoice.status_tags, href: `/invoices/${invoice.id}`,
              amount: money(invoice.total_amount_minor, invoice.currency_exponent, invoice.currency || currency),
            }))} empty="No invoices yet." />,
          },
          {
            key: "sales", label: "Sales", count: sales.length,
            content: <CustomerRecords icon={Receipt} rows={sales.map((sale) => ({
              id: sale.id, name: sale.reference || `Sale #${sale.id}`, date: formatDate(sale.sale_date),
              status: sale.status, display_status: sale.display_status, status_tags: sale.status_tags, href: `/sales/${sale.id}`,
              amount: money(sale.total_amount_minor, sale.currency_exponent, sale.currency || currency),
            }))} empty="No sales yet." />,
          },
          {
            key: "wallet", label: "Wallet", count: wallets.length,
            content: ledger.isPending ? <div className="h-32 animate-pulse rounded-xl bg-default" /> : <CustomerRecords icon={Wallet} rows={wallets.map((entry) => ({
              id: entry.id, name: capitalise(entry.transaction_type.replace(/_/g, " ")),
              date: formatDate(entry.created_at), amount: money(entry.amount_minor, walletExponent, wallet?.currency || currency),
            }))} empty="No wallet activity yet." />,
          },
          { key: "adjustments", label: "Adjustments", content: <AdjustmentHistory workspaceId={workspaceId} customerId={customerId} emptyText="No returns, refunds or debit notes." /> },
          { key: "orders", label: "Store orders", content: <CustomerStoreOrders workspaceId={workspaceId} customer={customer} /> },
        ]} />
      </DocumentShell>

      {editOpen ? <ContactEditDrawer workspaceId={workspaceId} kind="customers" contact={customer} currency={currency} onClose={() => setEditOpen(false)} /> : null}
      <CustomerDepositDrawer workspaceId={workspaceId} customerId={customerId} customerName={customer.name} currency={wallet?.currency || currency} isOpen={depositOpen} onClose={() => setDepositOpen(false)} />
      {shareOpen ? <CustomerShareDrawer workspaceId={workspaceId} customer={customer} onClose={() => setShareOpen(false)} /> : null}
    </>
  );
}

export function CustomerDetailPage({ customerId }: { customerId: number }) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <CustomerDetailContent key={`${workspace.workspaceId}:${customerId}`} {...workspace} customerId={customerId} />}
    </WorkspaceGate>
  );
}

interface CustomerRecordRow {
  id: number;
  name: string;
  date: string;
  amount: string;
  status?: string;
  display_status?: string;
  status_tags?: string[];
  href?: string;
}

function CustomerRecords({ icon: Icon, rows, empty }: { icon: typeof Wallet; rows: CustomerRecordRow[]; empty: string }) {
  const name = (row: CustomerRecordRow) => row.href
    ? <Link className="font-medium hover:underline" href={row.href}>{row.name}</Link>
    : <span className="font-medium">{row.name}</span>;
  const withStatus = rows.some((row) => row.status);
  return (
    <ItemsTable<CustomerRecordRow>
      rows={rows}
      rowKey={(row) => row.id}
      empty={empty}
      columns={[
        { key: "name", label: "Record", render: name },
        { key: "date", label: "Date", render: (row) => <span className="text-muted">{row.date}</span> },
        ...(withStatus ? [{ key: "status", label: "Status", render: (row: CustomerRecordRow) => row.status ? <RecordStatus record={{ ...row, status: row.status }} /> : null }] : []),
        { key: "amount", label: "Amount", align: "right", render: (row) => <span className="tabular font-semibold">{row.amount}</span> },
      ]}
      card={(row) => ({ title: <span className="inline-flex items-center gap-2"><Icon size={14} aria-hidden="true" />{name(row)}</span>, sub: row.status ? <>{row.date} <RecordStatus record={{ ...row, status: row.status }} /></> : row.date, amount: row.amount })}
    />
  );
}
