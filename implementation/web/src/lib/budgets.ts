"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient, workspaceHeaders } from "@/lib/api";
import { moneyKeys } from "@/lib/money";

export type BudgetPeriod = "weekly" | "monthly" | "quarterly" | "annual" | "custom";
export type BudgetRepeat = "none" | "weekly" | "monthly" | "quarterly" | "yearly";

export interface BudgetLine {
  id: number;
  category_id: number | null;
  category_group: string | null;
  is_everything_else: boolean;
  name: string;
  limit_minor: string;
  spent_minor: string;
  left_minor: string;
  usage_basis_points: number;
}

export interface BudgetPlan {
  id: number;
  name: string;
  period: BudgetPeriod;
  start_date: string;
  end_date: string;
  currency: string;
  currency_exponent: number;
  status: "draft" | "active" | "completed" | "archived";
  repeat: BudgetRepeat;
  carry_over: boolean;
  outlet_id: number | null;
  notes: string | null;
  version: number;
  limit_minor: string;
  spent_minor: string;
  left_minor: string;
  lines: BudgetLine[];
}

export interface BudgetPlanValues {
  name: string;
  period: BudgetPeriod;
  start_date: string;
  end_date: string;
  status: "draft" | "active";
  repeat: BudgetRepeat;
  carry_over: boolean;
  outlet_id?: number;
  notes?: string;
  lines: { id?: number; category_id?: number; category_group?: string; is_everything_else?: boolean; limit: string }[];
}

export interface BudgetHint {
  line_name: string;
  limit_minor: string;
  spent_minor: string;
  left_minor: string;
  after_minor: string;
  over: boolean;
}

export interface DashboardBudgetLine {
  budget_id: number;
  line_id: number;
  line_name: string;
  currency: string;
  currency_exponent: number;
  limit_minor: string;
  spent_minor: string;
  usage_basis_points: number;
}

export const budgetKeys = {
  all: (workspaceId: number) => [...moneyKeys.workspace(workspaceId), "budget-plans"] as const,
  list: (workspaceId: number, before = 0) => [...budgetKeys.all(workspaceId), "plans", before] as const,
  dashboard: (workspaceId: number) => [...budgetKeys.all(workspaceId), "dashboard"] as const,
  detail: (workspaceId: number, planId: number) => [...budgetKeys.all(workspaceId), "plan", planId] as const,
  hint: (workspaceId: number, category: number, date: string, amount: string) =>
    [...budgetKeys.all(workspaceId), "hint", category, date, amount] as const,
};

const PATH = "/api/v1/budgets";
const requestOptions = (workspaceId: number, key?: string) => ({
  headers: { ...workspaceHeaders(workspaceId), ...(key ? { "Idempotency-Key": key } : {}) },
});

export const budgetPlansApi = {
  dashboard: (workspaceId: number) =>
    apiClient.get<DashboardBudgetLine[]>(`${PATH}/dashboard`, requestOptions(workspaceId)),
  list: (workspaceId: number, before = 0) =>
    apiClient.get<{ plans: BudgetPlan[]; next_before_id: number | null }>(`${PATH}/plans?before_id=${before}`, requestOptions(workspaceId)),
  detail: (workspaceId: number, id: number) =>
    apiClient.get<BudgetPlan>(`${PATH}/plans/${id}`, requestOptions(workspaceId)),
  create: (workspaceId: number, values: BudgetPlanValues, key: string) =>
    apiClient.post<BudgetPlanValues, BudgetPlan>(`${PATH}/plans`, values, requestOptions(workspaceId, key)),
  update(workspaceId: number, id: number, values: BudgetPlanValues & { expected_version: number }, key: string) {
    return apiClient.patch<typeof values, BudgetPlan>(`${PATH}/plans/${id}`, values, requestOptions(workspaceId, key));
  },
  fromLastPeriod(workspaceId: number, period: Exclude<BudgetPeriod, "custom">, key: string) {
    return apiClient.post<{ period: typeof period }, BudgetPlan>(`${PATH}/from-last-period`, { period }, requestOptions(workspaceId, key));
  },
};

export function useBudgetHint(workspaceId: number, input: {
  categoryId: number | null;
  date: string;
  amountMinor: string | bigint;
  enabled?: boolean;
}) {
  const amount = String(input.amountMinor);
  const category = input.categoryId ?? 0;
  const params = new URLSearchParams({ category_id: String(category), date: input.date, amount_minor: amount });
  return useQuery({
    queryKey: budgetKeys.hint(workspaceId, category, input.date, amount),
    queryFn: () => apiClient.get<BudgetHint | null>(`${PATH}/hint?${params}`, requestOptions(workspaceId)),
    enabled: workspaceId > 0 && input.enabled !== false && /^\d{4}-\d{2}-\d{2}$/.test(input.date) && /^\d+$/.test(amount),
    staleTime: 30_000,
  });
}

export const repeatOptions = [
  { key: "none", label: "Does not repeat" },
  { key: "weekly", label: "Every week" },
  { key: "monthly", label: "Every month" },
  { key: "quarterly", label: "Every quarter" },
  { key: "yearly", label: "Every year" },
];

export function minorForInput(minor: string, exponent: number) {
  if (exponent === 0) return minor;
  const padded = minor.padStart(exponent + 1, "0");
  return `${padded.slice(0, -exponent)}.${padded.slice(-exponent)}`;
}
