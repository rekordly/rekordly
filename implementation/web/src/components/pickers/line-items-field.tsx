"use client";

// Product lines for invoices, quotations, sales, purchases and expenses: the ONE item picker.
// Items show as compact rows. "Add item" opens a drawer that lists your products;
// choosing a product, adding a new item, or editing a row all use ONE item form.
// A new item can also be saved to the product list from that same form.
// A line keeps the product it came from, so stock products move stock when the record is saved.

import { ArrowDown, ArrowUp, Minus, PencilSimple, Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState, type ComponentProps } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";

import { AppSwitch } from "@/components/ui/app-switch";
import { Segmented } from "@/components/ui/page";
import { PickerDrawer, type PickerItem } from "@/components/ui/form-kit";
import { DiscountInput } from "@/components/ui/discount-input";
import { discountInMinor, type DiscountValue } from "@/lib/discount";
import { MoneyInput } from "@/components/ui/money-input";
import { createIdempotencyKey } from "@/lib/utils";
import { financeApi, formatMinorAmount } from "@/lib/money";
import { productKeys, productsApi } from "@/lib/products";
import type { Product } from "@/types/products";
import type { ProductVariant } from "@/types/finance";

export interface LineItem {
  description: string;
  quantity: string;
  unit_price: string;
  discount_amount?: string;
  /** The product this line sells or buys, when it came from (or was saved to) your products. */
  product_id?: number;
  variant_id?: number;
  /** True when that product counts stock. */
  tracks_stock?: boolean;
  /** Quotations: the section the line belongs to (materials, workmanship…). */
  section?: string;
  /** Quotations: your private cost for this line, used for estimated profit. */
  cost?: string;
}

export interface LineSection {
  key: string;
  label: string;
  /** Label for the add link under this section, e.g. "Add material". */
  addLabel?: string;
}

/** Where the lines are used: changes the wording and which price is suggested. */
export type LineItemsContext = "invoice" | "sale" | "purchase" | "quote";

const EXPONENT = 2;

const WORDS: Record<LineItemsContext, { add: string; price: string; placeholder: string }> = {
  invoice: { add: "Add to invoice", price: "Unit price", placeholder: "What you are billing for" },
  sale: { add: "Add to sale", price: "Unit price", placeholder: "What you sold" },
  purchase: { add: "Add to purchase", price: "Cost per unit", placeholder: "What you bought" },
  quote: { add: "Add to quote", price: "Price each", placeholder: "e.g. 2.5mm cable, plastering labour" },
};

/** Major decimal string → minor units as bigint, never via floating point. */
export function toMinor(major?: string, exponent = EXPONENT): bigint {
  const clean = (major ?? "").replace(/,/g, "").trim();
  if (!/^\d*\.?\d*$/.test(clean) || clean === "" || clean === ".") return BigInt(0);
  const [whole = "0", fraction = ""] = clean.split(".");
  return BigInt(whole || "0") * BigInt(10 ** exponent) + BigInt((fraction + "0".repeat(exponent)).slice(0, exponent));
}

function minorToMajor(minor: string | number, exponent: number): string {
  const value = BigInt(minor);
  const base = BigInt(10 ** exponent);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(exponent, "0");
  return exponent > 0 ? `${whole}.${fraction}` : `${whole}`;
}

/** quantity × minor price, rounding half up; quantity may have decimals ("2.5"). */
function timesQuantity(quantity: string, minor: bigint): bigint {
  const clean = quantity.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) return BigInt(0);
  const [whole, fraction = ""] = clean.split(".");
  const scale = BigInt(10) ** BigInt(fraction.length);
  return (BigInt(`${whole}${fraction}`) * minor + scale / BigInt(2)) / scale;
}

/** quantity × price − discount, in minor units. */
export function lineTotal(line: LineItem, exponent = EXPONENT): bigint {
  const gross = timesQuantity(line.quantity, toMinor(line.unit_price, exponent));
  const net = gross - toMinor(line.discount_amount, exponent);
  return net > BigInt(0) ? net : BigInt(0);
}

