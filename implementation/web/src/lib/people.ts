import { apiClient, workspaceHeaders } from "./api";
import { buildQueryString } from "./utils";
import type { MinorAmount } from "@/types/finance";

export interface PayItem {
  name: string;
  kind: "earning" | "deduction";
  amount: string;
}

export interface PaySetup {
  effective_on?: string;
  base_pay: string;
  withhold_paye: boolean;
  paye: string;
  items: PayItem[] | null;
  employer_name?: string;
  money_account_id?: number;
  pension?: string;
  nhf?: string;
  other_deductions?: string;
}

export interface StaffDetail {
  staff: StaffMember;
  setups: PaySetup[];
  payments: { id: number; date: string; status: string; currency: string; net_minor: string }[];
}

export interface StaffMember {
  pay_setup?: PaySetup;
  id: number;
  workspace_id: number;
  full_name: string;
  role: string;
  phone?: string;
  email?: string;
  pay_type: "monthly" | "weekly" | "daily";
  base_pay_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  bank_name?: string;
  bank_account_number_masked?: string;
  bank_account_name?: string;
  start_date?: string;
  end_date?: string;
  status: "active" | "left";
}

export interface PayRun {
  id: number;
  workspace_id: number;
  period_start: string;
  period_end: string;
  pay_date: string;
  status: "draft" | "paid" | "voided";
  currency: string;
  currency_exponent: number;
  money_account_id?: number | null;
  gross_total_minor: MinorAmount;
  deductions_total_minor: MinorAmount;
  net_total_minor: MinorAmount;
  void_reason?: string | null;
  created_at: string;
}

export interface PayRunLine {
  items?: PayItem[];
  id: number;
  pay_run_id: number;
  staff_member_id: number;
  staff_name: string;
  base_pay_minor: MinorAmount;
  bonus_minor: MinorAmount;
  paye_minor: MinorAmount;
  pension_minor: MinorAmount;
  nhf_minor: MinorAmount;
  other_deductions_minor: MinorAmount;
  net_pay_minor: MinorAmount;
  notes?: string | null;
}

export interface PayRunDetail {
  remaining_run_id?: number;
  pay_run: PayRun;
  lines: PayRunLine[];
}

export interface ContractorPayout {
  id: number;
  workspace_id: number;
  person_name: string;
  work_description: string;
  payout_date: string;
  gross_minor: MinorAmount;
  wht_minor: MinorAmount;
  net_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  money_account_id: number;
  job_id?: number | null;
  status: "paid" | "voided";
  void_reason?: string | null;
  created_at: string;
}

export interface Employer {
  id: number;
  name: string;
  role: string;
  base_salary_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  pay_day?: number | null;
  notes?: string | null;
}

export interface SalarySlip {
  items?: PayItem[];
  difference_reason?: string;
  id: number;
  employer_id?: number | null;
  employer_name: string;
  period_start?: string | null;
  period_end?: string | null;
  pay_date: string;
  gross_minor: MinorAmount;
  tax_minor: MinorAmount;
  pension_minor: MinorAmount;
  nhf_minor: MinorAmount;
  other_deductions_minor: MinorAmount;
  net_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  money_account_id: number;
  notes?: string | null;
}

export interface GigClient {
  id: number;
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
}

export interface Gig {
  id: number;
  gig_client_id?: number | null;
  client_name: string;
  title: string;
  amount_minor: MinorAmount;
  platform_fee_minor: MinorAmount;
  currency: string;
  currency_exponent: number;
  status: "promised" | "invoiced" | "paid" | "cancelled";
  due_date?: string | null;
  paid_date?: string | null;
  money_account_id?: number | null;
  notes?: string | null;
}

export const peopleKeys = {
  staff: (ws: number) => ["people", ws, "staff"] as const,
  staffDetail: (ws: number, id: number) => ["people", ws, "staff-detail", id] as const,
  salarySetup: (ws: number) => ["people", ws, "salary-setup"] as const,
  payRuns: (ws: number) => ["people", ws, "pay-runs"] as const,
  payRun: (ws: number, id: number) => ["people", ws, "pay-run", id] as const,
  contractors: (ws: number) => ["people", ws, "contractors"] as const,
  employers: (ws: number) => ["people", ws, "employers"] as const,
  salarySlips: (ws: number) => ["people", ws, "salary-slips"] as const,
  gigClients: (ws: number) => ["people", ws, "gig-clients"] as const,
  gigs: (ws: number, status?: string) => ["people", ws, "gigs", status ?? "all"] as const,
};

