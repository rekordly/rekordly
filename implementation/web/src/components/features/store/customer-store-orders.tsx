"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ShoppingBag } from "@phosphor-icons/react";
import { DataView } from "@/components/ui/data-view";
import { EmptyState } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { AppButton } from "@/components/ui/app-button";
import { useFinanceAction } from "@/components/features/finance/shared";
import { financeApi, moneyKeys, formatMinorAmount } from "@/lib/money";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { Contact } from "@/types/finance";

const phoneKey = (value?: string | null) => (value || "").replace(/\D/g, "").replace(/^00/, "");

export function CustomerStoreOrders({ workspaceId, customer }: { workspaceId: number; customer: Contact }) {
  const scope = useActiveWorkspace();
  const canView = hasWorkspacePermission(scope, "orders.view");
  const canLink = customer.is_active && hasWorkspacePermission(scope, ["orders.review", "contacts.manage"], true);
  const query = useQuery({ queryKey: [...moneyKeys.workspace(workspaceId), "storefront-orders"], queryFn: () => financeApi.listMerchantOrders(workspaceId), enabled: canView });
  const link = useFinanceAction(workspaceId, (orderID: number) => financeApi.linkOrderCustomer(workspaceId, orderID, customer.id), { success: "Order linked to customer" });
  if (!canView) return null;
  const email = customer.email?.trim().toLowerCase();
  const phone = phoneKey(customer.phone);
  const orders = (query.data ?? []).filter((order) => order.customer_id === customer.id || (!order.customer_id && ((email && order.customer_email?.trim().toLowerCase() === email) || (phone && phoneKey(order.customer_phone) === phone))));
  type Order = (typeof orders)[number];
  const name = (order: Order) => <Link href={`/store/orders/${order.id}`} className="font-semibold hover:underline">{order.order_reference}</Link>;
  const amount = (order: Order) => formatMinorAmount(order.total_minor, order.currency, order.currency_exponent);
  const action = (order: Order) => !order.customer_id && canLink
    ? <AppButton size="sm" variant="secondary" label="Link order" isLoading={link.isPending && link.variables === order.id}
      isDisabled={link.isPending} onPress={() => link.mutate(order.id)} />
    : <span className="text-xs text-muted">{order.customer_id ? "Linked" : "Review contact details"}</span>;

  return <DataView title="Recent store orders" heading="Recent store orders" responsiveTable
    rows={orders} rowKey={(row) => row.id} isLoading={query.isPending} isError={query.isError}
    searchPlaceholder="Search store orders" getSearchText={(row) => `${row.order_reference} ${row.customer_name} ${row.customer_email ?? ""} ${row.customer_phone ?? ""}`}
    empty={<EmptyState icon={ShoppingBag} title="No recent orders match this customer" />}
    columns={[
      { key: "order", label: "Order", render: name },
      { key: "contact", label: "Contact", render: (row) => <div>
        <p>{row.customer_name}</p>
        {!row.customer_id && <p className="text-xs text-muted">{[row.customer_email, row.customer_phone].filter(Boolean).join(" · ")}</p>}
      </div> },
      { key: "total", label: "Total", align: "right", render: amount },
      { key: "link", label: "Customer link", render: action },
    ]}
    renderCard={(row) => <RecordCard icon={<ShoppingBag />} title={name(row)} amount={amount(row)}
      reference={row.customer_name} actions={action(row)} />} />;
}
