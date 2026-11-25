"use client";

import { toast } from "@heroui/react";
import { CheckCircle, CreditCard, Sparkle } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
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

function planLimitDetails(plan: PlanVersion) {
  return planLimitLabels.flatMap(([key, label]) => {
    const limit = plan.limits?.[key];
    return limit === undefined ? [] : [{ label, value: limit.toLocaleString() }];
  });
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
        <PageHeader title="Compare Plans" description="Free, Personal Plus, Business, and add-ons." />
        <Alert status="error" title="Permission required" description="You lack billing.view permission." />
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

  const renderPlanAction = (plan: PlanVersion) => {
    const isCurrent = currentPlanId === plan.id;
    const canRecover = isCurrent && (subscription?.state === "expired" || subscription?.state === "past_due" || subscription?.state === "grace");
    if (isCurrent && !canRecover) {
      return <StatusPill tone="success">Current plan</StatusPill>;
    }
    if (!canManagePlan || !checkoutEnabled || !subscription) return null;
    if (Number(plan.price_minor) === 0) {
      return <Link href="/billing/downgrade"><AppButton size="sm" variant="secondary" label="Review downgrade" /></Link>;
    }
    if (plan.addon_type === "ai_credit_pack" && (subscriptionQ.data?.features["ai.draft.monthly"]?.int_value ?? 0) <= 0) {
      return <StatusPill tone="neutral">Requires AI draft access</StatusPill>;
    }
    const canAutoRenew = modeQ.data?.mode === "paid_pilot" && plan.auto_renew_available && Boolean(subjectQ.data?.subject.billing_email);
    return (
      <div className="flex flex-wrap items-center justify-end gap-3">
        {canAutoRenew ? (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-accent"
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
    <Page>
      <PageHeader
        title="Plans & Add-ons"
        description="Compare what each plan includes."
        actions={
          <Link href="/billing">
            <AppButton variant="tertiary" label="Back to billing" />
          </Link>
        }
      />

      {modeQ.isError ? <Alert status="error" description="Unable to load commercial mode status." /> : null}

      {modeQ.data && !checkoutEnabled ? (
        <Alert
          status="info"
          title={`Commercial mode: ${modeQ.data.mode.replaceAll("_", " ")}`}
          description="Paid checkout is currently disabled. You can compare plan hypotheses and limits without any charge."
        />
      ) : null}

      <DataView<PlanVersion>
        title="Plan versions & add-ons"
        rows={workspacePlans}
        selectable={false}
        searchPlaceholder="Search plans and add-ons"
        getSearchText={(plan) => `${plan.display_name} ${plan.billing_interval}` }
        rowKey={(p) => p.id}
        isLoading={plansQ.isPending || subjectQ.isPending || (Boolean(subjectId) && subscriptionQ.isPending)}
        isError={plansQ.isError || subjectQ.isError || subscriptionQ.isError}
        columns={[
          {
            key: "name",
            label: "Plan / Add-on",
            render: (p) => (
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{p.display_name}</span>
                  <StatusPill tone="neutral">{`v${p.version}`}</StatusPill>
                  {p.is_addon ? <StatusPill tone="warning">Add-on</StatusPill> : null}
                </div>
                <p className="text-xs text-default-500">
                  {p.subject_type} · {p.billing_interval} · {p.tax_behavior} tax
                </p>
              </div>
            ),
          },
          {
            key: "limits",
            label: "Plan allowances",
            render: (plan) => {
              const limits = planLimitDetails(plan);
              return limits.length ? (
                <ul className="space-y-0.5 text-sm">
                  {limits.map(({ label, value }) => <li key={label}>{label} · {value}</li>)}
                </ul>
              ) : <span className="text-muted">—</span>;
            },
          },
          { key: "price", label: "Price", align: "right", render: (p) => formatMinorAmount(p.price_minor, p.currency, 2) },
          {
            key: "action",
            label: "",
            align: "right",
            render: renderPlanAction,
          },
        ]}
        renderCard={(p) => (
          <div className="space-y-2">
            <RecordCard
              icon={p.is_addon ? <Sparkle size={18} weight="duotone" /> : <CheckCircle size={18} weight="duotone" />}
              reference={`${p.subject_type} · ${p.billing_interval} · v${p.version}`}
              title={p.display_name}
              amount={formatMinorAmount(p.price_minor, p.currency, 2)}
              meta={planLimitDetails(p)}
              status={<StatusPill tone={currentPlanId === p.id ? "success" : "neutral"}>{currentPlanId === p.id ? "Current" : p.is_addon ? "Add-on" : "Plan"}</StatusPill>}
            />
            {renderPlanAction(p)}
          </div>
        )}
        empty={<EmptyState icon={CreditCard} title="No plans available" description="Plan versions have not been configured." />}
      />
    </Page>
  );
}

export function PlansComparePage() {
  return <WorkspaceGate>{(ws) => <PlansCompareContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
