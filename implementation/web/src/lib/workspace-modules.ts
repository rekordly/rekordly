// Features (modules) a workspace switches on or off. The API decides which are
// on (business type defaults plus the owner's choices); this file only holds
// the words shown for them and the business types offered.

"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient, workspaceHeaders } from "./api";
import { ApiClientError } from "./errors";
import type { WorkspaceProfileSettings } from "@/types/finance";

export type ModuleKey =
  | "pos"
  | "store"
  | "stock"
  | "purchases"
  | "procurement"
  | "budgets"
  | "wallets"
  | "accounting"
  | "ai_capture"
  | "automation"
  | "quotations"
  | "jobs"
  | "payroll"
  | "contractors"
  | "loans"
  | "investments"
  | "assets"
  | "salary"
  | "gigs"
  | "subscriptions";

export interface WorkspaceModule {
  key: ModuleKey;
  enabled: boolean;
  default: boolean;
  custom: boolean;
  /** Whether the owner's plan includes it (server decides; locked modules are never enabled). */
  allowed?: boolean;
}

export interface WorkspaceModules {
  kind: "business" | "personal";
  business_type: string;
  modules: WorkspaceModule[];
}

export const MODULE_TEXT: Record<ModuleKey, { label: string; description: string }> = {
  pos: { label: "Point of sale", description: "Sell at the counter with a till, cash count and receipts." },
  store: { label: "Online store", description: "Your store website, online orders, delivery and pickup." },
  stock: { label: "Products & stock", description: "Track stock per outlet, variants, counts and moves." },
  purchases: { label: "Purchases & bills", description: "Record what you buy from suppliers and what you owe them." },
  procurement: { label: "Procurement", description: "Purchase requests, approvals and purchase orders for a team." },
  budgets: { label: "Budgets", description: "Plan spending and see what is left." },
  wallets: { label: "Wallets", description: "Customer and staff wallets." },
  accounting: { label: "Accounting", description: "Ledger, chart of accounts, accounting reports and period close." },
  ai_capture: { label: "Rekordly AI", description: "Tell Rekordly what happened and it fills in the record." },
  automation: { label: "Automation", description: "Scheduled jobs and automatic rules." },
  quotations: { label: "Quotations", description: "Send prices for customer approval before work starts." },
  jobs: { label: "Jobs", description: "Track client jobs from quote and deposit through costs, invoices and profit." },
  payroll: { label: "Payroll & staff", description: "Pay staff salaries, bonuses and deductions like PAYE, pension and NHF." },
  contractors: { label: "Contractors & helpers", description: "Pay casual helpers or contractors with optional WHT and job linking." },
  loans: { label: "Loans", description: "Money you borrowed or lent, with repayments." },
  investments: { label: "Investments", description: "Savings and investments, and what they earn." },
  assets: { label: "Assets", description: "Equipment, vehicles and other things you own, with their value and rent earned." },
  subscriptions: { label: "Bills & subscriptions", description: "Rent, internet, power and other costs that repeat, with due dates." },
  salary: { label: "Salary", description: "Record your monthly salary slips and see tax and deductions." },
  gigs: { label: "Gigs", description: "Track freelance jobs from promised and invoiced to paid." },
};

/** Business types offered at onboarding and in Settings. Each starts a different set of features. */
export const BUSINESS_TYPES = [
  { key: "retail", label: "Shop or retail", description: "You sell from a shop, stall or kiosk." },
  { key: "online_seller", label: "Online seller", description: "You sell online, on social media or with delivery." },
  { key: "service", label: "Service or artisan", description: "Tailor, electrician, mechanic, designer, consultant." },
  { key: "maker", label: "Maker", description: "You make what you sell: food, soap, shoes, clothing." },
  { key: "rental", label: "Rental or hire", description: "You rent out equipment, cars, halls or space." },
  { key: "wholesale", label: "Wholesale or distribution", description: "You buy in bulk and supply other businesses." },
  { key: "general_business", label: "Something else", description: "Start with everyday business bookkeeping." },
] as const;

export function businessTypeLabel(key: string | null | undefined): string {
  const match = BUSINESS_TYPES.find((type) => type.key === key);
  if (match) return match.label;
  return key?.trim() ? key : "Not set";
}

export const workspaceModulesKey = (workspaceId: number) => ["workspace-modules", workspaceId] as const;

type WorkspaceBootstrap = {
  workspace: WorkspaceProfileSettings;
  modules: WorkspaceModules;
};

export const workspaceModulesApi = {
  bootstrap: (workspaceId: number, signal: AbortSignal) =>
    apiClient.get<WorkspaceBootstrap>("/api/v1/workspace/bootstrap", {
      headers: workspaceHeaders(workspaceId),
      signal,
    }),
  get: (workspaceId: number) =>
    apiClient.get<WorkspaceModules>("/api/v1/settings/modules", { headers: workspaceHeaders(workspaceId) }),
  set: (workspaceId: number, key: ModuleKey, enabled: boolean) =>
    apiClient.put<unknown, WorkspaceModules>(`/api/v1/settings/modules/${key}`, { enabled }, { headers: workspaceHeaders(workspaceId) }),
};

/**
 * Which features are on for a workspace. While loading, or if the request
 * fails, every feature counts as on, so nobody loses a page they can open.
 */
export function useWorkspaceModules(workspaceId: number | null) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: workspaceModulesKey(workspaceId ?? 0),
    queryFn: async ({ signal }) => {
      if (workspaceId === null) throw new Error("Choose a workspace first.");
      try {
        const bootstrap = await workspaceModulesApi.bootstrap(workspaceId, signal);
        const profileKey = ["settings-profile", workspaceId];
        // The profile has the same shape as the settings endpoint. Existing
        // reads and writes keep ownership of their cache once it exists.
        if (!signal.aborted && !queryClient.getQueryState(profileKey)) {
          queryClient.setQueryData(profileKey, bootstrap.workspace);
        }
        return bootstrap.modules;
      } catch (error) {
        // Older API deployments do not have bootstrap yet.
        if (error instanceof ApiClientError && error.status === 404) return workspaceModulesApi.get(workspaceId);
        throw error;
      }
    },
    enabled: workspaceId !== null,
    staleTime: 5 * 60_000,
  });
  const enabled = new Set<ModuleKey>();
  for (const feature of query.data?.modules ?? []) if (feature.enabled) enabled.add(feature.key);
  const ready = Boolean(query.data);
  const hasQuotationsSetting = query.data?.modules.some(({ key }) => key === "quotations");
  return {
    query,
    isOn: (key: ModuleKey) => !ready || enabled.has(key) || (key === "quotations" && !hasQuotationsSetting),
  };
}
