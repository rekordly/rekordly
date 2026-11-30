"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { billingApi, billingKeys } from "@/lib/billing";
import { currencyExponent } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";

const catalogueFilter = { subject_type: "account", is_addon: false };

export function LandingPricing() {
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const catalogue = useQuery({
    queryKey: [...billingKeys.plans("account"), "landing"],
    queryFn: () => billingApi.listPlans(catalogueFilter),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const plans = (catalogue.data ?? [])
    .filter((plan) => plan.is_available && (plan.price_minor === "0" || plan.billing_interval === interval))
    .sort((left, right) => (left.tier_rank ?? 0) - (right.tier_rank ?? 0) || left.id - right.id);

  return (
    <>
      <div role="group" aria-label="Billing period" className="mx-auto mt-7 flex w-fit gap-1 rounded-full border border-border bg-surface p-1">
        {(["monthly", "yearly"] as const).map((period) => (
          <button
            key={period}
            type="button"
            aria-pressed={period === interval}
            onClick={() => setInterval(period)}
            className={`rounded-full px-5 py-2 text-sm font-bold ${period === interval ? "bg-foreground text-background" : "text-muted hover:text-foreground"}`}
          >
            {period === "monthly" ? "Monthly" : "Yearly"}
          </button>
        ))}
      </div>
      {catalogue.isPending ? <p role="status" className="mt-8 text-center text-muted">Loading plans…</p> : null}
      {catalogue.isError || (catalogue.isSuccess && plans.length === 0) ? (
        <p className="mt-8 text-center text-muted">Pricing is temporarily unavailable. <Link href="/billing" className="font-bold text-primary-soft-foreground underline">Open billing</Link></p>
      ) : null}
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((plan) => {
          const free = plan.price_minor === "0";
          const aiCredits = plan.limits?.["ai.draft.monthly"];
          return (
            <article key={plan.id} className={`flex flex-col rounded-3xl border p-5 text-left sm:p-6 ${plan.is_popular ? "border-primary bg-primary-soft" : "border-border bg-surface"}`}>
              <h3 className="text-lg font-bold">{plan.display_name.replace(/ \([^()]+\)$/, "")}</h3>
              <p className="mt-4 text-2xl font-bold tracking-tight tabular-nums">{formatMinorAmount(plan.price_minor, plan.currency, currencyExponent(plan.currency))}</p>
              <p className="mt-1 text-sm text-muted">{free ? "Free plan" : interval === "yearly" ? "Billed yearly" : "Billed monthly"}</p>
              {plan.description ? <p className="mt-4 text-sm leading-relaxed text-muted">{plan.description}</p> : null}
              {aiCredits && aiCredits > 0 ? <p className="mt-4 flex items-center gap-2 text-sm"><Check size={15} aria-hidden="true" /> {aiCredits.toLocaleString()} monthly AI credits</p> : null}
              <div className="mt-auto pt-6">
                <Link href={free ? "/login" : "/billing"} className="flex min-h-10 items-center justify-center gap-2 rounded-full border border-border bg-surface px-3 text-sm font-bold hover:bg-surface-secondary">
                  {free ? "Get started" : "View plan"} <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
