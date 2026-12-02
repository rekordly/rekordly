// Point of sale: tills, the counter catalogue, counter sales, receipts and
// returns from a sale. Money comes back from the API as minor-unit strings.

import { apiClient, workspaceHeaders } from "./api.ts";
import { moneyKeys } from "./money.ts";
import { buildQueryString } from "./utils.ts";

export type PosPaymentMethod = "cash" | "transfer" | "card" | "other";

export interface PosSession {
  id: number;
  status: "open" | "closed";
  outlet_id: number;
  outlet_name: string;
  cash_account_id: number;
  cash_account_name: string;
  currency: string;
  currency_exponent: number;
  opened_by_user_id: number;
  opened_at: string;
  opening_float_minor: string;
  closed_at?: string;
  counted_cash_minor?: string;
  expected_cash_minor?: string;
  difference_minor?: string;
  note: string;
}

export interface PosMethodTotal {
  method: PosPaymentMethod;
  total_minor: string;
  count: number;
}

export interface PosSessionSummary {
  session: PosSession;
  sales_count: number;
  sales_total_minor: string;
  discount_minor: string;
  payments: PosMethodTotal[];
  refunds: PosMethodTotal[];
  cash_sales_minor: string;
  cash_refunds_minor: string;
  expected_cash_minor: string;
}

export interface PosCatalogueVariant {
  id: number;
  name: string;
  sku: string;
  barcode: string;
  price_minor: string;
  price: string;
  currency: string;
  available_quantity: string;
  is_default: boolean;
}

export interface PosCatalogueItem {
  product_id: number;
  name: string;
  kind: string;
  unit_name: string;
  image_url: string;
  collection_ids: number[];
  tracks_stock: boolean;
  has_options: boolean;
  variants: PosCatalogueVariant[];
}

export interface PosCatalogue {
  items: PosCatalogueItem[];
  next_before_id: number | null;
  match?: { product_id: number; variant_id: number };
}

export interface PosReceipt {
  sale_id: number;
  session_id: number;
  receipt_number: string;
  business_name: string;
  business_address: string;
  business_phone: string;
  logo_url: string;
  outlet_name: string;
  outlet_address: string;
  outlet_phone: string;
  cashier_name: string;
  customer_name: string;
  currency: string;
  currency_exponent: number;
  sale_status: string;
  issued_at: string;
  lines: { description: string; quantity: string; unit_price_minor: string; amount_minor: string }[];
  subtotal_minor: string;
  line_discount_minor: string;
  order_discount_minor: string;
  total_minor: string;
  payments: { method: PosPaymentMethod; account_name: string; amount_minor: string }[];
  cash_tendered_minor: string;
  change_due_minor: string;
  /** Set on a receipt made offline: the sale is queued and not yet in Rekordly. */
  pending_sync?: boolean;
}

export interface PosSaleBody {
  session_id: number;
  lines: { product_id: number; variant_id: number; quantity: string; discount?: string }[];
  discount?: string;
  customer_id?: number;
  customer_name?: string;
  payments: { method: PosPaymentMethod; money_account_id: number; amount: string }[];
  cash_tendered?: string;
  idempotency_key: string;
}

export interface ReturnableSaleLine {
  sale_item_id: number;
  product_id: number | null;
  variant_id: number | null;
  description: string;
  sold_quantity: string;
  returned_quantity: string;
  returnable_quantity: string;
  unit_price_minor: string;
  amount_minor: string;
  tracks_stock: boolean;
}

export interface SaleReturnSummary {
  id: number;
  return_number: string;
  return_date: string;
  total_minor: string;
  reason: string;
  action_taken: "customer_credit" | "refund" | "invoice_reduction" | "refund_later";
  status: string;
  refunded_minor: string;
  refund_method: string;
  refund_account_name: string;
  created_at: string;
}

export interface SaleReturnable {
  sale_id: number;
  currency: string;
  currency_exponent: number;
  customer_id: number | null;
  customer_name: string;
  outlet_id: number | null;
  outlet_name: string;
  paid_minor: string;
  refunded_minor: string;
  refundable_minor: string;
  outstanding_minor?: string;
  lines: ReturnableSaleLine[];
  returns: SaleReturnSummary[];
}

