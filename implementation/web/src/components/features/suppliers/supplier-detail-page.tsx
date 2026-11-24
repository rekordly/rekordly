"use client";

// Supplier page: what you've bought from them, what you've paid, what you owe.

import { CheckCircle, HandCoins, PencilSimple, Plus, ShoppingCart } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { DetailsPanel, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, DocumentTabs, ItemsTable, SummaryRow } from "@/components/features/finance/document-page";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";

import { StatusBadge, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { ContactEditDrawer } from "../customers/contact-edit-drawer";

const toBig = (value: string | number | null | undefined) => {
  const raw = String(value ?? "0").trim();
  return /^-?\d+$/.test(raw) ? BigInt(raw) : BigInt(0);
};

function SupplierDetailContent({ workspaceId, currency, supplierId }: WorkspaceInfo & { supplierId: number }) {
  const router = useRouter();
  const canBuy = usePermission("purchases.create");
  const [editOpen, setEditOpen] = useState(false);
  const detail = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "supplier-detail", supplierId],
    queryFn: () => financeApi.getSupplierDetail(workspaceId, supplierId),
  });

  const back = { href: "/customers?tab=suppliers", label: "Suppliers" };
  if (detail.isPending) return <DocumentSkeleton />;
  if (detail.isError) return <DocumentError back={back} message={detail.error.message} />;

  const { supplier } = detail.data;
  const purchases = detail.data.purchases ?? [];
  const money = (minor: string | number | bigint, exponent = 2, code = currency) => formatMinorAmount(String(minor), code, exponent);
  const bought = purchases.reduce((sum, purchase) => sum + toBig(purchase.total_amount_minor), BigInt(0));
  const paid = purchases.reduce((sum, purchase) => sum + toBig(purchase.paid_amount_minor), BigInt(0));
  const owed = bought - paid + toBig(supplier.opening_balance_minor);

  return (
    <>
      <DocumentShell
        back={back}
        title={supplier.name}
        subtitle={[supplier.phone, supplier.email].filter(Boolean).join(" · ") || undefined}
        actions={
          <DocumentActions
            primary={canBuy ? <AppButton startContent={<Plus weight="bold" />} label="New purchase" onPress={() => router.push("/purchases/new")} /> : undefined}
            more={[{ key: "edit", label: "Edit details", icon: <PencilSimple />, onClick: () => setEditOpen(true) }]}
          />
        }
        kpis={<>
          <KpiCard tone="accent" icon={HandCoins} label="You owe" value={money(owed)} hint={toBig(supplier.opening_balance_minor) > BigInt(0) ? "Includes opening balance" : "Unpaid purchases"} />
          <KpiCard icon={ShoppingCart} label="Total bought" value={money(bought)} />
          <KpiCard icon={CheckCircle} label="Paid" value={money(paid)} />
          <KpiCard icon={ShoppingCart} label="Purchases" value={String(purchases.length)} />
        </>}
        aside={
          <DetailsPanel action={<button type="button" onClick={() => setEditOpen(true)} className="cursor-pointer text-[13px] font-semibold text-primary hover:underline">Edit</button>}>
            <SummaryRow label="Phone">{supplier.phone || "—"}</SummaryRow>
            <SummaryRow label="Email">{supplier.email || "—"}</SummaryRow>
            {toBig(supplier.opening_balance_minor) !== BigInt(0) ? <SummaryRow label="Opening balance">{money(supplier.opening_balance_minor ?? 0)}</SummaryRow> : null}
            <SummaryRow label="Supplier since">{supplier.created_at ? formatDate(supplier.created_at) : "—"}</SummaryRow>
            {supplier.notes ? <SummaryRow label="Notes">{supplier.notes}</SummaryRow> : null}
          </DetailsPanel>
        }
      >
        <DocumentTabs tabs={[{
          key: "purchases",
          label: "Purchases",
          count: purchases.length,
          content: (
            <ItemsTable
              rows={purchases}
              rowKey={(purchase) => purchase.id}
              empty="No purchases yet."
              columns={[
                { key: "ref", label: "Purchase", render: (purchase) => <Link className="font-medium hover:underline" href={`/purchases/${purchase.id}`}>{purchase.reference || `Purchase #${purchase.id}`}</Link> },
                { key: "date", label: "Date", render: (purchase) => <span className="text-muted">{formatDate(purchase.purchase_date)}</span> },
                { key: "status", label: "Status", render: (purchase) => <StatusBadge status={purchase.status} /> },
                { key: "paid", label: "Paid", align: "right", render: (purchase) => <span className="tabular text-muted">{money(purchase.paid_amount_minor, purchase.currency_exponent || 2, purchase.currency || currency)}</span> },
                { key: "total", label: "Total", align: "right", render: (purchase) => <span className="tabular font-semibold">{money(purchase.total_amount_minor, purchase.currency_exponent || 2, purchase.currency || currency)}</span> },
              ]}
              card={(purchase) => ({
                title: <Link href={`/purchases/${purchase.id}`}>{purchase.reference || `Purchase #${purchase.id}`}</Link>,
                sub: `${formatDate(purchase.purchase_date)} · ${purchase.status}`,
                amount: money(purchase.total_amount_minor, purchase.currency_exponent || 2, purchase.currency || currency),
              })}
            />
          ),
        }]} />
      </DocumentShell>
      {editOpen ? <ContactEditDrawer workspaceId={workspaceId} kind="suppliers" contact={supplier} currency={currency} onClose={() => setEditOpen(false)} /> : null}
    </>
  );
}

export function SupplierDetailPage({ supplierId }: { supplierId: number }) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <SupplierDetailContent key={`${workspace.workspaceId}:${supplierId}`} {...workspace} supplierId={supplierId} />}
    </WorkspaceGate>
  );
}
