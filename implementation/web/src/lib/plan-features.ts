// What each plan includes, in the order people compare them. Pricing,
// Plan features and Settings → Features all read from this one list.
//
// A plan covers the whole account: your personal space and your businesses.
// Higher plans unlock more modules; the API sends them as `module.<key>.enabled`
// booleans. Older keys (business.inventory.enabled…) are read as fallbacks.

import type { ModuleKey } from "@/lib/workspace-modules";
import type { PlanVersion, ResolvedEntitlement } from "@/types/billing";

export type PlanValue = number | boolean | undefined;

export interface PlanFeatureRow {
  label: string;
  /** Entitlement keys to read, first found wins. */
  keys: string[];
  /** Included on every plan (no key needed). */
  always?: boolean;
  format?: (value: number) => string;
}

export interface PlanFeatureGroup {
  title: string;
  rows: PlanFeatureRow[];
}

const storage = (bytes: number) => (bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
const moduleKey = (key: ModuleKey) => `module.${key}.enabled`;

export const PLAN_FEATURE_GROUPS: PlanFeatureGroup[] = [
  {
    title: "Overview",
    rows: [
      { label: "Records a month", keys: ["records.confirmed.monthly"] },
      { label: "AI credits a month", keys: ["ai.draft.monthly"] },
      { label: "Staff logins", keys: ["business.staff.active.max"] },
      { label: "Businesses", keys: ["business.owned.max"] },
      { label: "Outlets", keys: ["business.outlets.active.max"] },
      { label: "Receipt storage", keys: ["attachments.storage.bytes"], format: storage },
    ],
  },
  {
    title: "Sell",
    rows: [
      { label: "Sales, invoices & receipts", keys: [], always: true },
      { label: "Customers", keys: [], always: true },
      { label: "Quotations", keys: [moduleKey("quotations")] },
      { label: "Jobs", keys: [moduleKey("jobs")] },
      { label: "Point of sale", keys: [moduleKey("pos")] },
      { label: "Online store", keys: [moduleKey("store"), "business.storefront.enabled"] },
    ],
  },
  {
    title: "Buy & stock",
    rows: [
      { label: "Expenses", keys: [], always: true },
      { label: "Products & stock", keys: [moduleKey("stock"), "business.inventory.enabled"] },
      { label: "Purchases & bills", keys: [moduleKey("purchases")] },
      { label: "Purchase orders & approvals", keys: [moduleKey("procurement"), "business.procurement.enabled"] },
    ],
  },
  {
    title: "Team & money",
    rows: [
      { label: "Payroll", keys: [moduleKey("payroll")] },
      { label: "Contractors", keys: [moduleKey("contractors")] },
      { label: "Budgets", keys: [moduleKey("budgets")] },
      { label: "Wallets", keys: [moduleKey("wallets")] },
      { label: "Automation", keys: [moduleKey("automation")] },
      { label: "Import from CSV", keys: ["csv.import.enabled"] },
    ],
  },
  {
    title: "Accounting",
    rows: [
      { label: "Ledger & period close", keys: [moduleKey("accounting"), "business.reports.financial"] },
      { label: "Tax & VAT", keys: ["business.tax_readiness.enabled"] },
      { label: "Custom domain", keys: ["business.custom_domain.active.max"] },
    ],
  },
  {
    title: "Personal",
    rows: [
      { label: "Personal money", keys: [], always: true },
      { label: "Loans", keys: [moduleKey("loans"), "personal.loans.enabled"] },
      { label: "Investments", keys: [moduleKey("investments"), "personal.investments.enabled"] },
      { label: "Insights", keys: ["personal.insights.enabled"] },
      { label: "Advanced reports", keys: ["reports.personal.advanced"] },
    ],
  },
];

/** A plan's value for a row. */
export function planRowValue(plan: Pick<PlanVersion, "features" | "limits">, row: PlanFeatureRow): PlanValue {
  if (row.always) return true;
  for (const key of row.keys) {
    const value = plan.features?.[key] ?? plan.limits?.[key];
    if (value !== undefined) return value;
  }
  return undefined;
}

/** The current plan's value for a row, from resolved entitlements. */
export function entitlementRowValue(features: Record<string, ResolvedEntitlement> | undefined, row: PlanFeatureRow): PlanValue {
  if (row.always) return true;
  for (const key of row.keys) {
    const entitlement = features?.[key];
    if (!entitlement) continue;
    return entitlement.grant_type === "boolean" ? entitlement.bool_value : entitlement.int_value;
  }
  return undefined;
}

/** Whether the plan allows a module. Unknown (no key sent) means allowed. */
export function moduleAllowed(features: Record<string, ResolvedEntitlement> | undefined, key: ModuleKey) {
  const entitlement = features?.[moduleKey(key)];
  return entitlement ? entitlement.bool_value : true;
}
