"use client";

// Landing pricing: the live account plans as cards. The popular plan is a dark
// card with a glow (it stays dark in both themes); the rest follow the theme.

import { ArrowUpRight, CaretLeft, CaretRight, Check } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { billingApi, billingKeys } from "@/lib/billing";
import { isFree, monthlyEquivalentMinor, planName, savingPercent, tierOf } from "@/lib/billing-plans";
import { formatPrice } from "@/lib/money";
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

export function LandingPricing({ initialPlans = [] }: { initialPlans?: PlanVersion[] }) {
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  const catalogue = useQuery({
    queryKey: [...billingKeys.plans("account"), "landing"],
    queryFn: () => billingApi.listPlans(catalogueFilter),
    staleTime: 5 * 60_000,
    retry: false,
    // Server-fetched plans render immediately; the browser refresh is optional.
    initialData: initialPlans.length > 0 ? initialPlans : undefined,
  });
  const all = (catalogue.data ?? []).filter((plan) => plan.is_available !== false);
  const monthlyByTier = new Map(all.filter((plan) => plan.billing_interval === "monthly").map((plan) => [tierOf(plan), plan]));
  const plans = all
    .filter((plan) => isFree(plan) || plan.billing_interval === interval)
    .sort((left, right) => (left.tier_rank ?? 0) - (right.tier_rank ?? 0) || left.id - right.id);
  const yearlySaving = Math.max(0, ...all.filter((plan) => plan.billing_interval === "yearly").map((plan) => savingPercent(plan, monthlyByTier.get(tierOf(plan)))));

  // Cards sit in one row; when they don't all fit, the row scrolls sideways
  // and the arrows show which way there is more.
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const measure = () => setEdges({ start: element.scrollLeft <= 4, end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 4 });
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      element.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [plans.length, interval]);
  const scrollBy = (direction: 1 | -1) => {
    const element = track.current;
    const card = element?.querySelector<HTMLElement>("article");
    element?.scrollBy({ left: direction * ((card?.offsetWidth ?? 300) + 16), behavior: "smooth" });
  };
  const scrollable = !(edges.start && edges.end);
  const arrow = "grid size-10 cursor-pointer place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-default disabled:opacity-35";

  return (
    <>
      <div className="mt-8 flex justify-center">
        <div role="group" aria-label="Billing period" className="inline-flex gap-1 rounded-[12px] bg-surface-secondary p-1 ring-1 ring-border">
          {(["monthly", "yearly"] as const).map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={period === interval}
              onClick={() => setInterval(period)}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[9px] px-5 text-[14px] font-medium transition-all ${period === interval ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground"}`}
            >
              {period === "monthly" ? "Monthly" : "Yearly"}
              {period === "yearly" && yearlySaving > 0 ? <span className="rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-medium text-white">{yearlySaving}% off</span> : null}
            </button>
          ))}
        </div>
      </div>

      {catalogue.isPending && initialPlans.length === 0 ? (
        <div role="status" aria-label="Loading plans" className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((item) => <div key={item} className="h-80 animate-pulse rounded-3xl bg-surface-secondary" />)}
        </div>
      ) : null}
      {plans.length === 0 && (catalogue.isError || catalogue.isSuccess) ? (
        <p className="mt-10 text-center text-muted">Pricing is loading slowly. <Link href="/login" className="font-semibold text-primary underline">Start free</Link> and choose a plan inside.</p>
      ) : null}

      <div ref={track} className="-mx-5 mt-10 flex snap-x snap-mandatory scroll-px-5 gap-4 overflow-x-auto px-5 pb-2 text-left [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 [&::-webkit-scrollbar]:hidden">
        {plans.map((plan) => {
          const free = isFree(plan);
          const popular = Boolean(plan.is_popular);
          return (
            <article
              key={plan.id}
              className={`relative flex w-[82%] max-w-[320px] shrink-0 snap-start flex-col overflow-hidden rounded-2xl p-7 sm:w-[300px] lg:w-[calc((100%-48px)/4)] lg:max-w-none ${popular ? "dark bg-[#06150b] text-foreground ring-1 ring-white/10" : "border border-border bg-surface"}`}
            >
              {popular ? <div aria-hidden="true" className="absolute -top-24 left-1/2 h-48 w-64 -translate-x-1/2 rounded-full bg-primary/35 blur-3xl" /> : null}
              <div className="relative flex items-center justify-between gap-2">
                <h3 className={`text-[18px] font-medium ${popular ? "text-white" : ""}`}>{planName(plan)}</h3>
                {popular ? <span className="rounded-md bg-secondary px-2 py-0.5 text-[10.5px] font-semibold tracking-[0.06em] text-white">POPULAR</span> : null}
              </div>
              <p className={`relative mt-5 flex items-baseline gap-1 ${popular ? "text-white" : ""}`}>
                <span className="text-[44px] leading-none font-medium tracking-[-0.04em] tabular-nums">{formatPrice(plan.price_minor, plan.currency)}</span>
                {!free ? <span className={`text-[13px] ${popular ? "text-white/60" : "text-muted"}`}>/{interval === "yearly" ? "year" : "month"}</span> : null}
              </p>
              <p className={`relative mt-1 min-h-[18px] text-[12.5px] ${popular ? "text-white/55" : "text-muted"}`}>
                {free ? "Free forever" : interval === "yearly" ? `${formatPrice(monthlyEquivalentMinor(plan), plan.currency)}/month, billed yearly` : "Billed monthly"}
              </p>
              {plan.description ? <p className={`relative mt-4 text-[14px] leading-relaxed ${popular ? "text-white/70" : "text-muted"}`}>{plan.description}</p> : null}
              <ul className="relative mt-5 space-y-2.5">
                {points(plan).map((point) => (
                  <li key={point} className={`flex items-start gap-2.5 text-[13.5px] ${popular ? "text-white/85" : ""}`}>
                    <Check size={15} className="mt-0.5 shrink-0 text-primary" weight="bold" />
                    {point}
                  </li>
                ))}
              </ul>
              <div className="relative mt-auto pt-7">
                <Link
                  href="/login"
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-[10px] text-[14px] font-medium transition-colors ${popular ? "bg-primary text-white hover:bg-primary-hover" : "bg-foreground text-background hover:opacity-90"}`}
                >
                  {free ? "Start free" : "Get started"} <ArrowUpRight size={15} weight="bold" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
      {scrollable ? (
        <div className="mt-6 flex gap-2">
          <button type="button" aria-label="Previous plans" disabled={edges.start} onClick={() => scrollBy(-1)} className={arrow}><CaretLeft size={16} /></button>
          <button type="button" aria-label="More plans" disabled={edges.end} onClick={() => scrollBy(1)} className={arrow}><CaretRight size={16} /></button>
        </div>
      ) : null}
    </>
  );
}
