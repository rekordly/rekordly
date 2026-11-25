"use client";

// Pricing, laid out like a classic comparison page: a short centred title, a
// pill switch for the billing period, one column per plan (name, price, one
// line, button) and a ✓/✗ table under it, grouped into coloured sections.
// One plan covers the whole account: personal and business together.

import { toast } from "@heroui/react";
import { ArrowLeft, Check, CreditCard, X } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { billingApi, billingKeys } from "@/lib/billing";
import { INTERVALS, intervalInfo, isFree, monthlyEquivalentMinor, planName, savingPercent, tierOf, type RecurringInterval } from "@/lib/billing-plans";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { PLAN_FEATURE_GROUPS, planRowValue, type PlanValue } from "@/lib/plan-features";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { PlanVersion } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

function Mark({ value, format }: { value: PlanValue; format?: (value: number) => string }) {
  const yes = <span className="grid size-5 place-items-center rounded-full bg-success/15 text-success" aria-label="Included"><Check size={11} weight="bold" /></span>;
  const no = <span className="grid size-5 place-items-center rounded-full bg-danger/10 text-danger" aria-label="Not included"><X size={11} weight="bold" /></span>;
  if (value === undefined) return <span className="text-muted">—</span>;
  if (typeof value === "boolean") return value ? yes : no;
  if (value < 0) return <span>Unlimited</span>;
  if (value === 0) return no;
  return <span>{format ? format(value) : value.toLocaleString()}</span>;
}

function PlansCompareContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const router = useRouter();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const canManagePlan = hasWorkspacePermission(scope, PERMISSIONS.BILLING_MANAGE_PLAN);

  const modeQ = useQuery({ queryKey: billingKeys.commercialMode(), queryFn: () => billingApi.getCommercialMode() });
  const plansQ = useQuery({ queryKey: billingKeys.plans(), queryFn: () => billingApi.listPlans() });
  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });
  const subjectId = subjectQ.data?.subject.id;
  const subscriptionQ = useQuery({ queryKey: billingKeys.subscription(subjectId ?? 0), queryFn: () => billingApi.getSubscription(subjectId!), enabled: Boolean(subjectId) });

  const [selectedCycle, setSelectedCycle] = useState<RecurringInterval | null>(null);
  const [mobileTier, setMobileTier] = useState<string | null>(null);

  const checkoutMut = useMutation({
    mutationFn: (planVersionId: number) =>
      billingApi.createCheckoutIntent(subjectQ.data!.subject.id, planVersionId, `chk-${workspaceId}-${planVersionId}-${Date.now()}`, false),
    onSuccess: (intent) => {
      if (intent.authorization_url) window.location.href = intent.authorization_url;
      else router.push(`/billing/checkout?intentId=${intent.id}`);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Checkout isn't available right now"),
  });

  if (!canViewBilling) {
    return (
      <div className="mx-auto max-w-[1120px]">
        <Alert status="error" title="Permission required" description="Ask the owner for billing access." />
      </div>
    );
  }

  const checkoutEnabled = modeQ.data?.checkout_enabled ?? false;
  const subscription = subscriptionQ.data?.subscription;
  const currentPlanId = subscription?.plan_version_id;
  const workspaceSubject = subjectQ.data?.subject.subject_type;
  const basePlans = (plansQ.data ?? []).filter((plan) => plan.is_available !== false && !plan.is_addon);
  const addOns = (plansQ.data ?? []).filter((plan) => plan.is_available !== false && plan.is_addon && plan.subject_type !== "personal");

  const offered = INTERVALS.filter((interval) => basePlans.some((plan) => !isFree(plan) && plan.billing_interval === interval.key));
  const currentInterval = offered.find((interval) => interval.key === subscription?.billing_interval)?.key;
  const cycle: RecurringInterval = selectedCycle && offered.some((interval) => interval.key === selectedCycle) ? selectedCycle : currentInterval ?? offered[0]?.key ?? "monthly";
  const monthlyByTier = new Map(basePlans.filter((plan) => plan.billing_interval === "monthly").map((plan) => [tierOf(plan), plan]));
  const bestSaving = (interval: RecurringInterval) =>
    Math.max(0, ...basePlans.filter((plan) => plan.billing_interval === interval).map((plan) => savingPercent(plan, monthlyByTier.get(tierOf(plan)))));

  const plans = basePlans
    .filter((plan) => isFree(plan) || plan.billing_interval === cycle)
    .filter((plan, index, list) => list.findIndex((other) => tierOf(other) === tierOf(plan)) === index)
    .sort((left, right) => (left.tier_rank ?? 999) - (right.tier_rank ?? 999) || Number(BigInt(left.price_minor) - BigInt(right.price_minor)));
  const popularId = plans.find((plan) => plan.is_popular)?.id;
  const mobilePlan = plans.find((plan) => tierOf(plan) === mobileTier) ?? plans.find((plan) => plan.id === popularId) ?? plans[0];
  const groups = PLAN_FEATURE_GROUPS.map((group) => ({ ...group, rows: group.rows.filter((row) => row.always || plans.some((plan) => planRowValue(plan, row) !== undefined)) }))
    .filter((group) => group.rows.some((row) => !row.always));
  const hasError = plansQ.isError || subjectQ.isError || subscriptionQ.isError;
  const isLoading = plansQ.isPending || subjectQ.isPending || (Boolean(subjectId) && subscriptionQ.isPending);
  const hide = (plan: PlanVersion) => (mobilePlan && plan.id !== mobilePlan.id ? "hidden md:table-cell" : "");

  const action = (plan: PlanVersion) => {
    const base = "inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full text-[13.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60";
    const isCurrent = currentPlanId === plan.id;
    if (isCurrent) return <span className={`${base} bg-surface-tertiary text-muted`}>Current plan</span>;
    const wrongSpace = plan.subject_type !== "account" && workspaceSubject && plan.subject_type !== workspaceSubject && !isFree(plan);
    const disabled = !canManagePlan || !checkoutEnabled || !subscription || Boolean(wrongSpace) || checkoutMut.isPending;
    const look = plan.id === popularId ? "bg-primary text-white hover:bg-primary-hover" : "bg-primary-soft text-primary hover:bg-primary-soft/70";
    return (
      <button type="button" disabled={disabled} className={`${base} ${look}`}
        title={wrongSpace ? `Open your ${plan.subject_type} space to choose this plan` : undefined}
        onClick={() => (isFree(plan) ? router.push("/billing/downgrade") : checkoutMut.mutate(plan.id))}>
        {checkoutMut.isPending && checkoutMut.variables === plan.id ? "Opening…" : isFree(plan) ? "Move to Free" : "Choose plan"}
      </button>
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1120px] space-y-4">
      <Link href="/billing" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft size={14} aria-hidden="true" /> Plan &amp; billing
      </Link>

      <section aria-label="Compare plans" className="rounded-3xl border border-border bg-surface px-4 py-8 sm:px-8 sm:py-10">
        <header className="mx-auto max-w-xl text-center">
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.03em] sm:text-[40px]">Simple, honest pricing.</h1>
          <p className="mt-2 text-[14px] text-muted">One plan covers your personal money and your business.</p>
          {offered.length > 1 ? (
            <div role="group" aria-label="Billing cycle" className="mt-6 inline-flex flex-wrap justify-center gap-1 rounded-full bg-surface-secondary p-1">
              {offered.map((interval) => {
                const saving = bestSaving(interval.key);
                const active = interval.key === cycle;
                return (
                  <button key={interval.key} type="button" aria-pressed={active} onClick={() => setSelectedCycle(interval.key)}
                    className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition-all ${active ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground"}`}>
                    {interval.label}
                    {saving > 0 ? <span className="text-[11px] font-semibold text-primary">−{saving}%</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </header>

        {modeQ.data && !checkoutEnabled ? <div className="mx-auto mt-6 max-w-xl"><Alert status="info" description="Checkout is closed for now. You can still compare plans." /></div> : null}

        {hasError ? (
          <div className="mt-8"><Alert status="error" description="Couldn't load plans. Refresh to try again." /></div>
        ) : isLoading ? (
          <div role="status" aria-label="Loading plans" className="mt-10 grid gap-4 md:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-56 animate-pulse rounded-2xl bg-surface-secondary" />)}</div>
        ) : plans.length === 0 ? (
          <div className="mt-8"><EmptyState icon={CreditCard} title="No plans to show" description="Try another billing period." /></div>
        ) : (
          <>
            {plans.length > 1 ? (
              <div className="mt-8 flex justify-center gap-1.5 overflow-x-auto md:hidden">
                {plans.map((plan) => {
                  const active = mobilePlan?.id === plan.id;
                  return (
                    <button key={plan.id} type="button" onClick={() => setMobileTier(tierOf(plan))}
                      className={`h-8 shrink-0 cursor-pointer rounded-full px-3.5 text-[13px] font-medium ${active ? "bg-primary text-white" : "bg-surface-secondary text-muted"}`}>
                      {planName(plan)}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="mt-8 overflow-x-auto md:mt-12">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="align-bottom">
                    <th scope="col" className="w-[42%] pb-6 md:w-[24%]"><span className="sr-only">Feature</span></th>
                    {plans.map((plan) => {
                      const period = intervalInfo(plan.billing_interval);
                      const saving = savingPercent(plan, monthlyByTier.get(tierOf(plan)));
                      return (
                        <th key={plan.id} scope="col" className={`px-3 pb-6 align-top font-normal ${hide(plan)}`}>
                          <div className="flex h-full flex-col">
                            <p className="flex flex-wrap items-center gap-2 text-[16px] font-bold">
                              {planName(plan)}
                              {plan.id === popularId ? <span className="rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary">Popular</span> : null}
                            </p>
                            <p className="mt-2 flex items-baseline gap-1">
                              <span className="font-heading text-[30px] font-bold tracking-[-0.02em]">{formatMinorAmount(plan.price_minor, plan.currency, 0)}</span>
                              {!isFree(plan) && period ? <span className="text-[13px] text-muted">/{period.short}</span> : null}
                            </p>
                            <p className="mt-1 min-h-[34px] text-[12.5px] leading-snug text-muted">
                              {plan.description || (isFree(plan) ? "To get started." : "")}
                              {period && period.months > 1 && !isFree(plan) ? <span className="block">{formatMinorAmount(monthlyEquivalentMinor(plan), plan.currency, 0)}/month{saving > 0 ? ` · save ${saving}%` : ""}</span> : null}
                            </p>
                            <div className="mt-4">{action(plan)}</div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.title}>
                      <tr>
                        <th scope="colgroup" colSpan={plans.length + 1} className="border-b border-separator pt-6 pb-2.5 text-[13.5px] font-semibold text-primary">{group.title}</th>
                      </tr>
                      {group.rows.map((row) => (
                        <tr key={row.label} className="border-b border-separator">
                          <th scope="row" className="py-3 pr-3 text-[13.5px] font-medium">{row.label}</th>
                          {plans.map((plan) => (
                            <td key={plan.id} className={`px-3 py-3 text-[13.5px] tabular ${hide(plan)}`}>
                              <Mark value={planRowValue(plan, row)} format={row.format} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {!hasError && !isLoading && addOns.length > 0 ? (
        <section aria-labelledby="pricing-add-ons" className="rounded-3xl border border-border bg-surface p-5 sm:p-6">
          <h2 id="pricing-add-ons" className="text-[15px] font-semibold">Add-ons</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {addOns.map((plan) => (
              <li key={plan.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface-secondary px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-medium">{planName(plan)}</span>
                  <span className="text-[12.5px] text-muted">
                    {formatMinorAmount(plan.price_minor, plan.currency, 0)}{plan.billing_interval === "once" ? " once" : `/${intervalInfo(plan.billing_interval)?.short ?? "month"}`}
                  </span>
                </span>
                {canManagePlan && checkoutEnabled && subscription ? (
                  <button type="button" onClick={() => checkoutMut.mutate(plan.id)} disabled={checkoutMut.isPending}
                    className="h-8 shrink-0 cursor-pointer rounded-full bg-surface px-3.5 text-[12.5px] font-semibold text-primary hover:bg-primary-soft disabled:opacity-60">Add</button>
                ) : <StatusPill tone="neutral">Add-on</StatusPill>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function PlansComparePage() {
  return <WorkspaceGate>{(ws) => <PlansCompareContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
