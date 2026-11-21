import { apiClient, workspaceHeaders } from "@/lib/api";

export const billFrequencies = [
  { key: "weekly", label: "Every week" },
  { key: "monthly", label: "Every month" },
  { key: "quarterly", label: "Every three months" },
  { key: "yearly", label: "Every year" },
  { key: "custom_days", label: "Custom interval" },
] as const;

export type BillFrequency = (typeof billFrequencies)[number]["key"];
export type BillStatus = "active" | "paused" | "ended";

export interface BillPayment {
  id: number;
  recurring_bill_id: number;
  due_date: string;
  paid_date: string | null;
  amount_minor: string;
  money_transaction_id: number | null;
  money_account_id: number | null;
  status: "paid" | "skipped";
}

export interface RecurringBill {
  id: number;
  name: string;
  payee_name: string | null;
  party_id: number | null;
  category_id: number;
  amount_minor: string;
  currency: string;
  currency_exponent: number;
  amount_varies: boolean;
  frequency: BillFrequency;
  interval_days: number | null;
  next_due_date: string;
  remind_days_before: number;
  default_money_account_id: number | null;
  status: BillStatus;
  end_date: string | null;
  notes: string | null;
  version: number;
  last_payment: BillPayment | null;
}

export interface RecurringBillList {
  overdue: RecurringBill[];
  due_soon: RecurringBill[];
  upcoming: RecurringBill[];
  inactive: RecurringBill[];
  months: { month: string; amount_minor: string }[];
  due_this_month_minor: string;
  paid_this_month_minor: string;
  next_before_id: number | null;
  currency: string;
  currency_exponent: number;
}

export interface RecurringBillDetail {
  bill: RecurringBill;
  payments: BillPayment[];
  next_before_id: number | null;
}

export interface BillFields {
  name: string;
  payee_name?: string;
  party_id?: number;
  category_id: number;
  amount?: string;
  amount_varies: boolean;
  frequency: BillFrequency;
  interval_days?: number;
  next_due_date: string;
  remind_days_before: number;
  default_money_account_id?: number;
  end_date?: string;
  notes?: string;
}

export const subscriptionsKeys = {
  all: (workspaceId: number) => ["subscriptions", workspaceId] as const,
  list: (workspaceId: number, before: number) => [...subscriptionsKeys.all(workspaceId), "list", before] as const,
  detail: (workspaceId: number, id: number, before: number) => [...subscriptionsKeys.all(workspaceId), "detail", id, before] as const,
};

const PATH = "/api/v1/subscriptions";
const headers = (workspaceId: number, key?: string) => ({
  ...workspaceHeaders(workspaceId),
  ...(key ? { "Idempotency-Key": key } : {}),
});

export const subscriptionsApi = {
  list: (workspaceId: number, before: number) =>
    apiClient.get<RecurringBillList>(`${PATH}?before_id=${before}`, { headers: headers(workspaceId) }),
  detail: (workspaceId: number, id: number, before: number) =>
    apiClient.get<RecurringBillDetail>(`${PATH}/${id}?before_id=${before}`, { headers: headers(workspaceId) }),
  create: (workspaceId: number, body: BillFields, key: string) =>
    apiClient.post<BillFields, RecurringBill>(PATH, body, { headers: headers(workspaceId, key) }),
  update(workspaceId: number, id: number, body: (BillFields | { status: BillStatus }) & { expected_version: number }, key: string) {
    return apiClient.patch<typeof body, RecurringBill>(`${PATH}/${id}`, body, { headers: headers(workspaceId, key) });
  },
  pay(workspaceId: number, id: number, body: { due_date: string; paid_date: string; amount: string; money_account_id: number; note: string }, key: string) {
    return apiClient.post<typeof body, BillPayment>(`${PATH}/${id}/pay`, body, { headers: headers(workspaceId, key) });
  },
  skip(workspaceId: number, id: number, dueDate: string, key: string) {
    return apiClient.post<{ due_date: string }, BillPayment>(`${PATH}/${id}/skip`, { due_date: dueDate }, { headers: headers(workspaceId, key) });
  },
};
