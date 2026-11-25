"use client";

import { toast } from "@heroui/react";
import { ArrowLeft, Check, CreditCard } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { EmptyState, Page, PageHeader, Segmented, StatusPill } from "@/components/ui/page";
import { billingApi, billingKeys } from "@/lib/billing";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { PlanVersion } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const planLimitLabels = [
  ["records.confirmed.monthly", "Records per month"],
  ["ai.draft.monthly", "AI drafts per month"],
  ["business.staff.active.max", "Staff seats"],
  ["business.outlets.active.max", "Outlets"],
] as const;

type BillingCycle = "monthly" | "yearly";

function planName(plan: PlanVersion) {
  return plan.display_name.replace(/\s*\((monthly|yearly|annual)\)$/i, "");
}

function Price({ plan }: { plan: PlanVersion }) {
  const interval = plan.billing_interval === "yearly" ? "/ year" : plan.billing_interval === "monthly" ? "/ month" : "one-time";
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
        {formatMinorAmount(plan.price_minor, plan.currency, 2)}
      </span>
      {BigInt(plan.price_minor) > BigInt(0) && <span className="text-xs font-normal text-muted">{interval}</span>}
    </p>
  );
}

function PlansCompareContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const router = useRouter();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const canManagePlan = hasWorkspacePermission(scope, PERMISSIONS.BILLING_MANAGE_PLAN);

  const modeQ = useQuery({
    queryKey: billingKeys.commercialMode(),
    queryFn: () => billingApi.getCommercialMode(),
  });

  const plansQ = useQuery({
    queryKey: billingKeys.plans(),
    queryFn: () => billingApi.listPlans(),
  });

  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });

  const subjectId = subjectQ.data?.subject.id;
  const subscriptionQ = useQuery({
    queryKey: billingKeys.subscription(subjectId ?? 0),
    queryFn: () => billingApi.getSubscription(subjectId!),
    enabled: Boolean(subjectId),
  });

  const [selectedCycle, setSelectedCycle] = useState<BillingCycle | null>(null);
  const [mobilePlanCode, setMobilePlanCode] = useState<string | null>(null);
  const [autoRenewPlan, setAutoRenewPlan] = useState<number | null>(null);

  const checkoutMut = useMutation({
    mutationFn: (planVersionId: number) =>
      billingApi.createCheckoutIntent(subjectQ.data!.subject.id, planVersionId, `chk-${workspaceId}-${planVersionId}-${Date.now()}`, autoRenewPlan === planVersionId),
    onSuccess: (intent) => {
      if (intent.authorization_url) {
        window.location.href = intent.authorization_url;
      } else {
        toast.success(`Checkout intent ${intent.reference} created`);
        router.push(`/billing/checkout?intentId=${intent.id}`);
      }
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Checkout unavailable"),
  });

  if (!canViewBilling) {
    return (
      <Page>
        <PageHeader title="Pricing" />
        <Alert status="error" title="Permission required" description="You need billing access to view workspace pricing." />
      </Page>
    );
  }

  const checkoutEnabled = modeQ.data?.checkout_enabled ?? false;
  const subscription = subscriptionQ.data?.subscription;
  const currentPlanId = subscription?.plan_version_id;
  const subjectType = subjectQ.data?.subject.subject_type;
  const workspacePlans = subjectType
    ? (plansQ.data ?? []).filter((plan) => plan.subject_type === subjectType || plan.plan_code === "free")
    : [];

  const cycle = selectedCycle ?? (subscription?.billing_interval === "yearly" ? "yearly" : "monthly");
  const plans = workspacePlans
    .filter((plan) => !plan.is_addon && (plan.plan_code === "free" || plan.billing_interval === cycle))
    .sort((left, right) => left.plan_code === "free" ? -1 : right.plan_code === "free" ? 1 : left.display_name.localeCompare(right.display_name));
  const mobilePlan = plans.find((plan) => plan.plan_code === mobilePlanCode) ?? plans.find((plan) => plan.id === currentPlanId) ?? plans[0];
  const addOns = workspacePlans.filter((plan) => plan.is_addon);
  const comparisonRows = planLimitLabels.filter(([key]) => plans.some((plan) => plan.limits?.[key] !== undefined));
  const hasError = plansQ.isError || subjectQ.isError || subscriptionQ.isError;
  const isLoading = plansQ.isPending || subjectQ.isPending || (Boolean(subjectId) && subscriptionQ.isPending);

  const renderPlanAction = (plan: PlanVersion) => {
    const isCurrent = currentPlanId === plan.id;
    const canRecover = isCurrent && (subscription?.state === "expired" || subscription?.state === "past_due" || subscription?.state === "grace");
    if (isCurrent && !canRecover) {
      return <StatusPill tone="success">Current plan</StatusPill>;
    }
    if (!canManagePlan || !checkoutEnabled || !subscription) return null;
    if (BigInt(plan.price_minor) === BigInt(0)) {
      return <AppButton size="sm" variant="secondary" label="Review downgrade" onPress={() => router.push("/billing/downgrade")} />;
    }
    if (plan.addon_type === "ai_credit_pack" && (subscriptionQ.data?.features["ai.draft.monthly"]?.int_value ?? 0) <= 0) {
      return <StatusPill tone="neutral">Requires AI draft access</StatusPill>;
    }
    const canAutoRenew = modeQ.data?.mode === "paid_pilot" && plan.auto_renew_available && Boolean(subjectQ.data?.subject.billing_email);
    return (
      <div className="flex flex-col items-start gap-3">
        {canAutoRenew ? (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-accent"
              checked={autoRenewPlan === plan.id}
              disabled={checkoutMut.isPending}
              onChange={(event) => setAutoRenewPlan(event.target.checked ? plan.id : null)}
            />
            Renew automatically each {plan.billing_interval === "yearly" ? "year" : "month"}
          </label>
        ) : null}
        <AppButton
          size="sm"
          startContent={<CreditCard size={14} />}
          label={canRecover ? "Restore paid access" : plan.is_addon ? "Buy add-on" : "Choose plan"}
          isLoading={checkoutMut.isPending && checkoutMut.variables === plan.id}
          isDisabled={checkoutMut.isPending && checkoutMut.variables !== plan.id}
          onPress={() => checkoutMut.mutate(plan.id)}
        />
      </div>
    );
  };

  return (
    <Page className="max-w-[1100px]">
      <Link href="/billing" className="inline-flex items-center gap-2 text-sm text-muted hover:text-foreground">
        <ArrowLeft aria-hidden="true" /> Plan &amp; billing
      </Link>

      <header className="flex flex-wrap items-end justify-between gap-5 pb-1">
        <div>
          <h1 className="font-heading text-4xl font-semibold tracking-tight sm:text-5xl">Pricing</h1>
          <p className="mt-3 text-sm text-muted">
            Compare plans for {scope.active?.name ?? "this workspace"}.
          </p>
        </div>
        <Segmented
          aria-label="Billing cycle"
          options={[{ key: "monthly", label: "Monthly" }, { key: "yearly", label: "Yearly" }]}
          value={cycle}
          onChange={setSelectedCycle}
        />
      </header>

      {modeQ.isError && <Alert status="error" description="Unable to check whether checkout is available." />}
      {modeQ.data && !checkoutEnabled && <Alert status="info" description="Paid checkout is currently closed. You can still compare prices and allowances." />}

      <section className="rounded-3xl border border-border bg-surface" aria-label="Compare plans">
        {hasError ? (
          <div className="p-6"><Alert status="error" description="Unable to load pricing. Refresh the page to try again." /></div>
        ) : isLoading ? (
          <p role="status" className="p-6 text-sm text-muted">Loading plans…</p>
        ) : plans.length === 0 ? (
          <EmptyState icon={CreditCard} title="No plans available" description="Try another billing cycle." />
        ) : (
          <div>
            {plans.length > 1 && (
              <div className="border-b border-border/70 p-3 md:hidden">
                <Segmented
                  aria-label="Plan to compare"
                  options={plans.map((plan) => ({ key: plan.plan_code, label: planName(plan) }))}
                  value={mobilePlan.plan_code}
                  onChange={setMobilePlanCode}
                />
              </div>
            )}
            <div role="region" aria-label="Plan prices and allowances" tabIndex={0} className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="align-top">
                    <th scope="col" className="w-[40%] p-3 md:w-[23%] align-bottom text-xs font-semibold text-muted sm:px-6 sm:pb-5">
                      What’s included
                    </th>
                    {plans.map((plan) => (
                      <th key={plan.id} scope="col" className={`min-w-36 p-3 font-normal sm:p-6 md:table-cell md:min-w-52 ${plan.id !== mobilePlan.id ? "hidden" : ""}`}>
                        <div className="space-y-3">
                          <div className="flex items-center gap-2">
                            <span className={`size-2 shrink-0 rounded-full ${plan.plan_code === "free" ? "bg-muted" : "bg-accent"}`} aria-hidden="true" />
                            <span className="font-heading text-base font-semibold">{planName(plan)}</span>
                          </div>
                          <Price plan={plan} />
                          <div className="min-h-8">{renderPlanAction(plan)}</div>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map(([key, label]) => (
                    <tr key={key} className="border-t border-border/70">
                      <th scope="row" className="px-3 py-4 text-xs font-medium sm:px-6 sm:text-sm">{label}</th>
                      {plans.map((plan) => (
                        <td key={plan.id} className={`px-3 py-4 text-sm tabular-nums sm:px-6 md:table-cell ${plan.id !== mobilePlan.id ? "hidden" : ""}`}>
                          {plan.limits?.[key]?.toLocaleString() ?? <span className="text-muted" aria-label="No allowance listed">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {!hasError && !isLoading && addOns.length > 0 && (
        <section className="space-y-4" aria-labelledby="pricing-add-ons">
          <h2 id="pricing-add-ons" className="font-heading text-xl font-semibold">Add-ons</h2>
          <div className="divide-y divide-border/70 rounded-3xl border border-border bg-surface">
            {addOns.map((plan) => (
              <div key={plan.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-6">
                <div className="space-y-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Check size={15} className="text-accent" aria-hidden="true" /> {planName(plan)}
                  </p>
                  <p className="text-sm text-muted">
                    {formatMinorAmount(plan.price_minor, plan.currency, 2)}
                    {plan.billing_interval === "once" ? " one-time" : plan.billing_interval === "yearly" ? " / year" : " / month"}
                  </p>
                </div>
                {renderPlanAction(plan)}
              </div>
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}

export function PlansComparePage() {
  return <WorkspaceGate>{(ws) => <PlansCompareContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
