// Charge presets (bank fees, stamp duty…) and the workspace's tax list.
// Presets only pre-fill the payment form: suggestCharges works out what they
// suggest, the user edits or removes them, and only what is left is saved.

import { apiClient, workspaceHeaders } from "./api";

export type ChargeCategoryKey = "bank_charges" | "stamp_duty" | "processing_fees" | "pos_terminal_fees" | "other_charges";

export const CHARGE_CATEGORIES: { key: ChargeCategoryKey; label: string }[] = [
  { key: "bank_charges", label: "Bank charges" },
  { key: "stamp_duty", label: "Stamp duty" },
  { key: "processing_fees", label: "Payment processing fees" },
  { key: "pos_terminal_fees", label: "POS terminal fees" },
  { key: "other_charges", label: "Other charges" },
];

export interface ChargeTier {
  up_to_minor?: string;
  amount_minor: string;
}

export interface ChargePreset {
  id: number;
  preset_key: string;
  name: string;
  kind: "flat" | "percent" | "tiered";
  direction: "money_in" | "money_out" | "both";
  flat_minor: string;
  percent_bps: number;
  cap_minor?: string;
  tiers: ChargeTier[];
  min_amount_minor: string;
  add_vat: boolean;
  account_types: string[];
  money_account_ids: number[];
  exempt_purposes: string[];
  category_key: ChargeCategoryKey;
  is_active: boolean;
  position: number;
}

export interface ChargePresetBody {
  name: string;
  kind: ChargePreset["kind"];
  direction: ChargePreset["direction"];
  flat?: string;
  percent?: string;
  cap?: string;
  tiers?: { up_to: string; amount: string }[];
  min_amount?: string;
  add_vat: boolean;
  account_types: string[];
  money_account_ids: number[];
  exempt_purposes: string[];
  category_key: ChargeCategoryKey;
  is_active?: boolean;
  position?: number;
}

export interface WorkspaceTax {
  id: number;
  code: string;
  name: string;
  tax_type: "vat" | "wht" | "stamp_duty" | "levy" | "other";
  classification: "taxable" | "zero_rated" | "exempt" | "out_of_scope";
  amount_type: "percent" | "fixed";
  rate_bps: number;
  rate: string;
  fixed_minor: string;
  applies_to: "sales" | "purchases" | "both";
  price_includes_tax: boolean;
  is_default: boolean;
  is_active: boolean;
  position: number;
}

export interface WorkspaceTaxes {
  is_vat_registered: boolean;
  tax_identification_number: string;
  taxes: WorkspaceTax[];
}

export interface WorkspaceTaxBody {
  name: string;
  tax_type: WorkspaceTax["tax_type"];
  classification: WorkspaceTax["classification"];
  amount_type: WorkspaceTax["amount_type"];
  rate?: string;
  fixed?: string;
  applies_to: WorkspaceTax["applies_to"];
  price_includes_tax: boolean;
  is_default: boolean;
  is_active?: boolean;
  position?: number;
}

export const chargesTaxesKeys = {
  presets: (workspaceId: number) => ["charge-presets", workspaceId] as const,
  taxes: (workspaceId: number) => ["workspace-taxes", workspaceId] as const,
};

const headers = (workspaceId: number) => ({ headers: workspaceHeaders(workspaceId) });

export const chargesTaxesApi = {
  listPresets: (workspaceId: number) =>
    apiClient.get<{ presets: ChargePreset[] }>("/api/v1/settings/charge-presets", headers(workspaceId)).then((r) => r.presets),
  createPreset: (workspaceId: number, body: ChargePresetBody) =>
    apiClient.post<ChargePresetBody, { preset: ChargePreset }>("/api/v1/settings/charge-presets", body, headers(workspaceId)).then((r) => r.preset),
  updatePreset: (workspaceId: number, id: number, body: ChargePresetBody) =>
    apiClient.patch<ChargePresetBody, { preset: ChargePreset }>(`/api/v1/settings/charge-presets/${id}`, body, headers(workspaceId)).then((r) => r.preset),
  listTaxes: (workspaceId: number) => apiClient.get<WorkspaceTaxes>("/api/v1/settings/taxes", headers(workspaceId)),
  createTax: (workspaceId: number, body: WorkspaceTaxBody) =>
    apiClient.post<WorkspaceTaxBody, { tax: WorkspaceTax }>("/api/v1/settings/taxes", body, headers(workspaceId)).then((r) => r.tax),
  updateTax: (workspaceId: number, id: number, body: WorkspaceTaxBody) =>
    apiClient.patch<WorkspaceTaxBody, { tax: WorkspaceTax }>(`/api/v1/settings/taxes/${id}`, body, headers(workspaceId)).then((r) => r.tax),
};

// The suggestion maths lives in charge-math.ts (no imports, so it can be unit tested).
export { majorStringToMinor, minorToMajorString, suggestCharges, type SuggestedCharge } from "./charge-math";
