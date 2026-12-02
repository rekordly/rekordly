"use client";

// Landing pricing: the live account plans as cards. The popular plan is a dark
// card with a glow (it stays dark in both themes); the rest follow the theme.

import { ArrowUpRight, Check } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { billingApi, billingKeys } from "@/lib/billing";
import { isFree, monthlyEquivalentMinor, planName, savingPercent, tierOf } from "@/lib/billing-plans";
import { formatMinorAmount } from "@/lib/money";
import type { PlanVersion } from "@/types/billing";

const catalogueFilter = { subject_type: "account", is_addon: false };

function points(plan: PlanVersion) {
  const limit = (key: string) => plan.limits?.[key];
  const count = (value: number | undefined, one: string, many: string) =>
    value === undefined ? null : value < 0 ? `Unlimited ${many}` : value === 0 ? null : `${value.toLocaleString()} ${value === 1 ? one : many}`;
  return [
    count(limit("records.confirmed.monthly"), "record a month", "records a month"),
    count(limit("ai.draft.monthly"), "AI credit a month", "AI credits a month"),
    limit("business.staff.active.max") === 0 ? "Just you" : count(limit("business.staff.active.max"), "staff login", "staff logins"),
    plan.features?.["module.pos.enabled"] ? "Point of sale & stock" : null,
    plan.features?.["module.accounting.enabled"] ? "Accounting & purchase orders" : null,
  ].filter((item): item is string => Boolean(item)).slice(0, 4);
}

export function LandingPricing() {
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const catalogue = useQuery({
    queryKey: [...billingKeys.plans("account"), "landing"],
    queryFn: () => billingApi.listPlans(catalogueFilter),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const all = (catalogue.data ?? []).filter((plan) => plan.is_available !== false);
  const monthlyByTier = new Map(all.filter((plan) => plan.billing_interval === "monthly").map((plan) => [tierOf(plan), plan]));
  const plans = all
    .filter((plan) => isFree(plan) || plan.billing_interval === interval)
    .sort((left, right) => (left.tier_rank ?? 0) - (right.tier_rank ?? 0) || left.id - right.id);
  const yearlySaving = Math.max(0, ...all.filter((plan) => plan.billing_interval === "yearly").map((plan) => savingPercent(plan, monthlyByTier.get(tierOf(plan)))));

  return (
    <>
      <div className="mt-8 flex justify-center">
        <div role="group" aria-label="Billing period" className="inline-flex gap-1 rounded-full bg-surface-secondary p-1 ring-1 ring-border">
          {(["monthly", "yearly"] as const).map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={period === interval}
              onClick={() => setInterval(period)}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-5 text-[13.5px] font-medium transition-all ${period === interval ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground"}`}
            >
              {period === "monthly" ? "Monthly" : "Yearly"}
              {period === "yearly" && yearlySaving > 0 ? <span className="text-[11.5px] font-semibold text-primary">−{yearlySaving}%</span> : null}
            </button>
          ))}
        </div>
      </div>

      {catalogue.isPending ? (
        <div role="status" aria-label="Loading plans" className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((item) => <div key={item} className="h-80 animate-pulse rounded-3xl bg-surface-secondary" />)}
        </div>
      ) : null}
      {catalogue.isError || (catalogue.isSuccess && plans.length === 0) ? (
        <p className="mt-10 text-center text-muted">Pricing is loading slowly. <Link href="/login" className="font-semibold text-primary underline">Start free</Link> and choose a plan inside.</p>
      ) : null}

      <div className="mt-10 grid gap-4 text-left sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((plan) => {
          const free = isFree(plan);
          const popular = Boolean(plan.is_popular);
          return (
            <article
              key={plan.id}
              className={`relative flex flex-col overflow-hidden rounded-3xl p-6 ${popular ? "dark bg-[#060b08] text-foreground ring-1 ring-primary/50 shadow-[0_30px_80px_-30px_rgba(34,197,94,0.55)]" : "border border-border bg-surface"}`}
            >
              {popular ? <div aria-hidden="true" className="absolute -top-24 left-1/2 h-48 w-64 -translate-x-1/2 rounded-full bg-primary/30 blur-3xl" /> : null}
              <div className="relative flex items-center justify-between gap-2">
                <h3 className={`text-[17px] font-semibold ${popular ? "text-white" : ""}`}>{planName(plan)}</h3>
                {popular ? <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-white">Popular</span> : null}
              </div>
              <p className={`relative mt-5 flex items-baseline gap-1 ${popular ? "text-white" : ""}`}>
                <span className="font-heading text-[36px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{formatMinorAmount(plan.price_minor, plan.currency, 0)}</span>
                {!free ? <span className={`text-[13px] ${popular ? "text-white/60" : "text-muted"}`}>/{interval === "yearly" ? "year" : "month"}</span> : null}
              </p>
              <p className={`relative mt-1 min-h-[18px] text-[12.5px] ${popular ? "text-white/55" : "text-muted"}`}>
                {free ? "Free forever" : interval === "yearly" ? `${formatMinorAmount(monthlyEquivalentMinor(plan), plan.currency, 0)}/month, billed yearly` : "Billed monthly"}
              </p>
              {plan.description ? <p className={`relative mt-4 text-[14px] leading-relaxed ${popular ? "text-white/70" : "text-muted"}`}>{plan.description}</p> : null}
              <ul className="relative mt-5 space-y-2.5">
                {points(plan).map((point) => (
                  <li key={point} className={`flex items-start gap-2.5 text-[13.5px] ${popular ? "text-white/85" : ""}`}>
                    <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full ${popular ? "bg-primary text-white" : "bg-primary-soft text-primary"}`}><Check size={9} weight="bold" /></span>
                    {point}
                  </li>
                ))}
              </ul>
              <div className="relative mt-auto pt-7">
                <Link
                  href="/login"
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-full text-[14px] font-semibold transition-colors ${popular ? "bg-primary text-white hover:bg-primary-hover" : "bg-surface-secondary text-foreground ring-1 ring-border hover:bg-surface-tertiary"}`}
                >
                  {free ? "Start free" : "Get started"} <ArrowUpRight size={15} weight="bold" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
