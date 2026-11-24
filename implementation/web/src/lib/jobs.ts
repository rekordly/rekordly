import { apiClient, workspaceHeaders } from "./api";
import { buildQueryString } from "./utils";
import type { Invoice, InvoiceDetail, MinorAmount } from "@/types/finance";

export type JobStatus = "open" | "in_progress" | "on_hold" | "completed" | "cancelled";

export interface ServiceJob {
  id: number;
  workspace_id: number;
  job_number: string;
  title: string;
  customer_id?: number | null;
  customer_name: string;
  status: JobStatus;
  start_date?: string | null;
  due_date?: string | null;
  notes?: string | null;
  estimate_id?: number | null;
  created_at: string;
  updated_at: string;
}

export interface JobDeposit {
  id: number;
  workspace_id: number;
  job_id: number;
  amount_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  deposit_date: string;
  money_account_id: number;
  applied_minor: MinorAmount;
  notes?: string | null;
  created_at: string;
}

export interface JobCostLink {
  id: number;
  workspace_id: number;
  job_id: number;
  source_type: "purchase" | "money_transaction" | "contractor_payout" | "supplier_bill";
  source_id: number;
  amount_minor: MinorAmount;
  linked_at: string;
}

export interface JobQuoteSummary {
  id: number;
  estimate_number: string;
  status: string;
  total_amount_minor: string;
  estimated_cost_minor: string;
  estimated_profit_minor: string;
  has_cost: boolean;
  customer_funded_minor: string;
  cost_lines: { section: string; label: string; cost_minor: string | null }[];
}

export interface JobCostBreakdown {
  source_type: string;
  total_minor: string;
  count: number;
}

export interface JobEstimateVsActual {
  estimated_income_minor: string;
  actual_income_minor: string;
  estimated_cost_minor: string;
  actual_cost_minor: string;
  estimated_profit_minor: string;
  actual_profit_minor: string;
}

export interface JobDetail {
  job: ServiceJob;
  quote?: JobQuoteSummary | null;
  deposits: JobDeposit[];
  deposits_received_minor: string;
  deposits_applied_minor: string;
  deposits_left_minor: string;
  invoices: Invoice[];
  invoiced_total_minor: string;
  invoiced_income_minor: string;
  invoiced_paid_minor: string;
  costs: JobCostLink[];
  costs_total_minor: string;
  costs_by_source: JobCostBreakdown[];
  profit_minor: string;
  estimate_vs_actual?: JobEstimateVsActual | null;
}

export interface JobsSummary {
  open_jobs: number;
  past_due: number;
  profit_minor: string;
  deposits_minor: string;
}

export interface JobCostCandidate {
  source_id: number;
  source_type: JobCostLink["source_type"];
  label: string;
  date: string;
  amount_minor: string;
  currency: string;
  exponent: number;
}

export const jobsKeys = {
  all: (workspaceId: number) => ["jobs", workspaceId] as const,
  list: (workspaceId: number, status?: string, search?: string) => ["jobs", workspaceId, "list", status ?? "all", search ?? ""] as const,
  detail: (workspaceId: number, id: number) => ["jobs", workspaceId, "detail", id] as const,
};

export const jobsApi = {
  async summary(workspaceId: number) {
    const res = await apiClient.get<{ summary: JobsSummary }>("/api/v1/jobs?summary=true&limit=1", { headers: workspaceHeaders(workspaceId) });
    return res.summary;
  },
  async costCandidates(workspaceId: number, jobId: number, kind: JobCostLink["source_type"], search: string) {
    const res = await apiClient.get<{ costs: JobCostCandidate[] }>(
      `/api/v1/jobs/${jobId}/cost-candidates${buildQueryString({ kind, search })}`, { headers: workspaceHeaders(workspaceId) },
    );
    return res.costs;
  },
  async list(workspaceId: number, params: { status?: string; search?: string; limit?: number } = {}): Promise<ServiceJob[]> {
    const res = await apiClient.get<{ jobs: ServiceJob[] }>(
      `/api/v1/jobs${buildQueryString({ status: params.status, search: params.search, limit: params.limit ?? 50 })}`,
      { headers: workspaceHeaders(workspaceId) },
    );
    return res.jobs ?? [];
  },
  async get(workspaceId: number, id: number): Promise<JobDetail> {
    const res = await apiClient.get<{ job: JobDetail }>(`/api/v1/jobs/${id}`, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.job;
  },
  async create(workspaceId: number, body: Record<string, unknown>, idempotencyKey: string): Promise<JobDetail> {
    const res = await apiClient.post<unknown, { job: JobDetail }>("/api/v1/jobs", body, {
      headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey },
    });
    return res.job;
  },
  async update(workspaceId: number, id: number, body: Record<string, unknown>): Promise<JobDetail> {
    const res = await apiClient.patch<unknown, { job: JobDetail }>(`/api/v1/jobs/${id}`, body, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.job;
  },
  async startFromEstimate(workspaceId: number, estimateId: number, idempotencyKey: string): Promise<JobDetail> {
    const res = await apiClient.post<unknown, { job: JobDetail }>(
      `/api/v1/estimates/${estimateId}/start-job`,
      {},
      { headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey } },
    );
    return res.job;
  },
  async recordDeposit(workspaceId: number, jobId: number, body: Record<string, unknown>, idempotencyKey: string): Promise<JobDeposit> {
    const res = await apiClient.post<unknown, { deposit: JobDeposit }>(
      `/api/v1/jobs/${jobId}/deposits`,
      body,
      { headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey } },
    );
    return res.deposit;
  },
  async applyDepositToInvoice(workspaceId: number, invoiceId: number, body: Record<string, unknown>): Promise<InvoiceDetail> {
    const res = await apiClient.post<unknown, { invoice: InvoiceDetail }>(
      `/api/v1/invoices/${invoiceId}/apply-job-deposit`,
      body,
      { headers: workspaceHeaders(workspaceId) },
    );
    return res.invoice;
  },
  async linkCost(workspaceId: number, jobId: number, body: { source_type: string; source_id: number }): Promise<JobCostLink> {
    const res = await apiClient.post<unknown, { cost_link: JobCostLink }>(
      `/api/v1/jobs/${jobId}/costs`,
      body,
      { headers: workspaceHeaders(workspaceId) },
    );
    return res.cost_link;
  },
  async unlinkCost(workspaceId: number, jobId: number, linkId: number): Promise<void> {
    await apiClient.delete(`/api/v1/jobs/${jobId}/costs/${linkId}`, {
      headers: workspaceHeaders(workspaceId),
    });
  },
};
