import type { Metadata } from "next";
import { CaretRight, Check, Minus } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { Fragment } from "react";

import { Highlight } from "@/components/features/landing/decor";
import { LandingFaq } from "@/components/features/landing/landing-faq";
import { LandingFooter } from "@/components/features/landing/landing-footer";
import { LandingNav } from "@/components/features/landing/landing-nav";
import { LandingPricing } from "@/components/features/landing/landing-pricing";
import { fade, fadeWhite, h40, h60, pillDark, wrap } from "@/components/features/landing/landing-styles";
import { Reveal } from "@/components/features/landing/motion";
import { isFree, planName, tierOf } from "@/lib/billing-plans";
import { loadPlans } from "@/lib/landing-plans";
import { formatPrice } from "@/lib/money";
import { PLAN_FEATURE_GROUPS, planRowValue, type PlanValue } from "@/lib/plan-features";
import type { PlanVersion } from "@/types/billing";

export const metadata: Metadata = {
  title: "Pricing | Rekordly",
  description: "Start free and upgrade when you grow. One plan covers your personal money and your businesses.",
};

// Public pricing page, after the reference's pricing page: a centred title,
// the plan cards in a dark band, a full feature comparison, FAQ and footer.

const PRICING_FAQS = [
  { q: "Can I start for free?", a: "Yes. The Free plan has no time limit and needs no card. Upgrade only when you need more records, staff logins or features like point of sale and stock." },
  { q: "Does one plan cover all my businesses?", a: "Yes. A plan belongs to your account, so your personal space and every business you own share it." },
  { q: "Can I change or cancel my plan later?", a: "Yes. Upgrade any time from Settings → Plan & billing. If you downgrade or cancel, your records stay safe and readable." },
  { q: "How do I pay?", a: "Pay by card, bank transfer or USSD through Paystack, monthly or yearly. Yearly plans cost less per month." },
  { q: "What happens if I reach my monthly limit?", a: "Nothing is lost. Rekordly tells you when you're close, and you can upgrade or wait for the next month to keep adding records." },
];

/** One plan per tier (the monthly price), cheapest first, for the comparison table. */
function comparisonPlans(plans: PlanVersion[]) {
  const byTier = new Map<string, PlanVersion>();
  for (const plan of plans) {
    if (plan.is_available === false) continue;
    if (!isFree(plan) && plan.billing_interval !== "monthly") continue;
    const tier = tierOf(plan);
    if (!byTier.has(tier)) byTier.set(tier, plan);
  }
  return [...byTier.values()].sort((left, right) => (left.tier_rank ?? 0) - (right.tier_rank ?? 0) || left.id - right.id);
}

function Mark({ value, format }: { value: PlanValue; format?: (value: number) => string }) {
  if (value === undefined || value === false || value === 0) return <Minus size={16} className="mx-auto text-muted/60" aria-label="Not included" />;
  if (value === true) return <span className="mx-auto grid size-5 place-items-center rounded-full bg-primary/15 text-primary" aria-label="Included"><Check size={11} weight="bold" /></span>;
  if (value < 0) return <span className="font-medium">Unlimited</span>;
  return <span className="tabular-nums">{format ? format(value) : value.toLocaleString()}</span>;
}

export default async function PricingPage() {
  const plans = await loadPlans();
  const columns = comparisonPlans(plans);

  return (
    <div className="bg-surface text-foreground antialiased">
      <LandingNav />
      <main id="main-content" tabIndex={-1}>
        {/* Hero + plan cards, on the deep green band. */}
        <section data-nav="dark" aria-labelledby="pricing-heading" className="dark bg-[#063d18] pt-36 pb-24 text-foreground sm:pt-44">
          <div className={wrap}>
            <Reveal className="text-center">
              <span className="inline-flex rounded-full border border-white/15 px-3 py-1 text-[12.5px] text-white/75">Pricing</span>
              <h1 id="pricing-heading" className={`mx-auto mt-4 max-w-2xl ${h60} ${fadeWhite}`}>Choose the plan that&apos;s <Highlight dark>right for you</Highlight></h1>
              <p className="mx-auto mt-4 max-w-md text-[18px] leading-[1.5] text-white/65">Start free. One plan covers your personal money and every business you run.</p>
            </Reveal>
            <Reveal delay={120}><LandingPricing initialPlans={plans} /></Reveal>
          </div>
        </section>

        {/* Full comparison. */}
        {columns.length > 0 ? (
          <section aria-labelledby="compare-heading" className={`${wrap} py-28`}>
            <Reveal className="text-center">
              <h2 id="compare-heading" className={`mx-auto max-w-md ${h40} ${fade}`}>Compare <Highlight>every feature</Highlight></h2>
              <p className="mx-auto mt-4 max-w-md text-[18px] leading-[1.55] text-muted">Monthly prices shown. Every plan includes sales, invoices, receipts, customers and expenses.</p>
            </Reveal>
            <Reveal delay={120} className="mt-12">
              <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
                <table className="w-full min-w-[640px] border-separate border-spacing-0 text-[14.5px]">
                  <caption className="sr-only">Features included in each plan</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="sticky left-0 z-10 w-[34%] bg-surface pb-5 text-left align-bottom font-normal text-muted">Plan</th>
                      {columns.map((plan) => (
                        <th key={plan.id} scope="col" className={`pb-5 text-center align-bottom font-normal ${plan.is_popular ? "rounded-t-2xl bg-primary/[0.06] pt-4" : ""}`}>
                          <span className="block text-[16px] font-semibold text-foreground">{planName(plan)}</span>
                          <span className="mt-1 block text-[13px] text-muted">{isFree(plan) ? "Free" : `${formatPrice(plan.price_minor, plan.currency)}/month`}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {PLAN_FEATURE_GROUPS.map((group) => (
                      <Fragment key={group.title}>
                        <tr>
                          <th scope="colgroup" colSpan={columns.length + 1} className="sticky left-0 bg-surface pt-8 pb-3 text-left text-[13px] font-semibold tracking-[0.04em] text-primary uppercase">{group.title}</th>
                        </tr>
                        {group.rows.map((row) => (
                          <tr key={row.label}>
                            <th scope="row" className="sticky left-0 z-10 border-t border-border bg-surface py-3.5 pr-4 text-left font-normal">{row.label}</th>
                            {columns.map((plan) => (
                              <td key={plan.id} className={`border-t border-border py-3.5 text-center ${plan.is_popular ? "bg-primary/[0.06]" : ""}`}>
                                <Mark value={planRowValue(plan, row)} format={row.format} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr>
                      <td className="sticky left-0 bg-surface" />
                      {columns.map((plan) => (
                        <td key={plan.id} className={`px-2 pt-6 pb-5 text-center ${plan.is_popular ? "rounded-b-2xl bg-primary/[0.06]" : ""}`}>
                          <Link href="/beta" className={`${pillDark} justify-center`}>Join the beta <CaretRight size={13} weight="bold" /></Link>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </Reveal>
          </section>
        ) : null}

        <LandingFaq items={PRICING_FAQS} />
      </main>
      <LandingFooter current="pricing" />
    </div>
  );
}
