// Platform super-admin API (/api/v1/admin/ops/*). Only platform admins can
// call these; everyone else gets 403. Session cookie + CSRF come from apiClient.

import { apiClient } from "./api.ts";
import { buildQueryString } from "./utils.ts";

export interface AdminMe {
  admin_id?: number;
  user_id: number;
  email: string;
  display_name: string;
  role?: string;
  is_platform_admin: boolean;
  csrf_token?: string;
}

export interface PlatformOverview {
  total_users: number;
  new_users_today: number;
  new_users_7d: number;
  new_users_30d: number;
  disabled_users: number;
  total_workspaces: number;
  personal_workspaces: number;
  business_workspaces: number;
  active_paid_subscriptions: number;
  mrr_minor: number;
  ai_spend_30d_micro_usd: number;
  ai_cache_hit_rate: number;
  failed_jobs_count: number;
  pending_beta_waitlist: number;
  open_contact_inquiries: number;
}

export type UserStatusFilter = "all" | "active" | "disabled";

export interface AdminUser {
  id: number;
  display_name: string;
  email: string | null;
  whatsapp_phone: string | null;
  is_platform_admin: boolean;
  disabled_at: string | null;
  disabled_reason: string | null;
  workspace_count: number;
  plan_code: string | null;
  subscription_status: string | null;
  created_at: string;
}

export interface AdminSubscription {
  subject_id: number;
  owner_user_id: number;
  owner_email: string | null;
  plan_code: string;
  tier_code: string | null;
  status: string;
  amount_minor: number;
  currency: string;
  paid_through_at: string | null;
  auto_renew: boolean;
  updated_at: string;
}

export interface ResolveSubscriptionInput {
  plan_code: string;
  paid_through_days: number;
  bonus_ai_credits: number;
  reason: string;
}

export interface AdminResources {
  ai_30d: {
    total_requests: number;
    total_tokens: number;
    cache_hit_tokens: number;
    estimated_cost_micro_usd: number;
    by_provider: { provider: string; requests: number; tokens: number; cost_micro_usd: number }[];
  };
  top_workspaces: { workspace_id: number; name: string; kind: string; records_count: number; ai_requests_30d: number; storage_bytes: number }[];
  /** Same shape as GET /api/v1/system/providers: loosely typed on purpose. */
  providers: unknown;
}

export type BetaStatus = "pending" | "invited" | "joined" | "rejected";

export interface BetaEntry {
  id: number;
  email: string;
  full_name: string | null;
  phone: string | null;
  business_name: string | null;
  use_case: string | null;
  status: BetaStatus;
  notes: string | null;
  invited_at: string | null;
  created_at: string;
}

export interface ContactDetails {
  support_email: string;
  sales_email: string;
  support_phone: string;
  whatsapp_number: string;
  office_address: string;
  business_hours: string;
  twitter_url: string;
  instagram_url: string;
  linkedin_url: string;
}

export type InquiryStatus = "new" | "in_progress" | "resolved" | "spam";

export interface ContactInquiry {
  id: number;
  full_name: string;
  email: string;
  phone: string | null;
  company: string | null;
  subject: string | null;
  message: string;
  source: string | null;
  status: InquiryStatus;
  admin_notes: string | null;
  created_at: string;
  updated_at?: string;
}

export type QueueName = "outbox_jobs" | "notification_deliveries" | "failed_jobs";

