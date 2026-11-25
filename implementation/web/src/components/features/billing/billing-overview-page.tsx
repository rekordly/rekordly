"use client";

import { toast } from "@heroui/react";
import { ArrowCounterClockwise, CreditCard, Export, Gauge, ListChecks, Receipt, ShieldCheck, SquaresFour, WarningCircle, XCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { billingApi, billingKeys } from "@/lib/billing";
import { capitalise, formatDate } from "@/lib/format";
import { ApiClientError } from "@/lib/errors";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { UsageMeter } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const USAGE_LABELS: Record<string, string> = {
  "ai.draft.monthly": "AI credits",
  "records.confirmed.monthly": "Posted records",
  "business.staff.active.max": "Active staff seats",
  "business.outlets.active.max": "Active outlets",
};

function usageLabel(meter: UsageMeter) {
  return USAGE_LABELS[meter.feature_key] ?? capitalise(meter.feature_key.replace(/[._]/g, " "));
}

function BillingOverviewContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const queryClient = useQueryClient();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const canCancelResume = hasWorkspacePermission(scope, PERMISSIONS.BILLING_CANCEL_RESUME);
  const canViewDocs = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW_DOCUMENTS);

  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });
  const subjectId = subjectQ.data?.subject.id;

  const snapQ = useQuery({
    queryKey: billingKeys.subscription(subjectId ?? 0),
    queryFn: () => billingApi.getSubscription(subjectId!),
    enabled: Boolean(subjectId),
  });

  const usageQ = useQuery({
    queryKey: billingKeys.usage(subjectId ?? 0),
    queryFn: () => billingApi.getUsage(subjectId!),
    enabled: Boolean(subjectId),
  });

  const cancelMut = useMutation({
    mutationFn: () => billingApi.cancelSubscription(subjectId!, "Voluntary cancellation from billing overview"),
    onSuccess: () => {
      toast.success("Subscription set to cancel at period end. All your financial records remain preserved.");
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription(subjectId!) });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to cancel subscription"),
  });

  const resumeMut = useMutation({
    mutationFn: () => billingApi.resumeSubscription(subjectId!),
    onSuccess: () => {
      toast.success("Subscription resumed");
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription(subjectId!) });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to resume subscription"),
  });

  if (!canViewBilling) {
    return (
      <Page>
        <PageHeader title="Plan & billing" description="Manage this workspace’s subscription." />
        <Alert status="error" title="Permission required" description="You lack billing.view permission for this workspace." />
      </Page>
    );
  }

  const snap = snapQ.data;
  const sub = snap?.subscription;
  const resumeUnavailable = resumeMut.error instanceof ApiClientError && resumeMut.error.code === "SUBSCRIPTION_CANNOT_RESUME";
  const plan = snap?.plan;
  const isLoadingPlan = subjectQ.isPending || (Boolean(subjectId) && snapQ.isPending);
  const isPaidPlan = Boolean(plan && BigInt(plan.price_minor) > BigInt(0));
  const canCancel = canCancelResume && sub?.state === "active" && Boolean(sub.paid_through_at) && isPaidPlan;
  const priceInterval = plan?.billing_interval === "yearly" ? "Per year" : plan?.billing_interval === "monthly" ? "Per month" : undefined;
  const canResume = canCancelResume && sub?.state === "cancel_at_period_end" && !resumeUnavailable;

  return (
    <Page>
      <PageHeader
        title="Plan & billing"
        description={scope.active?.name ? `Subscription and usage for ${scope.active.name}.` : "Manage this workspace’s subscription."}
        actions={
          <HeaderActions
            items={[
              { key: "entitlements", label: "Plan features", icon: <ListChecks />, href: "/settings/entitlements" },
              scope.mode === "business" && hasWorkspacePermission(scope, PERMISSIONS.REPORTS_VIEW_ACCOUNTING) && { key: "export", label: "Export records", icon: <Export />, href: "/reports/accounting" },
              canViewDocs && { key: "transactions", label: "Billing transactions", icon: <CreditCard />, href: "/billing/transactions" },
              isPaidPlan && { key: "downgrade", label: "Preview downgrade", icon: <ListChecks />, href: "/billing/downgrade" },
              canCancel && { key: "cancel", label: "Cancel at period end", icon: <XCircle />, danger: true, disabled: cancelMut.isPending, onClick: () => cancelMut.mutate() },
              canResume && { key: "resume", label: "Resume subscription", icon: <ArrowCounterClockwise />, disabled: resumeMut.isPending, onClick: () => resumeMut.mutate() },
              canViewDocs && { key: "receipts", label: "Receipts", icon: <Receipt />, href: "/billing/documents" },
            ]}
            primary={<Link href="/plans"><AppButton startContent={<SquaresFour />} label="View pricing" /></Link>}
          />
        }
      />

      {snapQ.isError || subjectQ.isError ? (
        <Alert status="warning" title="Could not load your plan" description="Refresh the page to try again." />
      ) : null}

      {snap?.scheduled_change ? (
        <Alert
          status="info"
          title="Downgrade scheduled"
          description={`Your plan will change to ${snap.scheduled_change.plan_name} on ${formatDate(snap.scheduled_change.effective_at)}.`}
        />
      ) : null}

      {sub?.cancel_at_period_end && sub.paid_through_at ? (
        <Alert
          status="info"
          title="Cancellation scheduled"
          description={resumeUnavailable
            ? `Your current plan ends on ${formatDate(sub.paid_through_at)}. You can choose a new plan after it ends.`
            : `Your current plan ends on ${formatDate(sub.paid_through_at)}.`}
        />
      ) : null}

      {sub?.state === "past_due" || sub?.state === "grace" ? (
        <Alert
          status="warning"
          title={`Subscription ${sub.state.replaceAll("_", " ")}`}
          description={`Payment recovery needed before ${sub.grace_ends_at ? formatDate(sub.grace_ends_at) : "grace ends"}. Your financial history and exports remain preserved.`}
        />
      ) : null}

      {sub?.state === "expired" ? (
        <Alert
          status="warning"
          title="Paid access expired"
          description="Your existing records and exports are available. Open Pricing to restore paid access."
        />
      ) : null}

      {sub?.state === "pending" ? (
        <Alert status="info" title="Payment confirmation pending" description="We are verifying your checkout with Paystack. Do not retry payment blindly." />
      ) : null}

      <KpiRow>
        <KpiCard tone="accent" icon={CreditCard} label="Current plan" loading={isLoadingPlan}
          value={plan ? plan.display_name : "—"} hint={snap?.commercial_mode === "controlled_beta" ? "Free beta access" : undefined} />
        <KpiCard icon={ShieldCheck} label="Price" loading={isLoadingPlan}
          value={plan ? formatMinorAmount(plan.price_minor, plan.currency, 2) : "—"} hint={isPaidPlan ? priceInterval : undefined} />
        <KpiCard icon={WarningCircle} label="Status" loading={isLoadingPlan}
          value={sub ? capitalise(sub.state.replaceAll("_", " ")) : "—"} hint={sub?.paid_through_at ? `Paid through ${formatDate(sub.paid_through_at)}` : undefined} />
        <KpiCard icon={Gauge} label="Billed to" loading={isLoadingPlan}
          value={snap?.subject.billing_name || (snap ? scope.active?.name : undefined) || "—"} hint={snap?.subject.billing_email} />
      </KpiRow>

      <DataView<UsageMeter>
        title="Plan usage"
        rows={usageQ.data ?? []}
        selectable={false}
        searchPlaceholder="Search usage"
        getSearchText={usageLabel}
        rowKey={(m) => m.feature_key}
        isLoading={isLoadingPlan || (Boolean(subjectId) && usageQ.isPending)}
        isError={subjectQ.isError || usageQ.isError}
        columns={[
          { key: "feat", label: "Feature", render: usageLabel },
          { key: "used", label: "Used", render: (m) => m.reserved ? `${m.consumed} (+${m.reserved} reserved)` : String(m.consumed) },
          { key: "limit", label: "Limit", align: "right", render: (m) => String(m.limit) },
          {
            key: "warn",
            label: "Status",
            render: (m) => (
              <StatusPill tone={m.warning_level === "reached_100" ? "danger" : m.warning_level === "ok" ? "success" : "warning"}>
                {m.warning_level === "reached_100"
                  ? "100% limit reached"
                  : m.warning_level === "warn_90"
                    ? `${m.percent_used}% (near limit)`
                    : m.warning_level === "warn_70"
                      ? `${m.percent_used}% warning`
                      : `${m.percent_used}% OK`}
              </StatusPill>
            ),
          },
          { key: "purchased", label: "Purchased credits left", align: "right", render: (m) => m.purchased_credits_remaining ?? "—" },
          { key: "reset", label: "Resets", render: (m) => formatDate(m.period_end) },
        ]}
        renderCard={(m) => (
          <RecordCard
            icon={<Gauge size={18} weight="duotone" />}
            reference={m.purchased_credits_remaining === undefined ? `Resets ${formatDate(m.period_end)}` : `${m.purchased_credits_remaining} purchased credits left`}
            title={usageLabel(m)}
            amount={`${m.consumed} / ${m.limit}`}
            status={<StatusPill tone={m.warning_level === "reached_100" ? "danger" : "neutral"}>{m.percent_used}%</StatusPill>}
          />
        )}
        empty={<EmptyState icon={Gauge} title="No usage to show" description="Usage counters appear as records and AI drafts are created." />}
      />
    </Page>
  );
}

export function BillingOverviewPage() {
  return <WorkspaceGate>{(ws) => <BillingOverviewContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
