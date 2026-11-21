import type { BudgetRepeat } from "@/lib/budgets";
import { apiClient, workspaceHeaders } from "@/lib/api";
import { formatMinorAmount, moneyKeys } from "@/lib/money";

export const targetMetrics = [
  { key: "sales", label: "Sales" },
  { key: "gross_profit", label: "Gross profit" },
  { key: "net_profit", label: "Net profit" },
  { key: "new_customers", label: "New customers" },
  { key: "collections", label: "Collections" },
] as const;

export type TargetMetric = (typeof targetMetrics)[number]["key"];

export interface BusinessTarget {
  id: number;
  name: string;
  metric: TargetMetric;
  start_date: string;
  end_date: string;
  repeat: BudgetRepeat;
  amount_minor: string;
  currency: string;
  currency_exponent: number;
  outlet_id: number | null;
  staff_user_id: number | null;
  status: "active" | "completed" | "archived";
  version: number;
  achieved: string;
  percent: number;
  days_left: number;
  needed_per_day: string;
}

export interface TargetInput {
  name: string;
  metric: TargetMetric;
  start_date: string;
  end_date: string;
  repeat: BudgetRepeat;
  amount: string;
  outlet_id: number;
  staff_user_id: number;
}

export interface TargetStaff {
  user_id: number;
  display_name: string;
}

interface TargetList {
  targets: BusinessTarget[];
  staff: TargetStaff[];
  next_before_id: number | null;
}

export const targetKeys = {
  all: (workspaceId: number) => [...moneyKeys.workspace(workspaceId), "targets"] as const,
  list: (workspaceId: number, before = 0) => [...targetKeys.all(workspaceId), before] as const,
};

const PATH = "/api/v1/targets";
const requestOptions = (workspaceId: number, key?: string) => ({
  headers: { ...workspaceHeaders(workspaceId), ...(key ? { "Idempotency-Key": key } : {}) },
});

export const targetsApi = {
  list: (workspaceId: number, before = 0) =>
    apiClient.get<TargetList>(`${PATH}?before_id=${before}`, requestOptions(workspaceId)),
  create: (workspaceId: number, body: TargetInput, key: string) =>
    apiClient.post<TargetInput, BusinessTarget>(PATH, body, requestOptions(workspaceId, key)),
  update(workspaceId: number, id: number, body: TargetInput & { expected_version: number }, key: string) {
    return apiClient.patch<typeof body, BusinessTarget>(`${PATH}/${id}`, body, requestOptions(workspaceId, key));
  },
  archive(workspaceId: number, id: number, expectedVersion: number, key: string) {
    return apiClient.post<{ expected_version: number }, BusinessTarget>(
      `${PATH}/${id}/archive`, { expected_version: expectedVersion }, requestOptions(workspaceId, key),
    );
  },
};

export function formatTargetValue(target: BusinessTarget, amount: string): string {
  return target.metric === "new_customers" ? new Intl.NumberFormat("en-NG").format(BigInt(amount))
    : formatMinorAmount(amount, target.currency, target.currency_exponent);
}
