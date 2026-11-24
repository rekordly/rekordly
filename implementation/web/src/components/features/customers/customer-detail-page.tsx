"use client";

// Customer page: who they are, what they owe, what they've prepaid, and their
// invoices, sales, wallet activity and store orders.

import {
  ArrowLeft,
  CreditCard,
  FileText,
  HandCoins,
  PencilSimple,
  Plus,
  Printer,
  Receipt,
  ShareNetwork,
  UserCircle,
  Wallet,
} from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { CustomerStoreOrders } from "@/components/features/store/customer-store-orders";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { AppTextarea } from "@/components/ui/app-textarea";
import { CardFrame, CardHeader, KpiCard, KpiRow } from "@/components/ui/cards";
import { FormDrawer } from "@/components/ui/form-drawer";
import { AdjustmentHistory } from "@/components/features/finance/adjustment-history";
import { DataView } from "@/components/ui/data-view";
import { RecordCard } from "@/components/ui/record-card";
import { MoneyInput } from "@/components/ui/money-input";
import { DetailList, EmptyState, Page, PageHeader } from "@/components/ui/page";
import { minorToMajorInput } from "@/lib/documents-editor";
import { capitalise, formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";

import { StatusBadge, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { CustomerDepositDrawer } from "./customer-deposit-drawer";
import { CustomerShareDrawer } from "./customer-share-drawer";
import { CustomerStatement } from "./customer-statement";


const toBig = (value: string | number | null | undefined) => {
  const raw = String(value ?? "0").trim();
  return /^-?\d+$/.test(raw) ? BigInt(raw) : BigInt(0);
};

function EditCustomerDrawer({
  workspaceId,
  customer,
  currency,
  isOpen,
  onClose,
}: {
  workspaceId: number;
  customer: { id: number; name: string; phone?: string | null; email?: string | null; notes?: string | null; opening_balance_minor?: string | number | null; party_type?: string };
  currency: string;
  isOpen: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [email, setEmail] = useState(customer.email ?? "");
  const [opening, setOpening] = useState(toBig(customer.opening_balance_minor) > BigInt(0) ? minorToMajorInput(customer.opening_balance_minor, 2) : "");
  const [notes, setNotes] = useState(customer.notes ?? "");
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      toast.danger("Enter the customer's name");
      return;
    }
    setSaving(true);
    try {
      await financeApi.updateContact(workspaceId, "customers", customer.id, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        opening_balance: opening.trim() || undefined,
        notes: notes.trim(),
        party_type: customer.party_type || "customer",
      });
      toast.success("Customer updated");
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      onClose();
    } catch (error: unknown) {
      toast.danger(error instanceof Error ? error.message : "Could not update the customer");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDrawer isOpen={isOpen} onOpenChange={(open) => !open && onClose()} title="Edit customer" submitLabel="Save changes" isSubmitting={saving} onSubmit={save}>
      <AppInput label="Name" isRequired value={name} onChange={(event) => setName(event.target.value)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AppInput label="Phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
        <AppInput label="Email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </div>
      <MoneyInput label="Opening balance" description="What they owed you before you started using Rekordly" currency={currency} value={opening} onValueChange={setOpening} placeholder="0.00" />
      <AppTextarea label="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
    </FormDrawer>
  );
}

function CustomerDetailContent({ workspaceId, currency: workspaceCurrency, customerId }: WorkspaceInfo & { customerId: number }) {
  const router = useRouter();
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

  const back = <Link href="/customers" className="inline-flex items-center gap-2 text-muted hover:text-foreground"><ArrowLeft /> Customers</Link>;

  if (!detail.data) {
    return (
      <Page>
        <PageHeader title="Customer" back={back} />
        {detail.isError ? (
          <Alert status="error" description={detail.error instanceof Error ? detail.error.message : "This customer could not be loaded."} />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((index) => <div key={index} className="h-28 animate-pulse rounded-2xl bg-surface" />)}
            </div>
            <div className="h-64 animate-pulse rounded-2xl bg-surface" aria-label="Loading customer" />
          </>
        )}
      </Page>
    );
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

  const contactLine = [customer.phone, customer.email].filter(Boolean).join(" · ");

  return (
    <Page>
      <PageHeader
        title={customer.name}
        description={contactLine || "No phone or email yet"}
        back={back}
        actions={
          <div className="flex items-center gap-2">
            <AppButton startContent={<Plus weight="bold" />} label="Record deposit" onPress={() => setDepositOpen(true)} />
            <AppRowActions
              size="md"
              ariaLabel="More customer actions"
              items={[
                { key: "edit", label: "Edit details", icon: <PencilSimple size={16} />, onClick: () => setEditOpen(true) },
                { key: "statement", label: "Statement of account", icon: <Printer size={16} />, onClick: () => setStatementOpen(true) },
                { key: "share", label: "Share statement", icon: <ShareNetwork size={16} />, onClick: () => setShareOpen(true) },
                { key: "invoice", label: "New invoice", icon: <FileText size={16} />, onClick: () => router.push("/invoices/new"), disabled: !canInvoice },
                { key: "sale", label: "New sale", icon: <Receipt size={16} />, onClick: () => router.push("/sales/new"), disabled: !canSell },
              ]}
            />
          </div>
        }
      />

      {statementOpen ? (
        <CustomerStatement workspaceId={workspaceId} customerId={customerId} currency={currency} onClose={() => setStatementOpen(false)} />
      ) : null}

      <KpiRow>
        <KpiCard icon={HandCoins} label="Owes you" value={money(owed)} hint={toBig(customer.opening_balance_minor) > BigInt(0) ? "Includes opening balance" : "Unpaid invoices"} />
        <KpiCard icon={FileText} label="Total invoiced" value={money(invoiced)} hint={`${invoices.length} invoice${invoices.length === 1 ? "" : "s"}`} />
        <KpiCard icon={Wallet} label="Wallet balance" value={money(wallet?.balance_minor, walletExponent, wallet?.currency || currency)} hint="Prepaid, held for them" />
        <KpiCard icon={CreditCard} label="Store credit" value={money(credit?.balance_minor, 2, credit?.currency || currency)} hint="From returns" />
      </KpiRow>

      <div className="grid items-start gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-4">
          <CardFrame>
            <CardHeader icon={UserCircle} title="Customer details" action={
              <AppButton size="sm" variant="ghost" startContent={<PencilSimple size={14} />} label="Edit" onPress={() => setEditOpen(true)} />
            } />
            <DetailList
              className="mt-4"
              items={[
                { label: "Phone", value: customer.phone || "—" },
                { label: "Email", value: customer.email || "—" },
                { label: "Opening balance", value: money(customer.opening_balance_minor), hidden: toBig(customer.opening_balance_minor) === BigInt(0) },
                { label: "Customer since", value: customer.created_at ? formatDate(customer.created_at) : "—" },
              ]}
            />
            {customer.notes ? <p className="mt-4 border-t border-border pt-4 text-[13px] text-muted [overflow-wrap:anywhere]">{customer.notes}</p> : null}
          </CardFrame>

        </div>

        <div className="min-w-0 space-y-4 lg:col-span-8">
          <CustomerRecords title="Invoices" icon={FileText} rows={invoices.map((invoice) => ({
            id: invoice.id, name: invoice.invoice_number, date: formatDate(invoice.issue_date),
            status: invoice.status, href: `/invoices/${invoice.id}`,
            amount: money(invoice.total_amount_minor, invoice.currency_exponent, invoice.currency || currency),
          }))} />
          <CustomerRecords title="Sales" icon={Receipt} rows={sales.map((sale) => ({
            id: sale.id, name: sale.reference || `Sale #${sale.id}`, date: formatDate(sale.sale_date),
            status: sale.status, href: `/sales/${sale.id}`,
            amount: money(sale.total_amount_minor, sale.currency_exponent, sale.currency || currency),
          }))} />
          <CustomerRecords title="Wallet activity" icon={Wallet} loading={ledger.isPending} error={ledger.isError}
            action={<AppButton size="sm" variant="ghost" startContent={<Plus size={14} />} label="Deposit" onPress={() => setDepositOpen(true)} />}
            rows={(ledger.data ?? []).map((entry) => ({
              id: entry.id, name: capitalise(entry.transaction_type.replace(/_/g, " ")),
              date: formatDate(entry.created_at), amount: money(entry.amount_minor, walletExponent, wallet?.currency || currency),
            }))} />
          <AdjustmentHistory workspaceId={workspaceId} customerId={customerId} />
          <CustomerStoreOrders workspaceId={workspaceId} customer={customer} />
        </div>
      </div>

      {editOpen ? <EditCustomerDrawer workspaceId={workspaceId} customer={customer} currency={currency} isOpen onClose={() => setEditOpen(false)} /> : null}
      <CustomerDepositDrawer workspaceId={workspaceId} customerId={customerId} customerName={customer.name} currency={wallet?.currency || currency} isOpen={depositOpen} onClose={() => setDepositOpen(false)} />
      {shareOpen ? <CustomerShareDrawer workspaceId={workspaceId} customer={customer} onClose={() => setShareOpen(false)} /> : null}
    </Page>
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
  href?: string;
}

function CustomerRecords({ title, icon: Icon, rows, loading, error, action }: {
  title: string;
  icon: typeof Wallet;
  rows: CustomerRecordRow[];
  loading?: boolean;
  error?: boolean;
  action?: React.ReactNode;
}) {
  const name = (row: CustomerRecordRow) => row.href
    ? <Link className="font-semibold hover:underline" href={row.href}>{row.name}</Link>
    : row.name;
  return <DataView selectable={false} title={title} rows={rows} rowKey={(row) => row.id}
    isLoading={loading} isError={error} toolbarActions={action} searchPlaceholder={`Search ${title.toLowerCase()}`}
    getSearchText={(row) => `${row.name} ${row.date} ${row.status ?? ""}`}
    empty={<EmptyState icon={Icon} title={`No ${title.toLowerCase()} yet`} />}
    columns={[
      { key: "name", label: "Record", render: name },
      { key: "date", label: "Date", render: (row) => row.date },
      ...(rows.some((row) => row.status) ? [{ key: "status", label: "Status", render: (row: CustomerRecordRow) => <StatusBadge status={row.status ?? ""} /> }] : []),
      { key: "amount", label: "Amount", align: "right", render: (row) => row.amount },
    ]}
    renderCard={(row) => <RecordCard icon={<Icon />} title={name(row)} reference={row.date} amount={row.amount}
      status={row.status ? <StatusBadge status={row.status} /> : undefined} />} />;
}
