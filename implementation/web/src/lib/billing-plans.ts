// Plan helpers shared by Pricing and Plan & billing.

import type { BillingInterval, PlanVersion } from "@/types/billing";

export type RecurringInterval = Exclude<BillingInterval, "once">;

export const INTERVALS: { key: RecurringInterval; label: string; short: string; months: number }[] = [
  { key: "monthly", label: "Monthly", short: "month", months: 1 },
  { key: "quarterly", label: "Quarterly", short: "quarter", months: 3 },
  { key: "half_yearly", label: "6 months", short: "6 months", months: 6 },
  { key: "yearly", label: "Yearly", short: "year", months: 12 },
];

export function intervalInfo(interval: string | undefined) {
  return INTERVALS.find((item) => item.key === interval);
}

/** "Business Growth (Monthly)" → "Business Growth". */
export function planName(plan: Pick<PlanVersion, "display_name">) {
  return plan.display_name.replace(/\s*\((monthly|quarterly|half[- ]?yearly|6 months|yearly|annual)\)$/i, "");
}

/** The same plan across periods shares a tier: "business_growth_yearly" → "business_growth". */
export function tierOf(plan: Pick<PlanVersion, "plan_code" | "tier_code">) {
  return plan.tier_code || plan.plan_code.replace(/_(monthly|quarterly|half_yearly|yearly)$/, "");
}

export function isFree(plan: Pick<PlanVersion, "price_minor">) {
  return BigInt(plan.price_minor) === BigInt(0);
}

/** Price per month in minor units, for "₦4,000 / month" under longer periods. */
export function monthlyEquivalentMinor(plan: Pick<PlanVersion, "price_minor" | "billing_interval">) {
  const months = intervalInfo(plan.billing_interval)?.months ?? 1;
  return (BigInt(plan.price_minor) / BigInt(months)).toString();
}

/** Percent saved against paying monthly for the same tier, rounded. */
export function savingPercent(plan: PlanVersion, monthly: PlanVersion | undefined) {
  if (!monthly || plan.billing_interval === "monthly") return 0;
  const months = intervalInfo(plan.billing_interval)?.months ?? 1;
  const full = Number(monthly.price_minor) * months;
  if (full <= 0) return 0;
  return Math.max(0, Math.round((1 - Number(plan.price_minor) / full) * 100));
}