/** A failed queue item. Fields vary by queue, so only the common ones are named. */
export interface FailedQueueItem {
  id: number;
  kind?: string;
  job_type?: string;
  event_type?: string;
  channel?: string;
  status?: string;
  attempts?: number;
  last_error?: string | null;
  error?: string | null;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export interface FailedQueues {
  outbox_jobs: FailedQueueItem[];
  notification_deliveries: FailedQueueItem[];
  failed_jobs: FailedQueueItem[];
}

export interface AdminAuditEntry {
  id: number;
  actor_user_id: number;
  action: string;
  target_type: string;
  target_id: string | number | null;
  reason: string | null;
  created_at: string;
}

export const adminKeys = {
  me: () => ["admin-ops", "me"] as const,
  overview: () => ["admin-ops", "overview"] as const,
  users: (q: string, status: string, offset: number) => ["admin-ops", "users", q, status, offset] as const,
  subscriptions: (status: string, offset: number) => ["admin-ops", "subscriptions", status, offset] as const,
  resources: () => ["admin-ops", "resources"] as const,
  beta: (status: string, q: string) => ["admin-ops", "beta", status, q] as const,
  contactDetails: () => ["admin-ops", "contact-details"] as const,
  inquiries: (status: string, q: string) => ["admin-ops", "inquiries", status, q] as const,
  failedQueues: () => ["admin-ops", "failed-queues"] as const,
  audit: () => ["admin-ops", "audit"] as const,
  all: () => ["admin-ops"] as const,
};

const base = "/api/v1/admin/ops";
const authBase = "/api/v1/admin/auth";
export const ADMIN_SESSION_MARKER_COOKIE = "rekordly_admin_authenticated";

let adminCsrfToken: string | null = null;

export function setAdminSessionMarker() {
  if (typeof document === "undefined") return;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ADMIN_SESSION_MARKER_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=43200${secure}`;
}

export function clearAdminSessionMarker() {
  if (typeof document === "undefined") return;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ADMIN_SESSION_MARKER_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

function readAdminCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)rekordly_admin_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function adminMutateOpts() {
  const token = adminCsrfToken || readAdminCsrfCookie();
  return token ? { headers: { "X-CSRF-Token": token } } : undefined;
}

export const adminApi = {
  login: async (input: { email: string; password: string }) => {
    const res = await apiClient.post<typeof input, AdminMe>(`${authBase}/login`, input);
    if (res?.csrf_token) adminCsrfToken = res.csrf_token;
    setAdminSessionMarker();
    return res;
  },
  logout: async () => {
    try {
      await apiClient.post<object, unknown>(`${authBase}/logout`, {}, adminMutateOpts());
    } finally {
      adminCsrfToken = null;
      clearAdminSessionMarker();
    }
  },
  me: async () => {
    const res = await apiClient.get<AdminMe>(`${base}/me`);
    if (res?.csrf_token) adminCsrfToken = res.csrf_token;
    setAdminSessionMarker();
    return res;
  },
  overview: () => apiClient.get<PlatformOverview>(`${base}/platform-overview`),

  listUsers: (params: { q?: string; status?: UserStatusFilter; limit?: number; offset?: number }) =>
    apiClient.get<{ total: number; users: AdminUser[] }>(`${base}/users${buildQueryString({ q: params.q || undefined, status: params.status && params.status !== "all" ? params.status : undefined, limit: params.limit ?? 50, offset: params.offset ?? 0 })}`),
  disableUser: (userId: number, reason: string) => apiClient.post<{ reason: string }, unknown>(`${base}/users/${userId}/disable`, { reason }, adminMutateOpts()),
  enableUser: (userId: number, reason: string) => apiClient.post<{ reason: string }, unknown>(`${base}/users/${userId}/enable`, { reason }, adminMutateOpts()),

  listSubscriptions: (params: { status?: string; limit?: number; offset?: number }) =>
    apiClient.get<{ total: number; subscriptions: AdminSubscription[] }>(`${base}/billing/subscriptions${buildQueryString({ status: params.status || undefined, limit: params.limit ?? 50, offset: params.offset ?? 0 })}`),
  resolveSubscription: (subjectId: number, input: ResolveSubscriptionInput) =>
    apiClient.post<ResolveSubscriptionInput, unknown>(`${base}/billing/subscriptions/${subjectId}/resolve`, input, adminMutateOpts()),
  syncPaystackPlans: () => apiClient.post<object, unknown>(`${base}/billing/sync-paystack-plans`, {}, adminMutateOpts()),

  resources: () => apiClient.get<AdminResources>(`${base}/resources`),

  listBeta: (params: { status?: string; q?: string }) =>
    apiClient.get<{ entries: BetaEntry[] }>(`${base}/beta-waitlist${buildQueryString({ status: params.status || undefined, q: params.q || undefined })}`),
  updateBeta: (id: number, input: { status: BetaStatus; notes: string }) => apiClient.patch<typeof input, BetaEntry>(`${base}/beta-waitlist/${id}`, input, adminMutateOpts()),

  getContactDetails: () => apiClient.get<ContactDetails>(`${base}/contacts/details`),
  saveContactDetails: (input: ContactDetails) => apiClient.put<ContactDetails, ContactDetails>(`${base}/contacts/details`, input, adminMutateOpts()),
  listInquiries: (params: { status?: string; q?: string }) =>
    apiClient.get<{ inquiries: ContactInquiry[] } | ContactInquiry[]>(`${base}/contacts/inquiries${buildQueryString({ status: params.status || undefined, q: params.q || undefined })}`),
  updateInquiry: (id: number, input: { status: InquiryStatus; admin_notes: string }) => apiClient.patch<typeof input, ContactInquiry>(`${base}/contacts/inquiries/${id}`, input, adminMutateOpts()),

  failedQueues: () => apiClient.get<FailedQueues>(`${base}/queues/failed`),
  retry: (queue: QueueName, id: number) => apiClient.post<{ queue: QueueName; id: number }, unknown>(`${base}/queues/retry`, { queue, id }, adminMutateOpts()),
  auditLogs: (limit = 50) => apiClient.get<AdminAuditEntry[] | { entries: AdminAuditEntry[]; logs?: AdminAuditEntry[] }>(`${base}/audit-logs${buildQueryString({ limit })}`),
};

/** Lists may come back bare or wrapped ({ inquiries: [...] }); accept both. */
export function unwrapList<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const candidate of [key, "entries", "items", "logs"]) {
      if (Array.isArray(record[candidate])) return record[candidate] as T[];
    }
  }
  return [];
}

/** "$12.34" from micro-dollars (1 USD = 1,000,000). */
export function formatMicroUsd(micro: number): string {
  const dollars = (micro ?? 0) / 1_000_000;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: dollars < 10 ? 2 : 0 }).format(dollars);
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

/** The HTTP status of an API failure, if any. */
export function errorStatus(error: unknown): number | null {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status: unknown }).status;
    return typeof status === "number" ? status : null;
  }
  return null;
}
