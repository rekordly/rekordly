"use client";

import { toast } from "@heroui/react";
import { ArrowCounterClockwise, CreditCard, Gauge, ListChecks, Receipt, SquaresFour, XCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { CardSkeleton } from "@/components/ui/cards";
import { ActionRow, FieldList, FieldRow, SettingsPage, SettingsPanel, UsageMeterRow } from "@/components/ui/settings";
import { billingApi, billingKeys } from "@/lib/billing";
import { intervalInfo, planName } from "@/lib/billing-plans";
import { capitalise, formatDate } from "@/lib/format";
import { ApiClientError } from "@/lib/errors";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { UsageMeter } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const USAGE_LABELS: Record<string, string> = {
  "ai.draft.monthly": "AI credits",
  "records.confirmed.monthly": "Records",
  "business.staff.active.max": "Staff login seats",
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
      toast.success("Your plan will end at the end of this period. Your records stay.");
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription(subjectId!) });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to cancel subscription"),
  });

  const resumeMut = useMutation({
    mutationFn: () => billingApi.resumeSubscription(subjectId!),
    onSuccess: () => {
      toast.success("Your plan will keep renewing");
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription(subjectId!) });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to resume subscription"),
  });

  if (!canViewBilling) {
    return (
      <SettingsPage title="Plan & billing">
        <Alert status="error" title="Permission required" description="Ask the owner for billing access." />
      </SettingsPage>
    );
  }

  const snap = snapQ.data;
  const sub = snap?.subscription;
  const resumeUnavailable = resumeMut.error instanceof ApiClientError && resumeMut.error.code === "SUBSCRIPTION_CANNOT_RESUME";
  const plan = snap?.plan;
  const isLoadingPlan = subjectQ.isPending || (Boolean(subjectId) && snapQ.isPending);
  const isPaidPlan = Boolean(plan && BigInt(plan.price_minor) > BigInt(0));
  const canCancel = canCancelResume && sub?.state === "active" && Boolean(sub.paid_through_at) && isPaidPlan;
  const canResume = canCancelResume && sub?.state === "cancel_at_period_end" && !resumeUnavailable;
  const period = intervalInfo(plan?.billing_interval);
  const meters = usageQ.data ?? [];
  const usageLoading = isLoadingPlan || (Boolean(subjectId) && usageQ.isPending);
  const resetsOn = meters.find((meter) => meter.period_end)?.period_end;
  const renewal = sub?.cancel_at_period_end ? "Ends" : "Renews";

  return (
    <SettingsPage title="Plan & billing">
      {snapQ.isError || subjectQ.isError ? <Alert status="warning" title="Couldn't load your plan" description="Refresh the page to try again." /> : null}
      {snap?.scheduled_change ? (
        <Alert status="info" title="Plan change scheduled" description={`You move to ${snap.scheduled_change.plan_name} on ${formatDate(snap.scheduled_change.effective_at)}.`} />
      ) : null}
      {sub?.state === "past_due" || sub?.state === "grace" ? (
        <Alert status="warning" title="Payment needed"
          description={`Update your payment before ${sub.grace_ends_at ? formatDate(sub.grace_ends_at) : "the grace period ends"}. Your records and exports stay available.`} />
      ) : null}
      {sub?.state === "expired" ? <Alert status="warning" title="Your paid plan has ended" description="Everything you recorded is still here. Choose a plan to get paid features back." /> : null}
      {sub?.state === "pending" ? <Alert status="info" title="Confirming your payment" description="We're checking with Paystack. Please don't pay again." /> : null}

      {isLoadingPlan ? <CardSkeleton lines={3} /> : (
        <SettingsPanel
          icon={CreditCard}
          title="Current plan"
          action={plan ? <Link href="/plans"><AppButton size="sm" startContent={<SquaresFour size={15} />} label={isPaidPlan ? "Change plan" : "Upgrade"} /></Link> : undefined}
        >
          {plan ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-4 border-t border-separator pt-4">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-[18px] font-semibold">
                    {planName(plan)}
                    {sub ? <StatusPill tone={sub.state === "active" || sub.state === "trialing" ? "success" : sub.state === "cancel_at_period_end" ? "warning" : "neutral"}>{stateLabel(sub.state)}</StatusPill> : null}
                  </p>
                  <p className="mt-1 text-[13.5px] text-muted">
                    {snap?.commercial_mode === "controlled_beta" ? "Free beta access" : sub?.paid_through_at ? `${renewal} ${formatDate(sub.paid_through_at)}` : "No renewal date"}
                  </p>
                </div>
                <p className="text-right">
                  <span className="font-heading text-[26px] font-semibold tracking-[-0.02em] tabular">{isPaidPlan ? formatMinorAmount(plan.price_minor, plan.currency, 0) : "Free"}</span>
                  {isPaidPlan && period ? <span className="ml-1 text-[13px] text-muted">/ {period.short}</span> : null}
                </p>
              </div>
              {sub?.grandfathered_price_minor && plan && sub.grandfathered_price_minor !== plan.price_minor ? (
                <p className="mt-3 rounded-xl bg-surface-secondary px-3 py-2.5 text-[13px] text-muted">
                  Your renewal rate is locked at <span className="font-semibold text-foreground">{formatMinorAmount(sub.grandfathered_price_minor, plan.currency, 0)}{period ? ` / ${period.short}` : ""}</span> until you change plan.
                </p>
              ) : null}
              {canResume ? (
                <div className="mt-4 border-t border-separator pt-4">
                  <ActionRow title="Your plan is set to end" description={sub?.paid_through_at ? `On ${formatDate(sub.paid_through_at)}.` : undefined}>
                    <AppButton size="sm" variant="secondary" startContent={<ArrowCounterClockwise size={15} />} label="Keep my plan" isLoading={resumeMut.isPending} onPress={() => resumeMut.mutate()} />
                  </ActionRow>
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState icon={CreditCard} title="No plan yet" description="Choose a plan to get started." />
          )}
        </SettingsPanel>
      )}

      <SettingsPanel icon={Gauge} title={period && period.key !== "monthly" ? "Usage this period" : "Usage this month"}>
        <div className="border-t border-separator pt-4">
          {usageLoading ? (
            <div className="space-y-3">{[0, 1, 2].map((row) => <div key={row} className="h-4 animate-pulse rounded bg-surface-secondary" />)}</div>
          ) : usageQ.isError ? (
            <Alert status="error" description="Couldn't load usage." />
          ) : meters.length === 0 ? (
            <EmptyState icon={Gauge} title="Nothing used yet" description="Usage shows up as you record." />
          ) : (
            <>
              {meters.map((meter) => (
                <UsageMeterRow
                  key={meter.feature_key}
                  label={usageLabel(meter)}
                  used={meter.consumed + (meter.reserved ?? 0)}
                  limit={meter.limit}
                  hint={meter.purchased_credits_remaining ? `${meter.purchased_credits_remaining.toLocaleString()} purchased credits left` : undefined}
                />
              ))}
              {resetsOn ? <p className="border-t border-separator pt-3 text-[12.5px] text-muted">Resets on {formatDate(resetsOn)}.</p> : null}
            </>
          )}
        </div>
      </SettingsPanel>

      <SettingsPanel icon={Receipt} title="Billing details">
        <FieldList>
          <FieldRow label="Billed to">{snap?.subject.billing_name || scope.active?.name}</FieldRow>
          <FieldRow label="Billing email">{snap?.subject.billing_email}</FieldRow>
        </FieldList>
        <div className="mt-2 flex flex-wrap gap-2 border-t border-separator pt-4">
          {canViewDocs ? <Link href="/billing/transactions"><AppButton size="sm" variant="secondary" startContent={<Receipt size={15} />} label="Payments & receipts" /></Link> : null}
          <Link href="/settings/entitlements"><AppButton size="sm" variant="ghost" startContent={<ListChecks size={15} />} label="Plan features" /></Link>
        </div>
      </SettingsPanel>

      {isPaidPlan || canCancel ? (
        <SettingsPanel icon={XCircle} title="Change or cancel">
          <div className="border-t border-separator pt-3.5">
            {isPaidPlan ? (
              <ActionRow title="Move to a smaller plan">
                <Link href="/billing/downgrade"><AppButton size="sm" variant="secondary" label="Preview downgrade" /></Link>
              </ActionRow>
            ) : null}
            {canCancel ? (
              <ActionRow tone="danger" title="Cancel plan" description={`Paid features stay until ${sub?.paid_through_at ? formatDate(sub.paid_through_at) : "the end of this period"}.`}>
                <AppButton size="sm" variant="danger" label="Cancel plan" isLoading={cancelMut.isPending} onPress={() => cancelMut.mutate()} />
              </ActionRow>
            ) : null}
          </div>
        </SettingsPanel>
      ) : null}
    </SettingsPage>
  );
}

function stateLabel(state: string) {
  if (state === "cancel_at_period_end") return "Cancelling";
  if (state === "past_due") return "Payment due";
  return capitalise(state.replaceAll("_", " "));
}

export function BillingOverviewPage() {
  return <WorkspaceGate>{(ws) => <BillingOverviewContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