export const peopleApi = {
  async listStaff(ws: number, status?: string, effective_on?: string): Promise<StaffMember[]> {
    const res = await apiClient.get<{ staff: StaffMember[] }>(`/api/v1/staff${buildQueryString({ status, effective_on })}`, { headers: workspaceHeaders(ws) });
    return res.staff ?? [];
  },
  async staffDetail(ws: number, id: number) {
    const res = await apiClient.get<{ detail: StaffDetail }>(`/api/v1/staff/${id}`, { headers: workspaceHeaders(ws) });
    return res.detail;
  },
  async saveStaffSetup(ws: number, id: number, setup: PaySetup) {
    return apiClient.put<PaySetup, { setup: PaySetup }>(`/api/v1/staff/${id}/pay-setup`, setup, { headers: workspaceHeaders(ws) });
  },
  async listSalarySetups(ws: number, signal?: AbortSignal) {
    const setups: { key: string; setup: PaySetup }[] = [];
    let afterKey: string | undefined;
    do {
      const page = await apiClient.get<{ setups: typeof setups; next_key: string }>(
        `/api/v1/salary-setups${buildQueryString({ after_key: afterKey })}`, { headers: workspaceHeaders(ws), signal },
      );
      setups.push(...page.setups);
      afterKey = page.next_key;
    } while (afterKey);
    return setups;
  },
  async salaryDeposits(ws: number, account_id: number, amount_minor: string, date: string) {
    const res = await apiClient.get<{ deposits: { id: number; purpose: string; reference: string }[] }>(
      `/api/v1/salary-deposits${buildQueryString({ account_id, amount_minor, date })}`, { headers: workspaceHeaders(ws) },
    );
    return res.deposits;
  },
  async saveSalarySetup(ws: number, setup: PaySetup) {
    return apiClient.put<PaySetup, { setup: PaySetup }>("/api/v1/salary-setup", setup, { headers: workspaceHeaders(ws) });
  },
  async bankExport(ws: number, id: number) {
    const res = await apiClient.get<{ rows: { name: string; bank: string; account_number: string; account_name: string; net_minor: string; currency: string }[] }>(
      `/api/v1/pay-runs/${id}/bank-export`, { headers: workspaceHeaders(ws) },
    );
    return res.rows;
  },
  async createStaff(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<StaffMember> {
    const res = await apiClient.post<unknown, { staff: StaffMember }>("/api/v1/staff", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.staff;
  },
  async updateStaff(ws: number, id: number, body: Record<string, unknown>): Promise<StaffMember> {
    const res = await apiClient.patch<unknown, { staff: StaffMember }>(`/api/v1/staff/${id}`, body, { headers: workspaceHeaders(ws) });
    return res.staff;
  },
  async markStaffLeft(ws: number, id: number, endDate?: string): Promise<StaffMember> {
    const res = await apiClient.post<unknown, { staff: StaffMember }>(`/api/v1/staff/${id}/leave`, { end_date: endDate }, { headers: workspaceHeaders(ws) });
    return res.staff;
  },

  async listPayRuns(ws: number): Promise<PayRun[]> {
    const res = await apiClient.get<{ pay_runs: PayRun[] }>("/api/v1/pay-runs", { headers: workspaceHeaders(ws) });
    return res.pay_runs ?? [];
  },
  async getPayRun(ws: number, id: number): Promise<PayRunDetail> {
    const res = await apiClient.get<{ pay_run: PayRunDetail }>(`/api/v1/pay-runs/${id}`, { headers: workspaceHeaders(ws) });
    return res.pay_run;
  },
  async createPayRun(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<PayRunDetail> {
    const res = await apiClient.post<unknown, { pay_run: PayRunDetail }>("/api/v1/pay-runs", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.pay_run;
  },
  async updatePayRunLines(ws: number, id: number, lines: Record<string, unknown>[], settings?: { pay_date: string; money_account_id: number }): Promise<PayRunDetail> {
    const res = await apiClient.patch<unknown, { pay_run: PayRunDetail }>(`/api/v1/pay-runs/${id}/lines`, { lines, ...settings }, { headers: workspaceHeaders(ws) });
    return res.pay_run;
  },
  async payPayRun(ws: number, id: number, body: { money_account_id: number; pay_date?: string; staff_ids?: number[] }): Promise<PayRunDetail> {
    const res = await apiClient.post<unknown, { pay_run: PayRunDetail }>(`/api/v1/pay-runs/${id}/pay`, body, { headers: workspaceHeaders(ws) });
    return res.pay_run;
  },
  async voidPayRun(ws: number, id: number, reason: string): Promise<PayRunDetail> {
    const res = await apiClient.post<unknown, { pay_run: PayRunDetail }>(`/api/v1/pay-runs/${id}/void`, { reason }, { headers: workspaceHeaders(ws) });
    return res.pay_run;
  },

  async listContractorPayouts(ws: number): Promise<ContractorPayout[]> {
    const res = await apiClient.get<{ payouts: ContractorPayout[] }>("/api/v1/contractor-payouts", { headers: workspaceHeaders(ws) });
    return res.payouts ?? [];
  },
  async createContractorPayout(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<ContractorPayout> {
    const res = await apiClient.post<unknown, { payout: ContractorPayout }>("/api/v1/contractor-payouts", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.payout;
  },
  async voidContractorPayout(ws: number, id: number, reason: string): Promise<ContractorPayout> {
    const res = await apiClient.post<unknown, { payout: ContractorPayout }>(`/api/v1/contractor-payouts/${id}/void`, { reason }, { headers: workspaceHeaders(ws) });
    return res.payout;
  },

  async listEmployers(ws: number): Promise<Employer[]> {
    const res = await apiClient.get<{ employers: Employer[] }>("/api/v1/employers", { headers: workspaceHeaders(ws) });
    return res.employers ?? [];
  },
  async createEmployer(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<Employer> {
    const res = await apiClient.post<unknown, { employer: Employer }>("/api/v1/employers", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.employer;
  },
  async listSalarySlips(ws: number): Promise<SalarySlip[]> {
    const res = await apiClient.get<{ salary_slips: SalarySlip[] }>("/api/v1/salary-slips", { headers: workspaceHeaders(ws) });
    return res.salary_slips ?? [];
  },
  async createSalarySlip(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<SalarySlip> {
    const res = await apiClient.post<unknown, { salary_slip: SalarySlip }>("/api/v1/salary-slips", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.salary_slip;
  },

  async listGigClients(ws: number): Promise<GigClient[]> {
    const res = await apiClient.get<{ gig_clients: GigClient[] }>("/api/v1/gig-clients", { headers: workspaceHeaders(ws) });
    return res.gig_clients ?? [];
  },
  async createGigClient(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<GigClient> {
    const res = await apiClient.post<unknown, { gig_client: GigClient }>("/api/v1/gig-clients", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.gig_client;
  },
  async listGigs(ws: number, status?: string): Promise<Gig[]> {
    const res = await apiClient.get<{ gigs: Gig[] }>(`/api/v1/gigs${buildQueryString({ status })}`, { headers: workspaceHeaders(ws) });
    return res.gigs ?? [];
  },
  async createGig(ws: number, body: Record<string, unknown>, idempotencyKey: string): Promise<Gig> {
    const res = await apiClient.post<unknown, { gig: Gig }>("/api/v1/gigs", body, {
      headers: { ...workspaceHeaders(ws), "Idempotency-Key": idempotencyKey },
    });
    return res.gig;
  },
  async markGigPaid(ws: number, id: number, body: Record<string, unknown>): Promise<Gig> {
    const res = await apiClient.post<unknown, { gig: Gig }>(`/api/v1/gigs/${id}/mark-paid`, body, { headers: workspaceHeaders(ws) });
    return res.gig;
  },
};
