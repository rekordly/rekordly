import { apiClient, workspaceHeaders } from "./api";
import { buildQueryString } from "./utils";
import type { CustomerViewMode, DocumentSection, EstimateDetail, InvoiceDetail } from "@/types/finance";

export interface EditorLineDraft {
  localId: string;
  section: DocumentSection;
  description: string;
  quantity: string;
  unit_price: string; // major decimal string, e.g. "2500.00"
  discount_amount?: string;
  cost: string; // optional major decimal string (owner-only)
  product_id?: number | null;
  variant_id?: number | null;
}

export interface DocumentTemplatePayload {
  use_sections: boolean;
  customer_view: CustomerViewMode;
  deposit_type?: "percent" | "amount" | "";
  deposit_value?: string;
  notes?: string;
  terms?: string;
  items: Array<{
    section: DocumentSection;
    description: string;
    quantity: string;
    unit_price: string;
    discount_amount?: string;
    cost?: string;
    product_id?: number | null;
    variant_id?: number | null;
  }>;
}

export interface DocumentTemplate {
  id: number;
  workspace_id: number;
  name: string;
  kind: "estimate" | "invoice";
  payload: DocumentTemplatePayload;
  created_at: string;
  updated_at: string;
}

export const DOCUMENT_SECTIONS: ReadonlyArray<{
  key: DocumentSection;
  label: string;
  addLabel: string;
  description?: string;
}> = [
  { key: "materials", label: "Materials", addLabel: "Add material" },
  { key: "workmanship", label: "Workmanship & labour", addLabel: "Add labour" },
  { key: "other_costs", label: "Other costs", addLabel: "Add cost" },
  { key: "items", label: "Items", addLabel: "Add item" },
  {
    key: "customer_funded",
    label: "Customer-funded items",
    addLabel: "Add customer-funded item",
    description: "Money the customer gives you to buy items for them. Not counted as your income.",
  },
];

export function sectionMeta(section: DocumentSection) {
  return DOCUMENT_SECTIONS.find((s) => s.key === section) ?? DOCUMENT_SECTIONS[3];
}

/** Convert a major-unit decimal string to BigInt minor units without floats. */
export function majorToMinorBigInt(raw: string, exponent = 2): bigint {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned) return BigInt(0);
  const negative = cleaned.startsWith("-");
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  if (!/^\d*$/.test(wholePart) || !/^\d*$/.test(fracPart)) return BigInt(0);
  const fracPadded = fracPart.slice(0, exponent).padEnd(exponent, "0");
  const combined = `${wholePart || "0"}${fracPadded}`;
  const val = BigInt(combined || "0");
  return negative ? -val : val;
}

