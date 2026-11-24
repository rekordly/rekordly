"use client";

import { CaretDown, CaretRight, FileText, FloppyDisk, Layout, ListBullets, Plus, Rows } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { usePermission } from "@/components/auth/can";
import { ContactPicker, LineItemsField, type ContactValue, type LineItem } from "@/components/pickers";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSwitch } from "@/components/ui/app-switch";
import { AppTextarea } from "@/components/ui/app-textarea";
import { ChoiceCards, FormPage, FormSection, FormStepBack, FormStepNext, StepNav, SummaryPanel, useFormSteps } from "@/components/ui/form-kit";
import { ListAddRow, ListItemRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { daysFromToday, today, WorkspaceGate } from "@/components/features/finance/shared";
import {
  computeEditorTotals,
  DOCUMENT_SECTIONS,
  documentEditorApi,
  documentEditorKeys,
  majorToMinorBigInt,
  minorToMajorInput,
  editorLineTotal,
  type DocumentTemplatePayload,
  type EditorLineDraft,
} from "@/lib/documents-editor";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { createIdempotencyKey } from "@/lib/utils";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { CustomerViewMode, DocumentSection, EstimateDetail, InvoiceDetail } from "@/types/finance";
import { CustomerViewPreview } from "./customer-view-preview";
import { FlatLineItems } from "./flat-line-items";
import { LineItemSheet } from "./line-item-sheet";
import { TemplatesSheet } from "./templates-sheet";

const DOCUMENT_STEPS = [
  { label: "Items & total", description: "Items and prices" },
  { label: "Contact & dates", description: "Customer and document dates" },
  { label: "Review & terms", description: "Preview and save" },
];

const DEFAULT_SECTIONS: DocumentSection[] = ["materials", "workmanship"];

const CUSTOMER_VIEW_OPTIONS: Array<{ key: CustomerViewMode; label: string; description: string; icon?: typeof ListBullets }> = [
  { key: "full", label: "Full breakdown", description: "Every line and quantity", icon: ListBullets },
  { key: "section_totals", label: "Section totals", description: "One total per section", icon: Rows },
  { key: "total_only", label: "Total only", description: "One combined total", icon: Layout },
];

const DEPOSIT_OPTIONS: Array<{ key: "none" | "percent" | "amount"; label: string; description: string }> = [
  { key: "none", label: "No deposit", description: "Pay in full" },
  { key: "percent", label: "Percentage", description: "e.g. 50% upfront" },
  { key: "amount", label: "Fixed amount", description: "Specific amount upfront" },
];

function defaultSectionsForBusinessType(businessType?: string | null): boolean {
  const bt = (businessType ?? "").trim().toLowerCase();
  return bt === "service" || bt === "services" || bt === "maker" || bt === "rental";
}

function DocumentEditorContent({
  workspaceId,
  currency: workspaceCurrency,
  kind,
  documentId,
}: {
  workspaceId: number;
  currency: string;
  kind: "estimate" | "invoice";
  documentId?: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const jobIdParam = Number(searchParams.get("job_id") ?? "0") || 0;
  const queryClient = useQueryClient();
  const isEdit = Boolean(documentId);

  const canSendInvoice = usePermission("documents.send");
  const [customer, setCustomer] = useState<ContactValue | null>(null);
  const [issueDate, setIssueDate] = useState(today());
  const [secondDate, setSecondDate] = useState(daysFromToday(14));
  // Sections default from the business type (service, maker, rental) until the user or a loaded document sets them.
  const modules = useWorkspaceModules(workspaceId);
  const [useSectionsChoice, setUseSections] = useState<boolean | null>(null);
  const isQuote = kind === "estimate";
  const useSections = isQuote && (useSectionsChoice ?? defaultSectionsForBusinessType(modules.query.data?.business_type));
  const [activeSections, setActiveSections] = useState<DocumentSection[]>(DEFAULT_SECTIONS);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [customerView, setCustomerView] = useState<CustomerViewMode>("full");
  const [depositMode, setDepositMode] = useState<"none" | "percent" | "amount">("none");
  const [depositValue, setDepositValue] = useState("");
  const [notes, setNotes] = useState("");
  const [terms, setTerms] = useState("");
  const [lines, setLines] = useState<EditorLineDraft[]>([]);
  const [hydrated, setHydrated] = useState(!isEdit);

  // Line item side sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [sheetDefaultSection, setSheetDefaultSection] = useState<DocumentSection>("items");

  // Templates side sheet state
  const [templateSheetMode, setTemplateSheetMode] = useState<"pick" | "save" | null>(null);

  // Add section menu
  const [showAddSection, setShowAddSection] = useState(false);

  const existingQuery = useQuery({
    queryKey:
      kind === "estimate"
        ? documentEditorKeys.estimate(workspaceId, documentId ?? 0)
        : documentEditorKeys.invoice(workspaceId, documentId ?? 0),
    // The two detail types differ; the effect below narrows by kind.
    queryFn: (): Promise<EstimateDetail | InvoiceDetail> =>
      kind === "estimate"
        ? documentEditorApi.getEstimate(workspaceId, documentId!)
        : documentEditorApi.getInvoice(workspaceId, documentId!),
    enabled: isEdit && Boolean(documentId),
  });

  const savedDocument = existingQuery.data;
  const savedHeader = savedDocument && ("invoice" in savedDocument ? savedDocument.invoice : savedDocument.estimate);
  const currency = savedHeader?.currency ?? workspaceCurrency;
  const exponent = savedHeader?.currency_exponent
    ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits
    ?? 2;

  // Fill the editor once from the loaded document.
  if (isEdit && !hydrated && existingQuery.data) {
    if (kind === "estimate") {
      const detail = existingQuery.data as Awaited<ReturnType<typeof documentEditorApi.getEstimate>>;
      const est = detail.estimate;
      if (est.customer_id) {
        setCustomer({ id: String(est.customer_id), name: est.customer_name });
      }
      setIssueDate(String(est.issue_date).slice(0, 10));
      setSecondDate(String(est.expiry_date).slice(0, 10));
      setUseSections(Boolean(est.use_sections));
      setCustomerView((est.customer_view as CustomerViewMode) || "full");
      if (est.deposit_type === "percent" || est.deposit_type === "amount") {
        setDepositMode(est.deposit_type);
        setDepositValue(est.deposit_value ?? "");
      }
      setNotes(est.notes ?? "");
      setTerms(est.terms ?? "");
      const mapped: EditorLineDraft[] = (detail.items ?? []).map((it, idx) => ({
        localId: `est-${it.id}-${idx}`,
        section: (it.section as DocumentSection) || "items",
        description: it.description,
        quantity: String(it.quantity ?? "1"),
        unit_price: minorToMajorInput(it.unit_price_minor, est.currency_exponent ?? exponent),
        discount_amount: it.discount_minor ? minorToMajorInput(it.discount_minor, est.currency_exponent ?? exponent) : "",
        cost: it.cost_minor != null ? minorToMajorInput(it.cost_minor, est.currency_exponent ?? exponent) : "",
        product_id: it.product_id ?? null,
        variant_id: it.variant_id ?? null,
      }));
      setLines(mapped);
      const usedSecs = Array.from(new Set(mapped.map((l) => l.section)));
      if (usedSecs.length > 0) {
        setActiveSections((prev) => Array.from(new Set([...prev, ...usedSecs])));
      }
      setHydrated(true);
    } else {
      const detail = existingQuery.data as Awaited<ReturnType<typeof documentEditorApi.getInvoice>>;
      const inv = detail.invoice;
      if (inv.customer_id) {
        setCustomer({ id: String(inv.customer_id), name: inv.customer_name });
      }
      setIssueDate(String(inv.issue_date).slice(0, 10));
      setSecondDate(String(inv.due_date).slice(0, 10));
      setCustomerView(inv.customer_view === "total_only" ? "total_only" : "full");
      if (inv.deposit_type === "percent" || inv.deposit_type === "amount") {
        setDepositMode(inv.deposit_type);
        setDepositValue(inv.deposit_value ?? "");
      }
      setNotes(inv.notes ?? "");
      setTerms(inv.terms ?? "");
      const mapped: EditorLineDraft[] = (detail.items ?? []).map((it, idx) => ({
        localId: `inv-${it.id}-${idx}`,
        section: (it.section as DocumentSection) || "items",
        description: it.description,
        quantity: String(it.quantity ?? "1"),
        unit_price: minorToMajorInput(it.unit_price_minor, inv.currency_exponent ?? exponent),
        discount_amount: it.discount_minor ? minorToMajorInput(it.discount_minor, inv.currency_exponent ?? exponent) : "",
        cost: it.cost_minor != null ? minorToMajorInput(it.cost_minor, inv.currency_exponent ?? exponent) : "",
        product_id: it.product_id ?? null,
        variant_id: it.variant_id ?? null,
      }));
      setLines(mapped);
      const usedSecs = Array.from(new Set(mapped.map((l) => l.section)));
      if (usedSecs.length > 0) {
        setActiveSections((prev) => Array.from(new Set([...prev, ...usedSecs])));
      }
      setHydrated(true);
    }
  }

  const totals = useMemo(() => computeEditorTotals(lines, exponent), [lines, exponent]);
  const fmt = (v: bigint) => formatMinorAmount(v.toString(), currency, exponent);

  const unusedSections = DOCUMENT_SECTIONS.filter((s) => !activeSections.includes(s.key));

  const openNewLine = (sec: DocumentSection) => {
    setEditingIndex(null);
    setSheetDefaultSection(sec);
    setSheetOpen(true);
  };

  const openEditLine = (index: number) => {
    setEditingIndex(index);
    setSheetDefaultSection(lines[index]?.section ?? "items");
    setSheetOpen(true);
  };

  const moveLine = (fromIndex: number, delta: -1 | 1) => {
    const toIndex = fromIndex + delta;
    if (toIndex < 0 || toIndex >= lines.length) return;
    setLines((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setEditingIndex(toIndex);
  };

  const currentTemplatePayload: DocumentTemplatePayload = useMemo(
    () => ({
      use_sections: useSections,
      customer_view: customerView,
      deposit_type: depositMode === "none" ? "" : depositMode,
      deposit_value: depositMode === "none" ? "" : depositValue,
      notes,
      terms,
      items: lines.map((l) => ({
        section: l.section,
        description: l.description,
        quantity: l.quantity,
        unit_price: l.unit_price,
        discount_amount: l.discount_amount || undefined,
        cost: l.cost || undefined,
        product_id: l.product_id ?? undefined,
        variant_id: l.variant_id ?? undefined,
      })),
    }),
    [useSections, customerView, depositMode, depositValue, notes, terms, lines],
  );

  const applyTemplate = (payload: DocumentTemplatePayload) => {
    setUseSections(Boolean(payload.use_sections));
    setCustomerView(!isQuote && payload.customer_view === "section_totals" ? "full" : payload.customer_view || "full");
    if (payload.deposit_type === "percent" || payload.deposit_type === "amount") {
      setDepositMode(payload.deposit_type);
      setDepositValue(payload.deposit_value ?? "");
    } else {
      setDepositMode("none");
      setDepositValue("");
    }
    setNotes(payload.notes ?? "");
    setTerms(payload.terms ?? "");
    const nextLines: EditorLineDraft[] = (payload.items ?? []).map((it, idx) => ({
      localId: `tpl-${Date.now()}-${idx}`,
      section: it.section || "items",
      description: it.description,
      quantity: it.quantity || "1",
      unit_price: it.unit_price || "",
      discount_amount: it.discount_amount,
      cost: it.cost || "",
      product_id: it.product_id ?? null,
      variant_id: it.variant_id ?? null,
    }));
    setLines(nextLines);
    const usedSecs = Array.from(new Set(nextLines.map((l) => l.section)));
    if (usedSecs.length > 0) {
      setActiveSections((prev) => Array.from(new Set([...prev, ...usedSecs])));
    }
  };

  const flow = useFormSteps((step) => {
    const message = step === 2
      ? !customer ? "Choose a customer first." : !issueDate || !secondDate ? "Choose both dates." : secondDate < issueDate ? "The second date must be on or after the issue date." : ""
      : step === 1 && !lines.length ? "Add at least one line item." : "";
    if (message) toast.danger(message);
    return !message;
  });

  const saveAction = useMutation({
    mutationFn: async (targetStatus: "draft" | "sent") => {
      if (!customer) throw new Error("Choose a customer first.");
      if (lines.length === 0) throw new Error("Add at least one line item.");

      const commonOptions = {
        use_sections: useSections,
        customer_view: customerView,
        ...(kind === "estimate" ? {
          deposit_type: depositMode === "none" ? "" : depositMode,
          deposit_value: depositMode === "none" ? "" : depositValue.trim(),
        } : {}),
        notes: notes.trim(),
        terms: terms.trim(),
        ...(jobIdParam > 0 ? { job_id: jobIdParam } : {}),
      };

      if (kind === "estimate") {
        const itemsPayload = lines.map((l, idx) => ({
          section: useSections ? l.section : "items",
          description: l.description,
          quantity: l.quantity || "1",
          unit_price: l.unit_price,
          discount_amount: l.discount_amount || undefined,
          cost: l.section === "customer_funded" ? "" : l.cost,
          position: idx,
          product_id: l.product_id ?? undefined,
          variant_id: l.variant_id ?? undefined,
        }));
        if (isEdit && documentId) {
          return documentEditorApi.updateDraftEstimate(workspaceId, documentId, {
            customer_id: Number(customer.id),
            customer_name: customer.name,
            issue_date: issueDate,
            expiry_date: secondDate,
            ...commonOptions,
            items: itemsPayload,
          });
        }
        return documentEditorApi.createEstimate(
          workspaceId,
          {
            customer_id: Number(customer.id),
            customer_name: customer.name,
            issue_date: issueDate,
            expiry_date: secondDate,
            currency,
            status: targetStatus === "sent" ? "sent" : "draft",
            ...commonOptions,
            items: itemsPayload,
          },
          createIdempotencyKey(),
        );
      } else {
        const itemsPayload = lines.map((l, idx) => {
          const qtyInt = Math.max(1, Math.round(Number(l.quantity || "1")));
          return {
            section: l.section === "customer_funded" ? l.section : "items",
            description: l.description,
            quantity: qtyInt,
            unit_price: l.unit_price,
            discount_amount: l.discount_amount || undefined,
            cost: l.section === "customer_funded" ? "" : l.cost,
            position: idx,
            product_id: l.product_id ?? undefined,
            variant_id: l.variant_id ?? undefined,
          };
        });
        if (isEdit && documentId) {
          return documentEditorApi.updateDraftInvoice(workspaceId, documentId, {
            customer_id: Number(customer.id),
            customer_name: customer.name,
            issue_date: issueDate,
            due_date: secondDate,
            ...commonOptions,
            items: itemsPayload,
          });
        }
        return documentEditorApi.createInvoice(
          workspaceId,
          {
            customer_id: Number(customer.id),
            customer_name: customer.name,
            issue_date: issueDate,
            due_date: secondDate,
            currency,
            status: "draft",
            document_kind: "invoice",
            defer_stock_issue: true,
            ...commonOptions,
            items: itemsPayload,
          },
          createIdempotencyKey(),
        );
      }
    },
    onSuccess: (data, targetStatus) => {
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      if (kind === "invoice" && "invoice" in data) {
        toast.success("Invoice draft saved");
        router.push(`/invoices/${data.invoice.id}${targetStatus === "sent" ? "?action=send" : ""}`);
        return;
      }
      toast.success(targetStatus === "sent" ? "Quote saved and marked sent" : "Quote saved");
      router.push(jobIdParam > 0 ? `/jobs/${jobIdParam}` : "/quotes");
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const submit = (status: "draft" | "sent") => {
    if (flow.validateAll(DOCUMENT_STEPS.length)) saveAction.mutate(status);
  };

  if (isEdit && existingQuery.isPending) {
    return <p className="py-12 text-center text-[14px] text-muted">Loading document…</p>;
  }
  if (isEdit && existingQuery.isError) {
    return (
      <Alert
        status="error"
        title="Could not load this document"
        description={existingQuery.error instanceof Error ? existingQuery.error.message : "Try again."}
      />
    );
  }

  const pageTitle = isEdit
    ? kind === "estimate"
      ? "Edit quote"
      : "Edit invoice"
    : kind === "estimate"
      ? "New quote"
      : "New invoice";

  const discount = BigInt(savedHeader?.discount_minor ?? 0);
  const delivery = BigInt(savedHeader?.delivery_fee_minor ?? 0);
  const tax = BigInt(savedHeader?.tax_amount_minor ?? 0);
  const documentTotal = totals.subtotalMinor - discount + delivery + tax;
  const previewTotal = documentTotal > BigInt(0) ? documentTotal : BigInt(0);
  const summaryRows = [
    ...(customer ? [{ label: "Customer", value: customer.name }] : []),
    ...(useSections
      ? DOCUMENT_SECTIONS.filter((sec) => lines.some((line) => line.section === sec.key)).map((sec) => ({
          label: sec.label,
          value: fmt(totals.sectionTotals[sec.key] ?? BigInt(0)),
        }))
      : [{ label: "Subtotal", value: fmt(totals.subtotalMinor) }]),
    ...(discount > BigInt(0) ? [{ label: "Discount", value: fmt(-discount) }] : []),
    ...(delivery > BigInt(0) ? [{ label: "Delivery", value: fmt(delivery) }] : []),
    ...(tax > BigInt(0) ? [{ label: "Tax", value: fmt(tax) }] : []),
  ];

  const invoiceRows: LineItem[] = lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unit_price: line.unit_price,
    discount_amount: line.discount_amount,
    product_id: line.product_id ?? undefined,
    variant_id: line.variant_id ?? undefined,
  }));
  const invoiceSummary = <SummaryPanel
    rows={[
      { label: "Customer", value: customer?.name ?? "—" },
      { label: "Issue date", value: issueDate ? formatDate(issueDate) : "—" },
      { label: "Due date", value: secondDate ? formatDate(secondDate) : "—" },
      ...summaryRows.filter(({ label }) => ["Discount", "Delivery", "Tax"].includes(label)),
    ]}
    total={{ label: "Total", value: fmt(previewTotal) }}
  />;
  const aside = (
    <div className="space-y-4">
      <SummaryPanel
        title="Summary"
        rows={summaryRows}
        total={{ label: "Total", value: fmt(previewTotal) }}
        note={
          totals.customerFundedMinor > BigInt(0)
            ? `Includes ${fmt(totals.customerFundedMinor)} in customer-funded items (not counted as your income).`
            : undefined
        }
      />

      {/* Owner-only estimated profit card */}
      <section className="rounded-2xl border border-border/70 bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-muted">Your estimated profit (only you)</span>
          {totals.hasCost ? (
            <span className="tabular text-[16px] font-bold text-foreground">
              {fmt(totals.estimatedProfitMinor)}
            </span>
          ) : null}
        </div>
        {totals.hasCost ? (
          <p className="mt-1 text-[12px] text-muted">
            Based on {fmt(totals.estimatedCostMinor)} in entered costs. Never shown to the customer.
          </p>
        ) : (
          <p className="mt-1 text-[12px] text-muted">
            Add your costs on any line to see your estimated profit here.
          </p>
        )}
      </section>

      {/* Customer view selector + live mini preview */}
      <section className="space-y-3 rounded-2xl border border-border/70 bg-surface p-4">
        <h2 className="text-sm font-semibold">Customer preview</h2>
        <CustomerViewPreview
          customerView={customerView}
          useSections={useSections}
          lines={lines}
          sectionTotals={totals.sectionTotals}
          subtotalMinor={customerView === "total_only" ? previewTotal : totals.subtotalMinor}
          currency={currency}
          exponent={exponent}
        />
      </section>
    </div>
  );

  return (
    <>
      <FormPage
        title={pageTitle}
        description={
          kind === "estimate"
            ? "Build a clear price quote with optional sections and private cost tracking."
            : "What was sold, who to bill, and when payment is due."
        }
        back={kind === "estimate" ? { href: "/quotes", label: "Quotations" } : { href: "/invoices", label: "Invoices" }}
        aside={isQuote ? aside : invoiceSummary}
        actions={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <FormStepBack href={kind === "estimate" ? "/quotes" : "/invoices"}
              onBack={flow.step > 1 ? () => flow.goTo(flow.step - 1) : undefined} disabled={saveAction.isPending} />
            {isQuote && <div className="flex flex-wrap items-center gap-2">
              <AppButton
                size="sm"
                variant="ghost"
                startContent={<FileText size={15} />}
                label="Start from template"
                onPress={() => setTemplateSheetMode("pick")}
              />
              <AppButton
                size="sm"
                variant="ghost"
                startContent={<FloppyDisk size={15} />}
                label="Save as template"
                isDisabled={lines.length === 0}
                onPress={() => setTemplateSheetMode("save")}
              />
            </div>}
            <div className="flex flex-wrap items-center gap-2">
              {flow.step < DOCUMENT_STEPS.length ? <FormStepNext onNext={() => flow.goTo(flow.step + 1)} /> : <>
                <AppButton variant="secondary" label="Save draft" isDisabled={saveAction.isPending} onPress={() => submit("draft")} />
                {(kind === "estimate" || canSendInvoice) && <AppButton
                  label={kind === "estimate" && isEdit ? "Save changes" : "Save and send"}
                  isLoading={saveAction.isPending}
                  onPress={() => submit(kind === "estimate" && isEdit ? "draft" : "sent")}
                />}
              </>}

            </div>
          </div>
        }
      >
        <StepNav steps={DOCUMENT_STEPS} current={flow.step} onStep={flow.goTo} canJump={isEdit && !saveAction.isPending} />
        {flow.step === 1 &&
        <FormSection
          title={isQuote ? "Lines" : "What was sold"}
          description={isQuote ? "Tap a line to edit its price, quantity, or private cost." : "Pick products or services, or add a custom item."}
          action={isQuote ? (
            <AppSwitch
              isSelected={useSections}
              onChange={setUseSections}
              label="Use sections"
            />
          ) : <AppButton size="sm" variant="ghost" label="Use template" onPress={() => setTemplateSheetMode("pick")} />}
        >
          {!isQuote ? (
            <LineItemsField workspaceId={workspaceId} currency={currency} exponent={exponent} context="invoice"
              items={invoiceRows}
              onAdd={(line) => setLines((current) => [...current, {
                ...line, section: "items", cost: "", localId: crypto.randomUUID(),
              }])}
              onUpdate={(index, line) => setLines((current) => current.map((existing, at) =>
                at === index ? { ...existing, ...line } : existing))}
              onRemove={(index) => setLines((current) => current.filter((_, at) => at !== index))} />
          ) : !useSections ? (
            <FlatLineItems lines={lines} currency={currency} exponent={exponent}
              onAdd={() => openNewLine("items")} onEdit={openEditLine} />
          ) : (
            <div className="space-y-4">
              {DOCUMENT_SECTIONS.filter((sec) => activeSections.includes(sec.key)).map((sec) => {
                const secLines = lines
                  .map((l, idx) => ({ line: l, index: idx }))
                  .filter(({ line }) => line.section === sec.key);
                const isCollapsed = Boolean(collapsedSections[sec.key]);
                return (
                  <div key={sec.key} className="rounded-2xl border border-border/70 bg-surface-secondary/20 p-3">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedSections((prev) => ({ ...prev, [sec.key]: !prev[sec.key] }))
                      }
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-1.5 text-[14px] font-semibold text-foreground">
                        {isCollapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
                        {sec.label}
                        <span className="text-[12px] font-normal text-muted">({secLines.length})</span>
                      </span>
                      <span className="tabular text-[13px] font-semibold text-foreground">
                        {fmt(totals.sectionTotals[sec.key] ?? BigInt(0))}
                      </span>
                    </button>
                    {sec.description ? (
                      <p className="mt-1 text-[12px] text-muted">{sec.description}</p>
                    ) : null}

                    {!isCollapsed ? (
                      <div className="mt-3 space-y-2">
                        {secLines.map(({ line, index }) => {
                          const lineTotal = editorLineTotal(line, exponent);
                          return (
                            <ListItemRow
                              key={line.localId}
                              title={line.description}
                              description={`${line.quantity || "1"} × ${formatMinorAmount(majorToMinorBigInt(line.unit_price, exponent).toString(), currency, exponent)}${line.cost ? ` · Your cost ${formatMinorAmount(majorToMinorBigInt(line.cost, exponent).toString(), currency, exponent)}` : ""}`}
                              trailing={fmt(lineTotal)}
                              onPress={() => openEditLine(index)}
                            />
                          );
                        })}
                        <ListAddRow label={sec.addLabel} onPress={() => openNewLine(sec.key)} />
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {unusedSections.length > 0 ? (
                <div className="space-y-2">
                  <AppButton
                    size="sm"
                    variant="ghost"
                    startContent={<Plus size={14} />}
                    label="Add section"
                    onPress={() => setShowAddSection((prev) => !prev)}
                  />
                  {showAddSection ? (
                    <div className="flex flex-wrap gap-2 rounded-xl border border-border/60 bg-surface p-2.5">
                      {unusedSections.map((sec) => (
                        <AppButton
                          key={sec.key}
                          size="sm"
                          variant="secondary"
                          label={sec.label}
                          onPress={() => {
                            setActiveSections((prev) => [...prev, sec.key]);
                            setShowAddSection(false);
                          }}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </FormSection>

        }

        {flow.step === 2 && <>
        {/* 1. Customer */}
        <FormSection title="Customer" description="Who is this document for?">
          <ContactPicker
            workspaceId={workspaceId}
            kind="customers"
            value={customer}
            onChange={setCustomer}
            clearable={false}
          />
        </FormSection>

        {/* 2. Dates */}
        <FormSection title="Dates" description={kind === "estimate" ? "When was this quote issued and when does it expire?" : "When is this invoice issued and due?"}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppInput label="Issue date" type="date" isRequired value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            <AppInput
              label={kind === "estimate" ? "Valid until" : "Due date"}
              type="date"
              isRequired
              value={secondDate}
              onChange={(e) => setSecondDate(e.target.value)}
            />
          </div>
        </FormSection>

        </>}

        {flow.step === 3 && <>
          {isQuote && <FormSection title="What should the customer see?">
            <ChoiceCards label="Customer view" options={CUSTOMER_VIEW_OPTIONS} value={customerView} onChange={setCustomerView} />
          </FormSection>}
        {/* 4. Notes & terms (collapsed by default) */}
        <FormSection
          title="Notes & terms"
          description="Optional message or payment instructions for the customer."
          collapsible
          defaultOpen={Boolean(notes || terms)}
        >
          <div className="space-y-3">
            <AppTextarea
              label="Notes for the customer"
              placeholder="e.g. Price covers supply and installation."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <AppTextarea
              label="Payment terms"
              placeholder="e.g. Balance due on completion."
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </div>
        </FormSection>

        {!isQuote && <FormSection title="Templates" collapsible defaultOpen={false}>
          <div className="flex flex-wrap gap-2">
            <AppButton variant="ghost" label="Save as template" onPress={() => setTemplateSheetMode("save")} />
          </div>
        </FormSection>}
        {/* 5. Deposit (quotes only) */}
        {kind === "estimate" ? (
          <FormSection
            title="Deposit request"
            description="Optional upfront deposit to start the work."
            collapsible
            defaultOpen={depositMode !== "none"}
          >
            <div className="space-y-3">
              <ChoiceCards
                options={DEPOSIT_OPTIONS}
                value={depositMode}
                onChange={(val) => {
                  setDepositMode(val);
                  if (val === "none") setDepositValue("");
                }}
              />
              {depositMode === "percent" ? (
                <AppInput
                  label="Deposit percentage (%)"
                  placeholder="e.g. 50"
                  value={depositValue}
                  onChange={(e) => setDepositValue(e.target.value)}
                />
              ) : depositMode === "amount" ? (
                <MoneyInput
                  label="Deposit amount"
                  currency={currency}
                  exponent={exponent}
                  value={depositValue}
                  onValueChange={setDepositValue}
                  placeholder="0.00"
                />
              ) : null}
            </div>
          </FormSection>
        ) : null}
        </>}
      </FormPage>

      {isQuote && <LineItemSheet
        isOpen={sheetOpen}
        onOpenChange={setSheetOpen}
        workspaceId={workspaceId}
        currency={currency}
        exponent={exponent}
        useSections={useSections}
        defaultSection={sheetDefaultSection}
        line={editingIndex !== null ? lines[editingIndex] ?? null : null}
        canMoveUp={editingIndex !== null && editingIndex > 0}
        canMoveDown={editingIndex !== null && editingIndex < lines.length - 1}
        onMoveUp={() => editingIndex !== null && moveLine(editingIndex, -1)}
        onMoveDown={() => editingIndex !== null && moveLine(editingIndex, 1)}
        onSave={(saved) => {
          if (editingIndex !== null) {
            setLines((prev) => prev.map((item, idx) => (idx === editingIndex ? saved : item)));
          } else {
            setLines((prev) => [...prev, saved]);
          }
          if (useSections && !activeSections.includes(saved.section)) {
            setActiveSections((prev) => [...prev, saved.section]);
          }
        }}
        onRemove={() => {
          if (editingIndex !== null) {
            setLines((prev) => prev.filter((_, idx) => idx !== editingIndex));
          }
        }}
      />}

      <TemplatesSheet
        isOpen={templateSheetMode !== null}
        onOpenChange={(open) => !open && setTemplateSheetMode(null)}
        mode={templateSheetMode ?? "pick"}
        workspaceId={workspaceId}
        kind={kind}
        currentPayload={currentTemplatePayload}
        onApply={applyTemplate}
      />
    </>
  );
}

export function DocumentEditorPage({
  kind,
  documentId,
}: {
  kind: "estimate" | "invoice";
  documentId?: number;
}) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => (
        <DocumentEditorContent
          key={`${workspace.workspaceId}-${kind}-${documentId ?? "new"}`}
          workspaceId={workspace.workspaceId}
          currency={workspace.currency}
          kind={kind}
          documentId={documentId}
        />
      )}
    </WorkspaceGate>
  );
}