/** "12.0000" → "12" */
export function stockNumber(quantity?: string): string {
  const value = Number(quantity ?? "0");
  return Number.isFinite(value) ? String(Math.round(value * 10000) / 10000) : "0";
}

function unitWord(unit: string) {
  return unit.replace(/ \(.*\)/, "").toLowerCase() || "pc";
}

/* -------------------------------------------------------------------------- */
/* The one item form                                                           */
/* -------------------------------------------------------------------------- */

function ItemForm({
  workspaceId,
  currency,
  context,
  exponent,
  initial,
  product,
  variant,
  isEditing,
  onSave,
  onCancel,
  sections,
  withCost = false,
  costHiddenFor = [],
  decimalQuantity = false,
}: {
  workspaceId: number;
  currency: string;
  context: LineItemsContext;
  exponent: number;
  initial: LineItem;
  product?: Product;
  variant?: ProductVariant;
  isEditing: boolean;
  onSave: (line: LineItem) => void;
  onCancel: () => void;
  sections?: LineSection[];
  withCost?: boolean;
  costHiddenFor?: string[];
  decimalQuantity?: boolean;
}) {
  const words = WORDS[context];
  const [line, setLine] = useState<LineItem>(initial);
  const [discount, setDiscount] = useState<DiscountValue>({ mode: "fixed", amount: initial.discount_amount ?? "" });
  const [showDiscount, setShowDiscount] = useState(Boolean(initial.discount_amount));
  const [discountEditing, setDiscountEditing] = useState(false);
  const [saveToProducts, setSaveToProducts] = useState(false);
  const [kind, setKind] = useState<"non_stock" | "service">("non_stock");
  const [errors, setErrors] = useState<{ description?: string; price?: string; quantity?: string; discount?: string; save?: string }>({});
  const [saving, setSaving] = useState(false);
  const show = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const quantity = Number(/^\d+(\.\d+)?$/.test(line.quantity) ? line.quantity : "0");
  const grossMinor = timesQuantity(line.quantity, toMinor(line.unit_price, exponent));
  const showCost = withCost && !costHiddenFor.includes(line.section ?? "");
  const discountMinor = discountInMinor(discount, grossMinor, exponent);
  const canSaveToProducts = !line.product_id && !isEditing;
  const stockQuantity = variant?.quantity_on_hand ?? product?.quantity_on_hand;
  const inStock = product?.kind === "stock_tracked" ? Number(stockQuantity) : null;
  const short = context !== "purchase" && inStock !== null && quantity > inStock;

  const step = (delta: number) => setLine({ ...line, quantity: String(Math.max(1, quantity + delta)) });

  const submit = async () => {
    const next: typeof errors = {};
    if (!line.description.trim()) next.description = "Name this item";
    if (decimalQuantity ? !/^\d{1,6}(\.\d{1,3})?$/.test(line.quantity) || quantity <= 0 : !/^[1-9]\d{0,5}$/.test(line.quantity)) {
      next.quantity = decimalQuantity ? "Enter a quantity above zero" : "Enter a whole quantity";
    }
    if (!line.unit_price.trim() || (context !== "invoice" && toMinor(line.unit_price, exponent) <= BigInt(0))) next.price = "Enter a price";
    if (discountMinor > grossMinor) next.discount = "Discount cannot exceed the item total";
    setErrors(next);
    if (Object.keys(next).length) return;

    let productId = line.product_id;
    if (canSaveToProducts && saveToProducts) {
      setSaving(true);
      try {
        const price = line.unit_price.replace(/,/g, "");
        const result = (await financeApi.createCatalogueItem(
          workspaceId,
          { name: line.description.trim(), kind, status: "active", selling_price: price, currency },
          createIdempotencyKey("catalogue"),
        )) as { item?: { id?: number } } | undefined;
        productId = result?.item?.id;
      } catch (cause) {
        setSaving(false);
        setErrors({ save: cause instanceof Error ? cause.message : "Could not save to your products" });
        return;
      }
    }
    onSave({
      ...line,
      description: line.description.trim(),
      product_id: productId,
      discount_amount: discount.amount ? minorToMajor(discountMinor.toString(), exponent) : "",
      cost: showCost ? (line.cost ?? "").trim() : "",
    });
  };

  const unitMinor = toMinor(line.unit_price, exponent);
  const totalMinor = lineTotal(line, exponent);
  const costMinor = showCost ? timesQuantity(line.quantity, toMinor(line.cost, exponent)) : BigInt(0);
  const profitMinor = totalMinor - costMinor;
  const catalogue = variant ?? product;
  const cataloguePrice = catalogue ? (context === "purchase" ? catalogue.cost_price_minor : catalogue.selling_price_minor) : null;
  const stockText = inStock !== null
    ? context === "purchase"
      ? `${stockNumber(stockQuantity)} in stock · adds ${quantity || 0}`
      : short
        ? `Only ${stockNumber(stockQuantity)} left`
        : `${stockNumber(stockQuantity)} ${unitWord(product?.unit_name ?? "")} in stock`
    : null;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-5 pb-4">
        {catalogue ? (
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-[14px] font-bold text-primary-soft-foreground">
              {(line.description || product?.name || "?").slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{variant ? `${product?.name} · ${variant.name}` : product?.name}</span>
              {stockText ? (
                <span className={`flex items-center gap-1 text-[12px] ${short ? "font-medium text-danger" : "text-muted"}`}>
                  {short ? <WarningCircle size={13} weight="fill" aria-hidden="true" /> : null}
                  {stockText}
                </span>
              ) : null}
            </span>
            {cataloguePrice ? (
              <span className="shrink-0 text-right">
                <span className="block text-[15px] font-bold tabular">{show(BigInt(cataloguePrice))}</span>
                <span className="block text-[11px] text-muted">{context === "purchase" ? "usual cost" : "list price"}</span>
              </span>
            ) : null}
          </div>
        ) : null}

        {sections && sections.length > 1 ? (
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Section</p>
            <div className="flex flex-wrap gap-2">
              {sections.map((section) => {
                const active = (line.section ?? sections[0].key) === section.key;
                return (
                  <button key={section.key} type="button" onClick={() => setLine({ ...line, section: section.key })}
                    className={`h-9 cursor-pointer rounded-full border px-3.5 text-[13px] font-medium transition-colors ${active ? "border-primary bg-primary-soft text-primary-soft-foreground" : "border-border text-muted hover:text-foreground"}`}>
                    {section.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <AppInput
          label="Item"
          isRequired
          autoFocus={!product}
          placeholder={words.placeholder}
          value={line.description}
          onChange={(event) => setLine({ ...line, description: event.target.value })}
          errorMessage={errors.description}
        />

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Quantity</p>
            <div data-invalid={errors.quantity ? true : undefined} className="field-shell flex h-11 items-center justify-between">
              <button type="button" aria-label="Decrease quantity" onClick={() => step(-1)} className="grid h-full w-10 cursor-pointer place-items-center text-muted transition-colors hover:text-foreground">
                <Minus size={14} weight="bold" aria-hidden="true" />
              </button>
              <input
                aria-label="Quantity"
                inputMode={decimalQuantity ? "decimal" : "numeric"}
                value={line.quantity}
                onChange={(event) => setLine({ ...line, quantity: decimalQuantity ? event.target.value.replace(/[^\d.]/g, "").slice(0, 10) : event.target.value.replace(/\D/g, "").slice(0, 6) })}
                className="w-full min-w-0 bg-transparent text-center text-[15px] font-semibold tabular outline-none"
              />
              <button type="button" aria-label="Increase quantity" onClick={() => step(1)} className="grid h-full w-10 cursor-pointer place-items-center text-muted transition-colors hover:text-foreground">
                <Plus size={14} weight="bold" aria-hidden="true" />
              </button>
            </div>
            {errors.quantity ? <p className="animate-fade-up text-[12px] font-medium text-danger">{errors.quantity}</p> : null}
          </div>
          <MoneyInput
            label={words.price}
            isRequired
            currency={currency}
            exponent={exponent}
            placeholder="0.00"
            value={line.unit_price}
            onValueChange={(value) => setLine({ ...line, unit_price: value })}
            errorMessage={errors.price}
          />
        </div>

        {showCost || context !== "purchase" ? (
          <div className="grid grid-cols-2 gap-3">
            {showCost ? (
              <MoneyInput
                label="Your cost each"
                currency={currency}
                exponent={exponent}
                placeholder="Only you see this"
                value={line.cost ?? ""}
                onValueChange={(value) => setLine({ ...line, cost: value })}
              />
            ) : null}
            {context !== "purchase" ? (
              discountEditing ? (
                <div className={`animate-fade-up space-y-2 ${showCost ? "col-span-2" : "col-span-2"}`}>
                  <DiscountInput
                    label="Discount"
                    autoFocus
                    currency={currency}
                    exponent={exponent}
                    baseMinor={grossMinor}
                    placeholder="0.00"
                    value={discount}
                    onValueChange={(value) => { setDiscount(value); setErrors((current) => ({ ...current, discount: undefined })); }}
                    errorMessage={errors.discount}
                  />
                  <div className="flex gap-2">
                    <AppButton size="sm" variant="danger-soft" label="Remove" onPress={() => { setDiscount({ mode: "fixed", amount: "" }); setShowDiscount(false); setDiscountEditing(false); }} />
                    <AppButton size="sm" label="Done" isDisabled={discountMinor > grossMinor} onPress={() => { setDiscountEditing(false); setShowDiscount(discountMinor > BigInt(0)); }} />
                  </div>
                </div>
              ) : showDiscount && discountMinor > BigInt(0) ? (
                <div className={`flex items-end ${showCost ? "" : "col-span-2"}`}>
                  <div className="flex h-11 w-full items-center justify-between gap-2 rounded-xl bg-surface-secondary px-3 text-[13px]">
                    <span className="font-medium">Discount <span className="tabular">−{show(discountMinor)}</span></span>
                    <button type="button" onClick={() => setDiscountEditing(true)} className="cursor-pointer font-semibold text-primary hover:underline">Edit</button>
                  </div>
                </div>
              ) : (
                <div className={`flex items-end ${showCost ? "" : "col-span-2"}`}>
                  <button type="button" onClick={() => { setShowDiscount(true); setDiscountEditing(true); }} className="h-11 cursor-pointer text-[13px] font-semibold text-primary hover:underline">
                    + Add discount
                  </button>
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {canSaveToProducts ? (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <AppSwitch isSelected={saveToProducts} onChange={setSaveToProducts} label="Save to my products" />
            {saveToProducts ? (
              <Segmented
                aria-label="Product or service"
                size="sm"
                options={[{ key: "non_stock", label: "Product" }, { key: "service", label: "Service" }]}
                value={kind}
                onChange={setKind}
              />
            ) : null}
            {errors.save ? <p className="animate-fade-up text-[12px] font-medium text-danger">{errors.save}</p> : null}
          </div>
        ) : null}
      </div>

      <div className="sticky bottom-0 -mx-5 -mb-5 mt-auto border-t border-border bg-overlay px-5 pt-4 pb-5">
        <dl className="space-y-1.5 text-[13px]">
          <div className="flex justify-between gap-3 text-muted">
            <dt className="tabular">{line.quantity || 0} × {show(unitMinor)}</dt>
            <dd className="tabular">{show(grossMinor)}</dd>
          </div>
          {discountMinor > BigInt(0) ? (
            <div className="flex justify-between gap-3 text-muted"><dt>Discount</dt><dd className="tabular">−{show(discountMinor)}</dd></div>
          ) : null}
          {showCost && costMinor > BigInt(0) ? <>
            <div className="flex justify-between gap-3 text-muted"><dt>Your cost</dt><dd className="tabular">{show(costMinor)}</dd></div>
            <div className={`flex justify-between gap-3 font-medium ${profitMinor < BigInt(0) ? "text-danger" : "text-success"}`}>
              <dt>Profit on this line</dt><dd className="tabular">{show(profitMinor)}</dd>
            </div>
          </> : null}
        </dl>
        <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-separator pt-3">
          <span className="text-[14px] font-semibold">Line total</span>
          <span key={totalMinor.toString()} className="animate-fade-up text-[22px] font-bold tracking-[-0.02em] tabular">{show(totalMinor)}</span>
        </div>
        <div className="mt-4 flex gap-2">
          <AppButton variant="ghost" label="Back" className="flex-1" onPress={onCancel} />
          <AppButton label={isEditing ? "Update item" : words.add} className="flex-[2]" isLoading={saving} onPress={() => void submit()} />
        </div>
      </div>
    </div>
  );
}

function VariantLineForm(props: ComponentProps<typeof ItemForm> & { product: Product }) {
  const variants = useQuery({
    queryKey: ["product-variants", props.workspaceId, props.product.id],
    queryFn: () => financeApi.listProductVariants(props.workspaceId, props.product.id),
  });
  const [chosen, setChosen] = useState<number | undefined>(props.initial.variant_id);
  if (variants.isPending) return <p className="p-4 text-[13px] text-muted">Loading variants…</p>;
  if (variants.isError) return <p className="p-4 text-[13px] text-danger">Variants could not be loaded. Try again.</p>;
  const choices = variants.data.filter((variant) => variant.is_active && !variant.is_default);
  if (!choices.length) return <ItemForm {...props} />;
  const selected = choices.find((variant) => variant.id === chosen);
  if (!selected) {
    return <div className="space-y-3">
      <p className="text-[14px] font-semibold">Which one?</p>
      <div className="space-y-2">
        {choices.map((variant) => <button key={variant.id} type="button" onClick={() => setChosen(variant.id)}
          className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-border p-3 text-left hover:bg-surface-secondary">
          <span><span className="block text-[14px] font-semibold">{variant.name}</span><span className="text-[12px] text-muted">{stockNumber(variant.quantity_on_hand)} in stock</span></span>
          <span className="text-[13px] font-semibold tabular">{formatMinorAmount(props.context === "purchase" ? variant.cost_price_minor : variant.selling_price_minor, variant.currency, variant.currency_exponent)}</span>
        </button>)}
      </div>
      <AppButton variant="ghost" label="Back" onPress={props.onCancel} />
    </div>;
  }
  const price = props.context === "purchase" ? selected.cost_price_minor : selected.selling_price_minor;
  const alreadySelected = props.initial.variant_id === selected.id;
  return <ItemForm key={selected.id} {...props} variant={selected}
    initial={{ ...props.initial, variant_id: selected.id, description: alreadySelected ? props.initial.description : `${props.product.name} · ${selected.name}`,
      unit_price: alreadySelected ? props.initial.unit_price : minorToMajor(price, selected.currency_exponent) }}
    onCancel={() => setChosen(undefined)} />;
}

/* -------------------------------------------------------------------------- */
/* Rows + drawer                                                               */
/* -------------------------------------------------------------------------- */

export function LineItemsEditor({
  workspaceId,
  currency,
  items,
  onAdd,
  onUpdate,
  onRemove,
  error,
  context = "invoice",
  exponent = EXPONENT,
  sections,
  withCost = false,
  costHiddenFor = [],
  decimalQuantity = false,
  onMove,
}: {
  workspaceId: number;
  currency: string;
  items: LineItem[];
  onAdd: (line: LineItem) => void;
  onUpdate: (index: number, line: LineItem) => void;
  onRemove: (index: number) => void;
  error?: string;
  context?: LineItemsContext;
  exponent?: number;
  /** Quotations: group lines under these sections; the item form gets a section picker. */
  sections?: LineSection[];
  /** Quotations: show a private "Your cost" field on each line. */
  withCost?: boolean;
  /** Sections where "Your cost" doesn't apply (e.g. customer-funded items). */
  costHiddenFor?: string[];
  /** Allow quantities like 2.5 (metres, hours). */
  decimalQuantity?: boolean;
  /** Show move up/down on each row. */
  onMove?: (index: number, delta: -1 | 1) => void;
}) {
  const filter = { status: "active" };
  const catalogue = useQuery({
    queryKey: productKeys.list(workspaceId, filter),
    queryFn: () => productsApi.list(workspaceId, filter),
  });
  const [drawer, setDrawer] = useState<{ key: number; editIndex?: number; section?: string } | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const show = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const subtotal = items.reduce((sum, line) => sum + lineTotal(line, exponent), BigInt(0));

  const products: Product[] = catalogue.data ?? [];
  const priceOf = (product: Product) => (context === "purchase" && BigInt(product.cost_price_minor) > BigInt(0) ? product.cost_price_minor : product.selling_price_minor);
  const pickerItems: PickerItem[] = products.map((product) => ({
    id: `cat-${product.id}`,
    label: product.name,
    description:
      product.kind === "service"
        ? "Service"
        : product.kind === "stock_tracked"
          ? `${stockNumber(product.quantity_on_hand)} ${unitWord(product.unit_name)} in stock`
          : unitWord(product.unit_name),
    meta: formatMinorAmount(priceOf(product), product.currency, product.currency_exponent),
  }));

  // A fresh key each time, so the drawer always opens on its first view.
  const open = (editIndex?: number, section?: string) => {
    setOpenCount(openCount + 1);
    setDrawer({ key: openCount + 1, editIndex, section });
  };
  const formExtras = { sections, withCost, costHiddenFor, decimalQuantity };
  const defaultSection = drawer?.section ?? sections?.[0]?.key;

  const row = (line: LineItem, index: number) => (
    <li key={`${line.description}-${index}`} className="animate-fade-up flex items-center gap-3 bg-surface px-3.5 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-secondary text-[12px] font-bold tabular">{index + 1}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-[14px] font-semibold">
          {line.description}
          {line.tracks_stock ? <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-soft-foreground">Stock</span> : null}
        </span>
        <span className="block text-[12px] text-muted tabular">
          {line.quantity} × {show(toMinor(line.unit_price, exponent))}
          {toMinor(line.discount_amount, exponent) > BigInt(0) ? ` − ${show(toMinor(line.discount_amount, exponent))}` : ""}
          {toMinor(line.cost, exponent) > BigInt(0) ? ` · Your cost ${show(toMinor(line.cost, exponent))}` : ""}
        </span>
      </span>
      <span className="shrink-0 text-[14px] font-bold tabular">{show(lineTotal(line, exponent))}</span>
      {onMove ? (
        <span className="hidden shrink-0 sm:flex">
          <button type="button" aria-label={`Move ${line.description} up`} disabled={index === 0} onClick={() => onMove(index, -1)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30">
            <ArrowUp size={15} aria-hidden="true" />
          </button>
          <button type="button" aria-label={`Move ${line.description} down`} disabled={index === items.length - 1} onClick={() => onMove(index, 1)} className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30">
            <ArrowDown size={15} aria-hidden="true" />
          </button>
        </span>
      ) : null}
      <button type="button" aria-label={`Edit ${line.description}`} onClick={() => open(index)} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground">
        <PencilSimple size={15} aria-hidden="true" />
      </button>
      <button type="button" aria-label={`Remove ${line.description}`} onClick={() => onRemove(index)} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-danger/10 hover:text-danger">
        <Trash size={15} aria-hidden="true" />
      </button>
    </li>
  );
  const editing = drawer?.editIndex !== undefined ? items[drawer.editIndex] : undefined;

  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <button
          type="button"
          onClick={() => open()}
          data-invalid={error ? true : undefined}
          style={{ borderStyle: "dashed" }}
          className="field-shell flex w-full cursor-pointer flex-col items-center gap-2 px-4 py-8 text-center"
        >
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-white">
            <Plus size={18} weight="bold" aria-hidden="true" />
          </span>
          <span className="text-[14px] font-semibold">Add your first item</span>
          <span className="text-[12px] text-muted">Pick from your products or type a new one.</span>
        </button>
      ) : (
        sections && sections.length > 1 ? (
          <div className="space-y-4">
            {sections.map((section) => {
              const rows = items.map((line, index) => ({ line, index })).filter(({ line }) => (line.section ?? sections[0].key) === section.key);
              const sectionTotal = rows.reduce((sum, { line }) => sum + lineTotal(line, exponent), BigInt(0));
              return (
                <div key={section.key} className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[13px] font-semibold">{section.label} <span className="font-normal text-muted">· {rows.length}</span></p>
                    <p className="text-[13px] font-semibold tabular">{show(sectionTotal)}</p>
                  </div>
                  {rows.length ? (
                    <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">{rows.map(({ line, index }) => row(line, index))}</ul>
                  ) : null}
                  <button type="button" onClick={() => open(undefined, section.key)} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-primary hover:underline">
                    <Plus size={13} weight="bold" aria-hidden="true" />
                    {section.addLabel ?? `Add to ${section.label.toLowerCase()}`}
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">{items.map((line, index) => row(line, index))}</ul>
        )
      )}

      {error ? <p className="animate-fade-up text-[12px] font-medium text-danger">{error}</p> : null}

      {items.length > 0 ? (
        <div className="flex items-center justify-between gap-3">
          <AppButton variant="tertiary" size="sm" startContent={<Plus weight="bold" />} label="Add item" onPress={() => open()} />
          <p className="text-[13px] text-muted">
            Subtotal <span key={subtotal.toString()} className="animate-fade-up ml-1 text-[15px] font-bold text-foreground tabular">{show(subtotal)}</span>
          </p>
        </div>
      ) : null}

      {drawer ? (
        <PickerDrawer
          key={drawer.key}
          isOpen
          onOpenChange={(isOpen) => !isOpen && setDrawer(null)}
          title="Add an item"
          items={pickerItems}
          isLoading={catalogue.isPending}
          onSelect={() => undefined}
          searchPlaceholder="Search your products"
          emptyText="No products yet. Add a new item above, and save it to your products for next time."
          createLabel="New item"
          editOnSelect
          formTitle={editing ? "Edit item" : undefined}
          startInForm={editing ? { item: { id: `line-${drawer.editIndex}`, label: editing.description } } : undefined}
          renderCreate={({ initialName, item, done, cancel }) => {
            const picked = item?.id.startsWith("cat-") ? products.find((candidate) => `cat-${candidate.id}` === item.id) : undefined;
            const product = picked ?? (editing?.product_id ? products.find((candidate) => candidate.id === editing.product_id) : undefined);
            const base: LineItem = editing
              ? editing
              : picked
                ? {
                    description: picked.name,
                    quantity: "1",
                    unit_price: minorToMajor(priceOf(picked), picked.currency_exponent),
                    discount_amount: "",
                    product_id: picked.id,
                    tracks_stock: picked.kind === "stock_tracked",
                  }
                : { description: initialName, quantity: "1", unit_price: "", discount_amount: "" };
            const initial: LineItem = !editing && sections ? { ...base, section: defaultSection } : base;
            return (
              product ? <VariantLineForm
                {...formExtras}
                workspaceId={workspaceId}
                currency={currency}
                context={context}
                exponent={exponent}
                initial={initial}
                product={product}
                isEditing={Boolean(editing)}
                onCancel={editing ? () => setDrawer(null) : cancel}
                onSave={(line) => {
                  if (editing && drawer.editIndex !== undefined) onUpdate(drawer.editIndex, line);
                  else onAdd(line);
                  if (!picked && !editing) void catalogue.refetch();
                  done({ id: "done", label: line.description });
                }}
              /> : <ItemForm
                {...formExtras}
                workspaceId={workspaceId} currency={currency} context={context} exponent={exponent} initial={initial}
                isEditing={Boolean(editing)} onCancel={editing ? () => setDrawer(null) : cancel}
                onSave={(line) => {
                  if (editing && drawer.editIndex !== undefined) onUpdate(drawer.editIndex, line);
                  else onAdd(line);
                  if (!editing) void catalogue.refetch();
                  done({ id: "done", label: line.description });
                }} />
            );
          }}
        />
      ) : null}
    </div>
  );
}

/** Alias with the pickers naming. */
export { LineItemsEditor as LineItemsField };