/** Convert a minor-unit string or number to a major-unit decimal string for form inputs. */
export function minorToMajorInput(minor: string | number | null | undefined, exponent = 2): string {
  if (minor === null || minor === undefined) return "";
  const raw = String(minor).trim();
  if (!/^-?\d+$/.test(raw)) return "";
  const negative = raw.startsWith("-");
  const digits = (negative ? raw.slice(1) : raw).padStart(exponent + 1, "0");
  if (exponent === 0) return `${negative ? "-" : ""}${digits}`;
  const whole = digits.slice(0, -exponent);
  const frac = digits.slice(-exponent);
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

/** Multiply a decimal quantity string by a minor-unit BigInt price cleanly using BigInt. */
export function multiplyQtyByMinor(qtyRaw: string, unitMinor: bigint): bigint {
  const cleaned = qtyRaw.trim();
  if (!cleaned) return BigInt(0);
  const [whole = "0", frac = ""] = cleaned.split(".");
  if (!/^\d+$/.test(whole || "0") || !/^\d*$/.test(frac)) return BigInt(0);
  const scale = BigInt(10) ** BigInt(frac.length);
  const qtyScaled = BigInt(`${whole}${frac}` || "0");
  return (qtyScaled * unitMinor + scale / BigInt(2)) / scale;
}

export function editorLineTotal(line: EditorLineDraft, exponent: number): bigint {
  const gross = multiplyQtyByMinor(line.quantity || "1", majorToMinorBigInt(line.unit_price, exponent));
  const discount = majorToMinorBigInt(line.discount_amount ?? "", exponent);
  return gross > discount ? gross - discount : BigInt(0);
}

export function computeEditorTotals(lines: EditorLineDraft[], exponent = 2) {
  const sectionTotals: Record<DocumentSection, bigint> = {
    items: BigInt(0),
    materials: BigInt(0),
    workmanship: BigInt(0),
    other_costs: BigInt(0),
    customer_funded: BigInt(0),
  };
  let subtotalMinor = BigInt(0);
  let customerFundedMinor = BigInt(0);
  let estimatedCostMinor = BigInt(0);
  let hasCost = false;

  for (const line of lines) {
    const amountMinor = editorLineTotal(line, exponent);
    sectionTotals[line.section] = (sectionTotals[line.section] ?? BigInt(0)) + amountMinor;
    subtotalMinor += amountMinor;
    if (line.section === "customer_funded") {
      customerFundedMinor += amountMinor;
      continue;
    }
    if (line.cost.trim() !== "") {
      hasCost = true;
      const costMinor = majorToMinorBigInt(line.cost, exponent);
      estimatedCostMinor += multiplyQtyByMinor(line.quantity || "1", costMinor);
    }
  }

  const businessIncome = subtotalMinor > customerFundedMinor ? subtotalMinor - customerFundedMinor : BigInt(0);
  const estimatedProfitMinor = businessIncome - estimatedCostMinor;

  return {
    sectionTotals,
    subtotalMinor,
    customerFundedMinor,
    estimatedCostMinor,
    estimatedProfitMinor,
    hasCost,
  };
}

export const documentEditorKeys = {
  templates: (workspaceId: number, kind?: "estimate" | "invoice") => ["document-templates", workspaceId, kind ?? "all"] as const,
  estimate: (workspaceId: number, id: number) => ["estimate-detail", workspaceId, id] as const,
  invoice: (workspaceId: number, id: number) => ["invoice-detail", workspaceId, id] as const,
};

export const documentEditorApi = {
  async getEstimate(workspaceId: number, id: number): Promise<EstimateDetail> {
    const res = await apiClient.get<{ estimate: EstimateDetail }>(`/api/v1/estimates/${id}`, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.estimate;
  },
  async createEstimate(workspaceId: number, body: Record<string, unknown>, idempotencyKey: string): Promise<EstimateDetail> {
    const res = await apiClient.post<unknown, { estimate: EstimateDetail }>("/api/v1/estimates", body, {
      headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey },
    });
    return res.estimate;
  },
  async updateDraftEstimate(workspaceId: number, id: number, body: Record<string, unknown>): Promise<EstimateDetail> {
    const res = await apiClient.patch<unknown, { estimate: EstimateDetail }>(`/api/v1/estimates/${id}`, body, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.estimate;
  },
  async getInvoice(workspaceId: number, id: number): Promise<InvoiceDetail> {
    const res = await apiClient.get<{ invoice: InvoiceDetail }>(`/api/v1/invoices/${id}`, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.invoice;
  },
  async createInvoice(workspaceId: number, body: Record<string, unknown>, idempotencyKey: string): Promise<InvoiceDetail> {
    const res = await apiClient.post<unknown, { invoice: InvoiceDetail }>("/api/v1/invoices", body, {
      headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey },
    });
    return res.invoice;
  },
  async updateDraftInvoice(workspaceId: number, id: number, body: Record<string, unknown>): Promise<InvoiceDetail> {
    const res = await apiClient.patch<unknown, { invoice: InvoiceDetail }>(`/api/v1/invoices/${id}`, body, {
      headers: workspaceHeaders(workspaceId),
    });
    return res.invoice;
  },
  async listTemplates(workspaceId: number, kind?: "estimate" | "invoice"): Promise<DocumentTemplate[]> {
    const res = await apiClient.get<{ templates: DocumentTemplate[] }>(
      `/api/v1/document-templates${buildQueryString({ kind })}`,
      { headers: workspaceHeaders(workspaceId) },
    );
    return res.templates ?? [];
  },
  async createTemplate(
    workspaceId: number,
    body: { name: string; kind: "estimate" | "invoice"; payload: DocumentTemplatePayload },
    idempotencyKey: string,
  ): Promise<DocumentTemplate> {
    const res = await apiClient.post<unknown, { template: DocumentTemplate }>("/api/v1/document-templates", body, {
      headers: { ...workspaceHeaders(workspaceId), "Idempotency-Key": idempotencyKey },
    });
    return res.template;
  },
  async deleteTemplate(workspaceId: number, id: number): Promise<void> {
    await apiClient.delete(`/api/v1/document-templates/${id}`, {
      headers: workspaceHeaders(workspaceId),
    });
  },
};
