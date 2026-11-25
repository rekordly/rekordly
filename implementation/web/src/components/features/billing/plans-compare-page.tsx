"use client";

// Pricing: one column per plan (price, one line, one button) above a feature
// table grouped into Usage, Team and Features. The billing period switch shows
// only the periods the catalogue offers, each with its saving against monthly.

import { toast } from "@heroui/react";
import { ArrowLeft, CheckCircle, CreditCard, XCircle } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { EmptyState, Page, Segmented, StatusPill } from "@/components/ui/page";
import { billingApi, billingKeys } from "@/lib/billing";
import { INTERVALS, intervalInfo, isFree, monthlyEquivalentMinor, planName, savingPercent, tierOf, type RecurringInterval } from "@/lib/billing-plans";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { PlanVersion } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

type Subject = "personal" | "business";

type Row = { key: string; label: string; format?: (value: number) => string };
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Usage",
    rows: [
      { key: "records.confirmed.monthly", label: "Records a month" },
      { key: "ai.draft.monthly", label: "AI credits a month" },
      { key: "accounts.active.max", label: "Money accounts" },
      { key: "budgets.active.max", label: "Budgets" },
      { key: "attachments.storage.bytes", label: "Receipt storage", format: (bytes) => (bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`) },
      { key: "history.interactive.months", label: "History you can browse", format: (months) => (months % 12 === 0 ? `${months / 12} ${months === 12 ? "year" : "years"}` : `${months} months`) },
    ],
  },
  {
    title: "Team & locations",
    rows: [
      { key: "business.staff.active.max", label: "Staff logins" },
      { key: "business.outlets.active.max", label: "Outlets" },
      { key: "business.owned.max", label: "Businesses" },
    ],
  },
  {
    title: "Features",
    rows: [
      { key: "csv.import.enabled", label: "Import from CSV" },
      { key: "business.inventory.enabled", label: "Inventory" },
      { key: "business.procurement.enabled", label: "Purchases & suppliers" },
      { key: "business.reports.financial", label: "Financial statements" },
      { key: "business.tax_readiness.enabled", label: "Tax & VAT" },
      { key: "business.storefront.enabled", label: "Online store" },
      { key: "business.ai_document_draft.enabled", label: "AI invoice drafting" },
      { key: "reports.personal.advanced", label: "Advanced reports" },
      { key: "personal.loans.enabled", label: "Loans" },
      { key: "personal.investments.enabled", label: "Investments" },
      { key: "personal.insights.enabled", label: "Insights" },
    ],
  },
];

function valueOf(plan: PlanVersion, key: string): number | boolean | undefined {
  return plan.features?.[key] ?? plan.limits?.[key];
}

function Cell({ value, format }: { value: number | boolean | undefined; format?: (value: number) => string }) {
  if (value === undefined) return <span className="text-muted" aria-label="Not included">—</span>;
  if (typeof value === "boolean") {
    return value
      ? <CheckCircle size={18} weight="fill" className="text-success" aria-label="Included" />
      : <XCircle size={18} weight="fill" className="text-danger/70" aria-label="Not included" />;
  }
  if (value < 0) return <span className="font-medium">Unlimited</span>;
  if (value === 0) return <XCircle size={18} weight="fill" className="text-danger/70" aria-label="Not included" />;
  return <span className="font-medium">{format ? format(value) : value.toLocaleString()}</span>;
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

  const [subjectChoice, setSubjectChoice] = useState<Subject | null>(null);
  const [selectedCycle, setSelectedCycle] = useState<RecurringInterval | null>(null);
  const [mobileTier, setMobileTier] = useState<string | null>(null);
  const [autoRenewPlan, setAutoRenewPlan] = useState<number | null>(null);

  const checkoutMut = useMutation({
    mutationFn: (planVersionId: number) =>
      billingApi.createCheckoutIntent(subjectQ.data!.subject.id, planVersionId, `chk-${workspaceId}-${planVersionId}-${Date.now()}`, autoRenewPlan === planVersionId),
    onSuccess: (intent) => {
      if (intent.authorization_url) {
        window.location.href = intent.authorization_url;
      } else {
        toast.success(`Checkout ${intent.reference} created`);
        router.push(`/billing/checkout?intentId=${intent.id}`);
      }
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Checkout isn't available right now"),
  });

  if (!canViewBilling) {
    return (
      <Page className="max-w-[1100px]">
        <h1 className="font-heading text-3xl font-semibold">Pricing</h1>
        <Alert status="error" title="Permission required" description="Ask the owner for billing access to see plans." />
      </Page>
    );
  }

  const checkoutEnabled = modeQ.data?.checkout_enabled ?? false;
  const subscription = subscriptionQ.data?.subscription;
  const currentPlanId = subscription?.plan_version_id;
  const workspaceSubject = subjectQ.data?.subject.subject_type;
  const subject: Subject = subjectChoice ?? workspaceSubject ?? (scope.mode === "business" ? "business" : "personal");
  const allPlans = (plansQ.data ?? []).filter((plan) => plan.is_available !== false);
  const subjectPlans = allPlans.filter((plan) => plan.subject_type === subject || plan.plan_code === "free");
  const basePlans = subjectPlans.filter((plan) => !plan.is_addon);

  // Periods on offer for this kind of workspace, in a fixed order.
  const offered = INTERVALS.filter((interval) => basePlans.some((plan) => !isFree(plan) && plan.billing_interval === interval.key));
  const currentInterval = offered.find((interval) => interval.key === subscription?.billing_interval)?.key;
  const cycle: RecurringInterval = selectedCycle && offered.some((interval) => interval.key === selectedCycle) ? selectedCycle : currentInterval ?? offered[0]?.key ?? "monthly";

  const monthlyByTier = new Map(basePlans.filter((plan) => plan.billing_interval === "monthly").map((plan) => [tierOf(plan), plan]));
  const bestSaving = (interval: RecurringInterval) =>
    Math.max(0, ...basePlans.filter((plan) => plan.billing_interval === interval).map((plan) => savingPercent(plan, monthlyByTier.get(tierOf(plan)))));

  const plans = basePlans
    .filter((plan) => isFree(plan) || plan.billing_interval === cycle)
    .filter((plan, index, list) => list.findIndex((other) => tierOf(other) === tierOf(plan)) === index)
    .sort((left, right) => (left.tier_rank ?? Number.MAX_SAFE_INTEGER) - (right.tier_rank ?? Number.MAX_SAFE_INTEGER) || Number(BigInt(left.price_minor) - BigInt(right.price_minor)));
  const paid = plans.filter((plan) => !isFree(plan));
  const popularId = (plans.find((plan) => plan.is_popular) ?? (paid.length >= 3 ? paid[1] : undefined))?.id;
  const mobilePlan = plans.find((plan) => tierOf(plan) === mobileTier) ?? plans.find((plan) => plan.id === currentPlanId) ?? plans.find((plan) => plan.id === popularId) ?? plans[0];
  const addOns = subjectPlans.filter((plan) => plan.is_addon);
  const groups = GROUPS.map((group) => ({ ...group, rows: group.rows.filter((row) => plans.some((plan) => valueOf(plan, row.key) !== undefined)) })).filter((group) => group.rows.length > 0);
  const hasError = plansQ.isError || subjectQ.isError || subscriptionQ.isError;
  const isLoading = plansQ.isPending || subjectQ.isPending || (Boolean(subjectId) && subscriptionQ.isPending);
  const otherSubject = Boolean(workspaceSubject) && subject !== workspaceSubject;
  const hide = (plan: PlanVersion) => (mobilePlan && plan.id !== mobilePlan.id ? "hidden md:table-cell" : "");

  const renderPlanAction = (plan: PlanVersion) => {
    const isCurrent = currentPlanId === plan.id;
    const canRecover = isCurrent && (subscription?.state === "expired" || subscription?.state === "past_due" || subscription?.state === "grace");
    if (isCurrent && !canRecover) return <div className="flex h-10 items-center justify-center rounded-full bg-surface-tertiary text-[13px] font-medium text-muted">Current plan</div>;
    if (otherSubject) return <p className="text-[12px] text-muted">Switch to a {subject} workspace to choose this.</p>;
    if (!canManagePlan || !checkoutEnabled || !subscription) return null;
    if (isFree(plan)) return <AppButton fullWidth variant="secondary" label="Move to Free" onPress={() => router.push("/billing/downgrade")} />;
    if (plan.addon_type === "ai_credit_pack" && (subscriptionQ.data?.features["ai.draft.monthly"]?.int_value ?? 0) <= 0) {
      return <StatusPill tone="neutral">Needs a plan with AI</StatusPill>;
    }
    const canAutoRenew = modeQ.data?.mode === "paid_pilot" && plan.auto_renew_available && Boolean(subjectQ.data?.subject.billing_email);
    return (
      <div className="space-y-2">
        <AppButton
          fullWidth
          variant={plan.id === popularId || plan.is_addon ? "primary" : "secondary"}
          startContent={<CreditCard size={15} />}
          label={canRecover ? "Restore plan" : plan.is_addon ? "Buy" : "Choose plan"}
          isLoading={checkoutMut.isPending && checkoutMut.variables === plan.id}
          isDisabled={checkoutMut.isPending && checkoutMut.variables !== plan.id}
          onPress={() => checkoutMut.mutate(plan.id)}
        />
        {canAutoRenew ? (
          <label className="flex items-center justify-center gap-2 text-[12px] text-muted">
            <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={autoRenewPlan === plan.id} disabled={checkoutMut.isPending}
              onChange={(event) => setAutoRenewPlan(event.target.checked ? plan.id : null)} />
            Renew automatically
          </label>
        ) : null}
      </div>
    );
  };

  return (
    <Page className="max-w-[1120px]">
      <Link href="/billing" className="inline-flex items-center gap-2 text-[13px] text-muted hover:text-foreground">
        <ArrowLeft aria-hidden="true" /> Plan &amp; billing
      </Link>

      <header className="mx-auto max-w-2xl space-y-5 text-center">
        <div>
          <h1 className="font-heading text-[34px] font-semibold tracking-[-0.03em] sm:text-[44px]">Simple pricing. No hidden fees.</h1>
          <p className="mt-2 text-[15px] text-muted">Start free. Upgrade when you need more records, AI credits or staff logins.</p>
        </div>
        <div className="flex flex-col items-center gap-3">
          <Segmented aria-label="Workspace type" options={[{ key: "personal", label: "Personal" }, { key: "business", label: "Business" }]} value={subject} onChange={(next) => { setSubjectChoice(next as Subject); setMobileTier(null); }} />
          {offered.length > 1 ? (
            <div role="group" aria-label="Billing cycle" className="inline-flex flex-wrap justify-center gap-1 rounded-full border border-border bg-surface p-1">
              {offered.map((interval) => {
                const saving = bestSaving(interval.key);
                const active = interval.key === cycle;
                return (
                  <button key={interval.key} type="button" aria-pressed={active} onClick={() => setSelectedCycle(interval.key)}
                    className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition-colors ${active ? "bg-foreground text-background" : "text-muted hover:text-foreground"}`}>
                    {interval.label}
                    {saving > 0 ? <span className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${active ? "bg-background/20" : "bg-primary-soft text-primary"}`}>−{saving}%</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </header>

      {modeQ.isError ? <Alert status="error" description="Couldn't check whether checkout is open." /> : null}
      {modeQ.data && !checkoutEnabled ? <Alert status="info" description="Paid checkout is closed for now. You can still compare plans." /> : null}

      <section aria-label="Compare plans" className="overflow-hidden rounded-3xl border border-border bg-surface">
        {hasError ? (
          <div className="p-6"><Alert status="error" description="Couldn't load plans. Refresh to try again." /></div>
        ) : isLoading ? (
          <div role="status" aria-label="Loading plans" className="grid gap-4 p-6 md:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-48 animate-pulse rounded-2xl bg-surface-secondary" />)}</div>
        ) : plans.length === 0 ? (
          <EmptyState icon={CreditCard} title="No plans to show" description="Try another billing period." />
        ) : (
          <>
            {plans.length > 1 ? (
              <div className="border-b border-border p-3 md:hidden">
                <Segmented aria-label="Plan to see" options={plans.map((plan) => ({ key: tierOf(plan), label: planName(plan) }))} value={mobilePlan ? tierOf(mobilePlan) : ""} onChange={setMobileTier} />
              </div>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="align-top">
                    <th scope="col" className="w-[44%] p-5 align-bottom text-[12px] font-medium text-muted sm:p-6 md:w-[24%]">
                      <span className="sr-only">Feature</span>
                    </th>
                    {plans.map((plan) => {
                      const monthly = monthlyByTier.get(tierOf(plan));
                      const saving = savingPercent(plan, monthly);
                      const period = intervalInfo(plan.billing_interval);
                      const popular = plan.id === popularId;
                      return (
                        <th key={plan.id} scope="col" className={`p-5 font-normal sm:p-6 ${popular ? "bg-primary-soft/35" : ""} ${hide(plan)}`}>
                          <div className="flex h-full flex-col gap-4">
                            <div>
                              <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                                {planName(plan)}
                                {popular ? <span className="rounded-full bg-primary px-2 py-0.5 text-[10.5px] font-semibold text-white">Popular</span> : null}
                              </p>
                              {plan.description ? <p className="mt-1 text-[12.5px] leading-snug text-muted">{plan.description}</p> : null}
                            </div>
                            <div>
                              <p className="flex flex-wrap items-baseline gap-x-1">
                                <span className="font-heading text-[28px] font-semibold tracking-[-0.02em]">{formatMinorAmount(plan.price_minor, plan.currency, 0)}</span>
                                {!isFree(plan) && period ? <span className="text-[12.5px] text-muted">/ {period.short}</span> : null}
                              </p>
                              <p className="mt-0.5 min-h-[18px] text-[12px] text-muted">
                                {isFree(plan) ? "Free forever" : period && period.months > 1 ? `${formatMinorAmount(monthlyEquivalentMinor(plan), plan.currency, 0)} / month${saving > 0 ? ` · save ${saving}%` : ""}` : ""}
                              </p>
                            </div>
                            <div className="mt-auto">{renderPlanAction(plan)}</div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.title}>
                      <tr className="border-t border-border">
                        <th scope="colgroup" colSpan={plans.length + 1} className="px-5 pt-6 pb-2 text-[13px] font-semibold text-primary sm:px-6">{group.title}</th>
                      </tr>
                      {group.rows.map((row) => (
                        <tr key={row.key} className="border-t border-border/60">
                          <th scope="row" className="px-5 py-3.5 text-[13.5px] font-normal sm:px-6">{row.label}</th>
                          {plans.map((plan) => (
                            <td key={plan.id} className={`px-5 py-3.5 text-[13.5px] tabular sm:px-6 ${plan.id === popularId ? "bg-primary-soft/35" : ""} ${hide(plan)}`}>
                              <Cell value={valueOf(plan, row.key)} format={row.format} />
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
        <section className="space-y-3" aria-labelledby="pricing-add-ons">
          <div>
            <h2 id="pricing-add-ons" className="text-[18px] font-semibold">Add-ons</h2>
            <p className="mt-0.5 text-[13.5px] text-muted">Add more when you need it, without changing plan.</p>
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {addOns.map((plan) => (
              <div key={plan.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div>
                  <p className="text-[14px] font-medium">{planName(plan)}</p>
                  <p className="text-[13px] text-muted">
                    {formatMinorAmount(plan.price_minor, plan.currency, 0)}
                    {plan.billing_interval === "once" ? " one-time" : ` / ${intervalInfo(plan.billing_interval)?.short ?? "month"}`}
                  </p>
                </div>
                <div className="w-full sm:w-40">{renderPlanAction(plan)}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </Page>
  );
}

export function PlansComparePage() {
  return <WorkspaceGate>{(ws) => <PlansCompareContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
