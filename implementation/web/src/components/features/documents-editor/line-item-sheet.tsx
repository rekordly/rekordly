"use client";

import { ArrowDown, ArrowUp, MagnifyingGlass, Trash } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DiscountInput } from "@/components/ui/discount-input";
import { discountInMinor, type DiscountValue } from "@/lib/discount";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { DOCUMENT_SECTIONS, majorToMinorBigInt, minorToMajorInput, multiplyQtyByMinor, type EditorLineDraft } from "@/lib/documents-editor";
import { financeApi, formatMinorAmount, moneyKeys } from "@/lib/money";
import type { DocumentSection } from "@/types/finance";

export interface LineItemSheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: number;
  currency: string;
  exponent?: number;
  useSections: boolean;
  wholeQuantity?: boolean;
  defaultSection: DocumentSection;
  line: EditorLineDraft | null;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onSave: (line: EditorLineDraft) => void;
  onRemove?: () => void;
}

export function LineItemSheet({
  isOpen,
  onOpenChange,
  workspaceId,
  currency,
  exponent = 2,
  useSections,
  wholeQuantity = false,
  defaultSection,
  line,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onSave,
  onRemove,
}: LineItemSheetProps) {
  const [section, setSection] = useState<DocumentSection>(defaultSection);
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [discount, setDiscount] = useState<DiscountValue>({ mode: "fixed", amount: "" });
  const [cost, setCost] = useState("");
  const [productId, setProductId] = useState<number | null>(null);
  const [variantId, setVariantId] = useState<number | null>(null);
  const [productQuery, setProductQuery] = useState("");
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  const products = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "catalogue-items-editor"],
    queryFn: () => financeApi.listCatalogueItems(workspaceId),
    enabled: isOpen && showProductSearch,
  });

  // Reset the fields each time the sheet opens for a line (or a new line).
  const openedFor = isOpen ? (line ?? defaultSection) : null;
  const [resetFor, setResetFor] = useState<typeof openedFor>(null);
  if (openedFor !== resetFor) {
    setResetFor(openedFor);
    setSection(line?.section ?? defaultSection);
    setDescription(line?.description ?? "");
    setQuantity(line?.quantity ?? "1");
    setUnitPrice(line?.unit_price ?? "");
    setDiscount({ mode: "fixed", amount: line?.discount_amount ?? "" });
    setCost(line?.cost ?? "");
    setProductId(line?.product_id ?? null);
    setVariantId(line?.variant_id ?? null);
    setProductQuery("");
    setShowProductSearch(false);
    setError("");
    setConfirmRemove(false);
  }

  const filteredProducts = (products.data ?? [])
    .filter((item) => item.status === "active")
    .filter((item) => {
      const q = productQuery.trim().toLowerCase();
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || (item.sku ?? "").toLowerCase().includes(q);
    })
    .slice(0, 8);

  const baseMinor = multiplyQtyByMinor(quantity || "1", majorToMinorBigInt(unitPrice, exponent));
  const discountMinor = discountInMinor(discount, baseMinor, exponent);

  const handleSave = () => {
    const desc = description.trim();
    if (!desc) {
      setError("Describe this item or work.");
      return;
    }
    const qty = quantity.trim() || "1";
    if (!/^\d+(\.\d+)?$/.test(qty) || qty === "0") {
      setError("Quantity must be greater than zero.");
      return;
    }
    if (wholeQuantity && !/^\d+$/.test(qty)) {
      setError("Enter a whole quantity for an invoice item.");
      return;
    }
    if (discountMinor > baseMinor) {
      setError("Discount cannot exceed the line total.");
      return;
    }
    if (!unitPrice.trim()) {
      setError("Enter a price for this line.");
      return;
    }
    onSave({
      localId: line?.localId ?? `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      section: useSections ? section : "items",
      description: desc,
      quantity: qty,
      unit_price: unitPrice.trim(),
      discount_amount: discount.amount ? minorToMajorInput(discountMinor.toString(), exponent) : undefined,
      cost: section === "customer_funded" ? "" : cost.trim(),
      product_id: productId,
      variant_id: variantId,
    });
    onOpenChange(false);
  };

  return (
    <>
      <SideSheet
        isOpen={isOpen}
        onClose={() => onOpenChange(false)}
        title={line ? "Edit line" : "Add line"}
        description="Pick a product from your catalogue or type a custom line."
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {line && onMoveUp ? (
                <AppButton
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label="Move line up"
                  isDisabled={!canMoveUp}
                  onPress={onMoveUp}
                >
                  <ArrowUp size={16} />
                </AppButton>
              ) : null}
              {line && onMoveDown ? (
                <AppButton
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label="Move line down"
                  isDisabled={!canMoveDown}
                  onPress={onMoveDown}
                >
                  <ArrowDown size={16} />
                </AppButton>
              ) : null}
              {line && onRemove ? (
                <AppButton
                  size="sm"
                  variant="danger-soft"
                  startContent={<Trash size={15} />}
                  label="Remove"
                  onPress={() => setConfirmRemove(true)}
                />
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <AppButton variant="ghost" label="Cancel" onPress={() => onOpenChange(false)} />
              <AppButton variant="primary" label="Save line" onPress={handleSave} />
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {useSections ? (
            <AppSelect
              label="Section"
              options={DOCUMENT_SECTIONS.map((item) => ({ key: item.key, label: item.label }))}
              selectedKey={section}
              onSelectionChange={(key) => setSection(key as DocumentSection)}
            />
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-foreground">Item or service</span>
              <button
                type="button"
                onClick={() => setShowProductSearch((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
              >
                <MagnifyingGlass size={13} />
                {showProductSearch ? "Hide catalogue" : "Pick from catalogue"}
              </button>
            </div>
            {showProductSearch ? (
              <div className="space-y-2 rounded-2xl border border-border/70 bg-surface-secondary/40 p-3">
                <AppInput
                  placeholder="Search your products or services"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                />
                {products.isPending ? (
                  <p className="text-[12px] text-muted">Loading catalogue…</p>
                ) : filteredProducts.length === 0 ? (
                  <p className="text-[12px] text-muted">No matching items. Type a custom description below.</p>
                ) : (
                  <div className="max-h-44 divide-y divide-border/40 overflow-y-auto">
                    {filteredProducts.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setDescription(item.name);
                          setUnitPrice(minorToMajorInput(item.selling_price_minor, item.currency_exponent || exponent));
                          setProductId(item.id);
                          setVariantId(item.default_variant_id || null);
                          setShowProductSearch(false);
                          setError("");
                        }}
                        className="flex w-full items-center justify-between gap-2 py-2 text-left text-[13px] hover:text-primary"
                      >
                        <span className="truncate font-medium text-foreground">{item.name}</span>
                        <span className="shrink-0 tabular text-[12px] text-muted">
                          {formatMinorAmount(item.selling_price_minor, item.currency || currency, item.currency_exponent || exponent)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <AppInput
              label="Description"
              isRequired
              placeholder="e.g. 2.5mm copper cable, Plastering labour"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setError("");
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppInput
              label="Quantity"
              isRequired
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                setError("");
              }}
              placeholder="1"
            />
            <MoneyInput
              label="Price each"
              isRequired
              currency={currency}
              exponent={exponent}
              value={unitPrice}
              onValueChange={(v) => {
                setUnitPrice(v);
                setError("");
              }}
              placeholder="0.00"
            />
          </div>

          {section !== "customer_funded" ? (
            <MoneyInput
              label="Your cost (only you see this)"
              description="Optional. Used to estimate your profit. Never shown to the customer or posted to your books."
              currency={currency}
              exponent={exponent}
              value={cost}
              onValueChange={setCost}
              placeholder="0.00"
            />
          ) : (
            <p className="rounded-xl bg-surface-secondary/50 px-3 py-2 text-[12px] text-muted">
              Customer-funded items are pass-through money held for the customer and are not counted as your income.
            </p>
          )}

          <DiscountInput label="Line discount" currency={currency} exponent={exponent}
            baseMinor={baseMinor} value={discount} onValueChange={(value) => { setDiscount(value); setError(""); }} />
          {error ? <p className="text-[12px] font-medium text-danger">{error}</p> : null}
        </div>
      </SideSheet>

      <ConfirmDialog
        isOpen={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove this line?"
        description={`"${description || "This line"}" will be removed from this document.`}
        confirmLabel="Remove line"
        onConfirm={() => {
          setConfirmRemove(false);
          onRemove?.();
          onOpenChange(false);
        }}
      />
    </>
  );
}
