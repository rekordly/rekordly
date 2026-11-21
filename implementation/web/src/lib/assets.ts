import { apiClient, workspaceHeaders } from "@/lib/api";
import { uploadVerifiedEvidence } from "@/lib/evidence";
import type { EvidenceAsset, EvidenceUploadAuthorization } from "@/types/finance";
import type { PersonalAssetRecord } from "@/types/personal-finance";

export const assetTypes = [
  { key: "equipment_machinery", label: "Equipment and machinery", months: "60" },
  { key: "furniture_fittings", label: "Furniture and fittings", months: "60" },
  { key: "computers_phones", label: "Computers and phones", months: "36" },
  { key: "vehicle", label: "Vehicle", months: "48" },
  { key: "building", label: "Building", months: "240" },
  { key: "land", label: "Land", months: "" },
  { key: "tools", label: "Tools", months: "" },
  { key: "property", label: "Property", months: "" },
  { key: "electronics_equipment", label: "Electronics", months: "" },
  { key: "personal_item", label: "Personal item", months: "" },
  { key: "other", label: "Other asset", months: "" },
];

export type Asset = Omit<PersonalAssetRecord, "asset_type"> & {
  asset_type: string;
  accumulated_depreciation_minor: string;
  residual_value_minor: string;
  useful_life_months: number | null;
  serial_number: string | null;
  supplier_bill_id: number | null;
  evidence_key: string | null;
};

export type AssetRow = Asset & {
  book_value_minor: string;
  rent_earned_minor: string;
  outlet_name: string;
};

type AssetDetail = {
  asset: Asset;
  book_value_minor: string;
  depreciation_due_minor: string;
  rent_earned_minor: string;
  events: {
    id: number;
    event_type: string;
    effective_date: string;
    amount_minor: string;
    notes: string | null;
  }[];
};

type AssetList = {
  assets: AssetRow[];
  next_before_id: number | null;
  totals: {
    currency: string;
    currency_exponent: number;
    cost_minor: string;
    book_value_minor: string;
    rent_this_year_minor: string;
  };
};

export type AssetFilter = "active" | "disposed" | "draft";

export const assetsKeys = {
  all: (workspaceId: number) => ["assets", workspaceId] as const,
  list: (workspaceId: number, status: AssetFilter, before: number, search: string) =>
    [...assetsKeys.all(workspaceId), "list", status, before, search] as const,
  detail: (workspaceId: number, id: number) => [...assetsKeys.all(workspaceId), "detail", id] as const,
};

const ASSETS = "/api/v1/assets";

export const assetsApi = {
  list(workspaceId: number, status: AssetFilter, before: number, search: string) {
    const query = new URLSearchParams({ status, before_id: String(before), search });
    return apiClient.get<AssetList>(`${ASSETS}?${query}`, { headers: workspaceHeaders(workspaceId) });
  },
  detail(workspaceId: number, id: number) {
    return apiClient.get<AssetDetail>(`${ASSETS}/${id}`, { headers: workspaceHeaders(workspaceId) });
  },
  post(workspaceId: number, path: string, body: unknown, key: string) {
    return apiClient.post<unknown, unknown>(`${ASSETS}${path}`, body, {
      headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": key },
    });
  },
};

export function assetTypeLabel(type: string) {
  return assetTypes.find((item) => item.key === type)?.label ?? "Asset";
}

export function uploadAssetReceipt(workspaceId: number, file: File) {
  const options = { headers: workspaceHeaders(workspaceId) };
  return uploadVerifiedEvidence(
    { file, fileName: file.name, mimeType: file.type, sizeBytes: file.size },
    (body) => apiClient.post<typeof body, { upload: EvidenceUploadAuthorization }>(`${ASSETS}/receipt-authorizations`, body, options),
    (body) => apiClient.post<typeof body, { evidence: EvidenceAsset }>(`${ASSETS}/receipts`, body, options),
  );
}