export const posKeys = {
  all: (workspaceId: number) => [...moneyKeys.workspace(workspaceId), "pos"] as const,
  session: (workspaceId: number, outletId?: number) => [...posKeys.all(workspaceId), "session", outletId ?? 0] as const,
  catalogue: (workspaceId: number, params: Record<string, unknown>) => [...posKeys.all(workspaceId), "catalogue", params] as const,
};

function get<T>(workspaceId: number, path: string, params: Record<string, string | number | undefined> = {}) {
  return apiClient.get<T>(`${path}${buildQueryString(params)}`, { headers: workspaceHeaders(workspaceId) });
}

function post<T>(workspaceId: number, path: string, body: unknown, key?: string) {
  return apiClient.post<unknown, T>(path, body, {
    headers: { ...workspaceHeaders(workspaceId), ...(key ? { "Idempotency-Key": key } : {}) },
  });
}

export const posApi = {
  currentSession: (workspaceId: number, outletId?: number) =>
    get<PosSessionSummary | null>(workspaceId, "/api/v1/pos/sessions/current", { outlet_id: outletId }),
  session: (workspaceId: number, id: number) => get<PosSessionSummary>(workspaceId, `/api/v1/pos/sessions/${id}`),
  openSession: (workspaceId: number, body: { outlet_id: number; opening_float: string; cash_account_id?: number; note?: string }) =>
    post<PosSessionSummary>(workspaceId, "/api/v1/pos/sessions/open", body),
  closeSession: (workspaceId: number, id: number, body: { counted_cash: string; note?: string }) =>
    post<PosSessionSummary>(workspaceId, `/api/v1/pos/sessions/${id}/close`, body),
  catalogue: (workspaceId: number, params: { outlet_id?: number; q?: string; barcode?: string; collection_id?: number; before_id?: number; limit?: number }) =>
    get<PosCatalogue>(workspaceId, "/api/v1/pos/catalogue", params),
  createSale: (workspaceId: number, body: PosSaleBody) =>
    post<{ sale: unknown; receipt: PosReceipt }>(workspaceId, "/api/v1/pos/sales", body, body.idempotency_key),
  receipt: (workspaceId: number, saleId: number) => get<PosReceipt>(workspaceId, `/api/v1/pos/sales/${saleId}/receipt`),
  returnable: (workspaceId: number, saleId: number) => get<SaleReturnable>(workspaceId, `/api/v1/sales/${saleId}/returnable`),
};

// ─── Money helpers for display. The API does the real sums. ─────────────

/** Plain major string ("1500.5") → minor units as a bigint, for display totals. */
export function majorToMinor(major: string, exponent: number): bigint {
  const clean = (major ?? "").replace(/,/g, "").trim();
  if (!/^\d*\.?\d*$/.test(clean) || clean === "" || clean === ".") return BigInt(0);
  const [whole = "0", fraction = ""] = clean.split(".");
  const base = BigInt(10) ** BigInt(exponent);
  return BigInt(whole || "0") * base + BigInt((fraction + "0".repeat(exponent)).slice(0, exponent) || "0");
}

/** Minor units → plain major string for inputs and API bodies ("0" for zero). */
export function minorToMajor(minor: bigint | string | number, exponent: number): string {
  const value = BigInt(minor || 0);
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  if (exponent === 0) return `${negative ? "-" : ""}${abs}`;
  const base = BigInt(10) ** BigInt(exponent);
  return `${negative ? "-" : ""}${abs / base}.${(abs % base).toString().padStart(exponent, "0")}`;
}

/** Quantity text × minor unit price, for display (whole and decimal quantities). */
export function lineMinor(quantity: string, unitMinor: bigint): bigint {
  const clean = quantity.trim();
  if (!/^\d+(\.\d{1,4})?$/.test(clean)) return BigInt(0);
  const [whole, fraction = ""] = clean.split(".");
  const scaled = BigInt(whole + fraction.padEnd(4, "0"));
  return (scaled * unitMinor + BigInt(5000)) / BigInt(10000);
}

export const PAYMENT_METHOD_LABELS: Record<PosPaymentMethod, string> = {
  cash: "Cash",
  transfer: "Transfer",
  card: "Card",
  other: "Other",
};
