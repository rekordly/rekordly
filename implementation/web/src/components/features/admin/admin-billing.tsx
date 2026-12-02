"use client";

// Admin → Billing & Subscriptions: every account subscription, a sheet to fix
// a stuck payment (change plan, extend paid-through, add AI credits), and a
// button to sync plans to Paystack.

import { ArrowsClockwise, CreditCard, Wrench } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatPrice } from "@/lib/money";
import { adminApi, adminKeys, type AdminSubscription } from "@/lib/admin-ops";

import { errorText, LoadError, ReasonSheet, StatusBadge } from "./admin-ui";

const PAGE = 50;
const STATUS_OPTIONS = [
  { key: "", label: "All" },
  { key: "active", label: "Active" },
  { key: "trialing", label: "Trialing" },
  { key: "past_due", label: "Past due" },
  { key: "pending", label: "Pending" },
  { key: "cancelled", label: "Cancelled" },
  { key: "expired", label: "Expired" },
] as const;
type StatusKey = (typeof STATUS_OPTIONS)[number]["key"];

function ResolveSheet({ subscription, onClose }: { subscription: AdminSubscription | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [planCode, setPlanCode] = useState(subscription?.plan_code ?? "");
  const [days, setDays] = useState("0");
  const [credits, setCredits] = useState("0");

  const resolve = useMutation({
    mutationFn: (reason: string) =>
      adminApi.resolveSubscription(subscription!.subject_id, {
        plan_code: planCode.trim(),
        paid_through_days: Number.parseInt(days, 10) || 0,
        bonus_ai_credits: Number.parseInt(credits, 10) || 0,
        reason,
      }),
    onSuccess: () => {
      toast.success("Subscription updated");
      void queryClient.invalidateQueries({ queryKey: adminKeys.all() });
      onClose();
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't update that subscription")),
  });

  return (
    <ReasonSheet
      isOpen={Boolean(subscription)}
      onClose={onClose}
      title="Resolve subscription"
      description={subscription ? `${subscription.owner_email ?? `Owner #${subscription.owner_user_id}`} · subject #${subscription.subject_id}` : undefined}
      confirmLabel="Save changes"
      isPending={resolve.isPending}
      onConfirm={(reason) => resolve.mutate(reason)}
    >
      <p className="text-[13.5px] text-muted">Use this for a payment that went through on Paystack but didn&apos;t activate, or to give time or AI credits as a goodwill gesture.</p>
      <AppInput label="Plan code" value={planCode} onChange={(event) => setPlanCode(event.target.value)} description="e.g. free, plus, business, pro" />
      <AppInput label="Extend paid-through by (days)" inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value.replace(/\D/g, ""))} description="0 keeps the current date" />
      <AppInput label="Bonus AI credits" inputMode="numeric" value={credits} onChange={(event) => setCredits(event.target.value.replace(/\D/g, ""))} />
    </ReasonSheet>
  );
}

export function AdminBillingPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<StatusKey>("");
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<AdminSubscription | null>(null);

  const subs = useQuery({
    queryKey: adminKeys.subscriptions(status, offset),
    queryFn: () => adminApi.listSubscriptions({ status, limit: PAGE, offset }),
    placeholderData: keepPreviousData,
  });
  const total = subs.data?.total ?? 0;

  const sync = useMutation({
    mutationFn: () => adminApi.syncPaystackPlans(),
    onSuccess: () => toast.success("Plans synced to Paystack"),
    onError: (err) => toast.danger(errorText(err, "Couldn't sync plans to Paystack")),
  });

  return (
    <Page>
      <PageHeader
        title="Billing & Subscriptions"
        description={subs.data ? `${total.toLocaleString()} subscriptions` : undefined}
        actions={<AppButton variant="secondary" startContent={<ArrowsClockwise size={16} />} label="Sync Paystack plans" isLoading={sync.isPending} onPress={() => sync.mutate()} />}
      />
      {subs.isError ? <LoadError error={subs.error} onRetry={() => void subs.refetch()} /> : null}

      <DataView<AdminSubscription>
        title="Subscriptions"
        selectable={false}
        rows={subs.data?.subscriptions ?? []}
        rowKey={(row) => row.subject_id}
        isLoading={subs.isPending}
        getSearchText={(row) => `${row.owner_email ?? ""} ${row.plan_code} ${row.status}`}
        searchPlaceholder="Filter this page by email or plan"
        filters={<FilterDropdown label="Status" options={STATUS_OPTIONS} value={status} onChange={(value) => { setStatus(value); setOffset(0); }} />}
        empty={<EmptyState icon={CreditCard} title="No subscriptions" description="Nothing matches this status." />}
        columns={[
          { key: "owner", label: "Owner", render: (row) => <span className="truncate">{row.owner_email ?? `User #${row.owner_user_id}`}</span> },
          { key: "plan", label: "Plan", render: (row) => <span className="capitalize">{row.plan_code}</span> },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "amount", label: "Amount", align: "right", render: (row) => <span className="tabular-nums">{formatPrice(row.amount_minor, row.currency)}</span> },
          { key: "through", label: "Paid through", render: (row) => formatDate(row.paid_through_at) },
          { key: "renew", label: "Auto-renew", render: (row) => (row.auto_renew ? "On" : "Off") },
          { key: "actions", label: "", align: "right", render: (row) => <AppButton size="sm" variant="ghost" startContent={<Wrench size={14} />} label="Resolve" onPress={() => setTarget(row)} /> },
        ]}
      />
      <div className="mt-3 flex items-center justify-end gap-2 text-[13px] text-muted">
        <span>{total ? `${offset + 1}–${Math.min(offset + PAGE, total)} of ${total.toLocaleString()}` : null}</span>
        <AppButton size="sm" variant="ghost" label="Previous" isDisabled={offset === 0} onPress={() => setOffset((value) => Math.max(0, value - PAGE))} />
        <AppButton size="sm" variant="ghost" label="Next" isDisabled={offset + PAGE >= total} onPress={() => setOffset((value) => value + PAGE)} />
      </div>

      <ResolveSheet key={target?.subject_id ?? "none"} subscription={target} onClose={() => { setTarget(null); void queryClient.invalidateQueries({ queryKey: adminKeys.subscriptions(status, offset) }); }} />
    </Page>
  );
}
