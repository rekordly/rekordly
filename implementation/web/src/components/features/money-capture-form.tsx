"use client";

import { minorToMajorString } from "@/lib/charge-math";
import { PaymentFields } from "@/components/ui/payment-fields";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, ArrowsLeftRight, Minus, Money, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Fragment, useId, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppTextarea } from "@/components/ui/app-textarea";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { CategoryFields, resolveCategoryEntry } from "@/components/features/finance/category-fields";
import { chargesForSubmit, PaymentChargesField, type FormCharge } from "@/components/features/payment-charges-field";
import { ContactPicker } from "@/components/pickers/contact-picker";
import { lineTotal, toMinor } from "@/components/pickers/line-items-field";
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { Segmented } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatDraftAmount, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { moneyCaptureSchema, type MoneyCaptureValues } from "@/lib/schemas/money.schemas";
import { submitOrQueue } from "@/lib/offline-submit";
import { createIdempotencyKey } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MoneyCategory } from "@/types/finance";

import { useJobCost } from "./jobs/job-cost-field";

const DIRECTION_OPTIONS = [
  { key: "money_in", label: "Income" },
  { key: "money_out", label: "Expense" },
  { key: "transfer", label: "Transfer" },
] as const;

interface NonStockItem {
  id: string;
  item_name: string;
  quantity: string;
  unit_rate: string;
}

function itemTotalMinor(item: Pick<NonStockItem, "item_name" | "quantity" | "unit_rate">, exponent: number): bigint {
  return lineTotal(
    {
      description: item.item_name,
      quantity: item.quantity,
      unit_price: item.unit_rate,
    },
    exponent,
  );
}

function computeItemsTotalMajor(rows: NonStockItem[], exponent: number): string {
  const totalMinor = rows.reduce((sum, row) => sum + itemTotalMinor(row, exponent), BigInt(0));
  return totalMinor > BigInt(0) ? minorToMajorString(totalMinor, exponent) : "";
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/* -------------------------------------------------------------------------- */
/* Non-stock item drawer form (matches LineItemsField ItemForm standard)       */
/* -------------------------------------------------------------------------- */

function NonStockItemFormFields({
  direction,
  currency,
  exponent,
  initial,
  isEditing,
  onSave,
  onCancel,
}: {
  direction: CaptureDirection;
  currency: string;
  exponent: number;
  initial: NonStockItem;
  isEditing: boolean;
  onSave: (item: NonStockItem) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<NonStockItem>(initial);
  const [errors, setErrors] = useState<{ item_name?: string; quantity?: string; unit_rate?: string }>({});

  const show = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);
  const qtyNum = Number(/^\d+(\.\d+)?$/.test(draft.quantity.trim()) ? draft.quantity.trim() : "0");
  const unitMinor = toMinor(draft.unit_rate, exponent);
  const totalMinor = itemTotalMinor(draft, exponent);

  const stepQty = (delta: number) => {
    const next = Math.max(1, Math.floor(qtyNum) + delta);
    setDraft((prev) => ({ ...prev, quantity: String(next) }));
    setErrors((prev) => ({ ...prev, quantity: undefined }));
  };

  const handleSave = () => {
    const next: typeof errors = {};
    const name = draft.item_name.trim();
    const qty = draft.quantity.trim();
    if (!name) next.item_name = "Name this item";
    if (!/^\d{1,6}(\.\d{1,3})?$/.test(qty) || Number(qty) <= 0) next.quantity = "Enter a quantity above zero";
    if (!draft.unit_rate.trim() || toMinor(draft.unit_rate, exponent) <= BigInt(0)) next.unit_rate = "Enter a rate";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    onSave({
      ...draft,
      item_name: name,
      quantity: qty,
      unit_rate: draft.unit_rate.trim(),
    });
  };

  return (
    <div
      className="flex min-h-full flex-col"
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSave();
        }
      }}
    >
      <div className="flex-1 space-y-5 pb-4">
        <AppInput
          label="Item"
          isRequired
          autoFocus
          placeholder={direction === "money_out" ? "e.g. Yam, Printer paper, Paracetamol" : "e.g. Logo design, Consulting hour"}
          value={draft.item_name}
          onChange={(event) => {
            setDraft((prev) => ({ ...prev, item_name: event.target.value }));
            setErrors((prev) => ({ ...prev, item_name: undefined }));
          }}
          errorMessage={errors.item_name}
        />

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Quantity</p>
            <div data-invalid={errors.quantity ? true : undefined} className="field-shell flex h-11 items-center justify-between">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => stepQty(-1)}
                className="grid h-full w-10 cursor-pointer place-items-center text-muted transition-colors hover:text-foreground"
              >
                <Minus size={14} weight="bold" aria-hidden="true" />
              </button>
              <input
                aria-label="Quantity"
                inputMode="decimal"
                value={draft.quantity}
                onChange={(event) => {
                  setDraft((prev) => ({ ...prev, quantity: event.target.value.replace(/[^\d.]/g, "").slice(0, 10) }));
                  setErrors((prev) => ({ ...prev, quantity: undefined }));
                }}
                className="w-full min-w-0 bg-transparent text-center text-[15px] font-semibold tabular outline-none"
              />
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => stepQty(1)}
                className="grid h-full w-10 cursor-pointer place-items-center text-muted transition-colors hover:text-foreground"
              >
                <Plus size={14} weight="bold" aria-hidden="true" />
              </button>
            </div>
            {errors.quantity ? <p className="animate-fade-up text-[12px] font-medium text-danger">{errors.quantity}</p> : null}
          </div>

          <MoneyInput
            label="Rate"
            isRequired
            currency={currency}
            exponent={exponent}
            placeholder="0.00"
            value={draft.unit_rate}
            onValueChange={(val) => {
              setDraft((prev) => ({ ...prev, unit_rate: val }));
              setErrors((prev) => ({ ...prev, unit_rate: undefined }));
            }}
            errorMessage={errors.unit_rate}
          />
        </div>
      </div>

      <div className="mt-auto border-t border-separator pt-4">
        <div className="flex justify-between gap-3 text-[13px] text-muted">
          <span className="tabular">{draft.quantity || 0} × {show(unitMinor)}</span>
          <span className="tabular">{show(totalMinor)}</span>
        </div>
        <div className="mt-2.5 flex items-baseline justify-between gap-3 border-t border-separator pt-2.5">
          <span className="text-[14px] font-semibold">Line total</span>
          <span key={totalMinor.toString()} className="animate-fade-up text-[22px] font-bold tracking-[-0.02em] tabular">
            {show(totalMinor)}
          </span>
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <AppButton variant="ghost" label="Cancel" className="max-sm:flex-1" onPress={onCancel} />
          <AppButton label={isEditing ? "Update item" : "Add item"} className="max-sm:flex-[2]" onPress={handleSave} />
        </div>
      </div>
    </div>
  );
}

export type CaptureDirection = MoneyCaptureValues["direction"];

export function MoneyCaptureForm({
  onCreated,
  onCancel,
  bare = false,
  recordPage = false,
  initialJobId = null,
  businessExpense = false,
  initialDirection = "money_out",
}: {
  onCreated?: () => void;
  onCancel?: () => void;
  /** Render without its own card, for use inside a drawer. */
  bare?: boolean;
  recordPage?: boolean;
  initialJobId?: string | null;
  businessExpense?: boolean;
  initialDirection?: CaptureDirection;
}) {
  const { workspaceId, active } = useActiveWorkspace();

  if (workspaceId === null) {
    return (
      <Alert
        status="info"
        title="Choose a space first"
        description="Switch to Personal or Business to record money. All spaces is a read-only summary."
      />
    );
  }

  const isBusiness = active?.kind === "business" || businessExpense;

  // Keyed by workspace: switching spaces resets the form, so accounts picked in
  // one workspace can never be submitted against another.
  return (
    <CaptureForm
      key={workspaceId}
      workspaceId={workspaceId}
      isBusiness={isBusiness}
      onCreated={onCreated}
      onCancel={onCancel}
      bare={bare}
      recordPage={recordPage}
      initialDirection={initialDirection}
      initialJobId={initialJobId}
      businessExpense={isBusiness}
    />
  );
}

function CaptureForm({
  workspaceId,
  isBusiness,
  onCreated,
  onCancel,
  bare,
  recordPage,
  initialDirection,
  initialJobId,
  businessExpense,
}: {
  workspaceId: number;
  isBusiness: boolean;
  initialJobId: string | null;
  businessExpense: boolean;
  onCreated?: () => void;
  onCancel?: () => void;
  bare: boolean;
  recordPage: boolean;
  initialDirection: CaptureDirection;
}) {
  const router = useRouter();
  const { active } = useActiveWorkspace();
  const userId = useAuthStore((state) => state.user?.id);
  const jobCost = useJobCost(workspaceId, initialJobId, businessExpense);
  const overview = initialDirection === "money_in"
    ? { href: "/income", label: "Income" }
    : { href: "/expenses", label: "Expenses" };
  const recordTitle = initialDirection === "money_in" ? "Record income" : "Record expense";
  const formId = useId();
  const queryClient = useQueryClient();
  const [categoryEntry, setCategoryEntry] = useState<string | null>(null);
  const [selectedCategoryName, setSelectedCategoryName] = useState<string>("");
  const [contactId, setContactId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Optional non-stock itemized breakdown (available on any Expense or Income category).
  const [addAsItems, setAddAsItems] = useState(false);
  const [userToggledItems, setUserToggledItems] = useState(false);
  const [lineItems, setLineItems] = useState<NonStockItem[]>([]);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [itemDrawer, setItemDrawer] = useState<{ key: number; editIndex?: number } | null>(null);
  const [drawerCounter, setDrawerCounter] = useState(0);
  // One key per intended record, so a retry can never post it twice.
  const idempotencyKey = useRef(createIdempotencyKey());

  const form = useForm<MoneyCaptureValues>({
    resolver: zodResolver(moneyCaptureSchema),
    defaultValues: {
      direction: initialDirection,
      amount: "",
      effective_date: today(),
      money_account_id: "",
      destination_account_id: "",
      category_id: "",
      purpose: "",
      counterparty_name: "",
      notes: "",
    },
  });
  const direction = useWatch({ control: form.control, name: "direction" });
  const isExpensePage = recordPage && direction === "money_out";
  const supplierName = useWatch({ control: form.control, name: "counterparty_name" });
  const accountId = useWatch({ control: form.control, name: "money_account_id" });
  const amount = useWatch({ control: form.control, name: "amount" });
  const [charges, setCharges] = useState<FormCharge[]>([]);

  const accounts = useQuery({
    queryKey: moneyKeys.accounts(workspaceId),
    queryFn: () => moneyApi.listAccounts({ workspaceId }),
  });

  const selectedAccount = accounts.data?.find((account) => String(account.id) === accountId);
  const currency = selectedAccount?.currency ?? "NGN";
  const exponent = selectedAccount?.currency_exponent ?? 2;
  const accountOptions = (accounts.data ?? []).map((account) => ({
    key: String(account.id),
    label: `${account.name} · ${account.currency}`,
  }));

  const showMinor = (minor: bigint) => formatMinorAmount(minor.toString(), currency, exponent);

  const openItemDrawer = (editIndex?: number) => {
    const nextKey = drawerCounter + 1;
    setDrawerCounter(nextKey);
    setItemDrawer({ key: nextKey, editIndex });
  };

  const syncItemsToAmount = (nextRows: NonStockItem[]) => {
    setLineItems(nextRows);
    setItemsError(null);
    const total = computeItemsTotalMajor(nextRows, exponent);
    form.setValue("amount", total, { shouldValidate: nextRows.length > 0 });
  };

  const handleSaveItem = (saved: NonStockItem) => {
    if (itemDrawer?.editIndex !== undefined) {
      const idx = itemDrawer.editIndex;
      syncItemsToAmount(lineItems.map((row, i) => (i === idx ? saved : row)));
    } else {
      syncItemsToAmount([...lineItems, saved]);
    }
    setItemDrawer(null);
  };

  const handleRemoveItem = (index: number) => {
    syncItemsToAmount(lineItems.filter((_, i) => i !== index));
  };

  const handleCategoryChange = (cat: MoneyCategory | undefined) => {
    setSelectedCategoryName(cat?.name ?? "");
    if (cat) form.clearErrors("category_id");
    if (!userToggledItems && cat?.supports_items) {
      setAddAsItems(true);
    }
  };

  const validateStepOne = async (): Promise<boolean> => {
    let ok = true;
    if (direction !== "transfer" && !form.getValues("category_id")) {
      form.setError("category_id", { type: "manual", message: "Choose a category" });
      ok = false;
    }
    if (addAsItems && direction !== "transfer") {
      if (lineItems.length === 0) {
        setItemsError("Add at least one item");
        ok = false;
      } else {
        setItemsError(null);
        const total = computeItemsTotalMajor(lineItems, exponent);
        form.setValue("amount", total, { shouldValidate: true });
      }
    }
    const amountOk = await form.trigger(["amount"]);
    return ok && amountOk;
  };

  const mutation = useMutation({
    mutationFn: async (values: MoneyCaptureValues) => {
      jobCost.check();
      if (values.direction !== "transfer" && !values.category_id) {
        form.setError("category_id", { type: "manual", message: "Choose a category" });
        throw new Error("Choose a category before saving.");
      }
      const cleanedItems = addAsItems && values.direction !== "transfer"
        ? lineItems.map((row) => ({
            item_name: row.item_name.trim(),
            quantity: row.quantity.trim() || "1",
            unit_rate: row.unit_rate.trim(),
          }))
        : [];
      if (addAsItems && values.direction !== "transfer" && cleanedItems.length === 0) {
        setItemsError("Add at least one item");
        throw new Error("Add at least one item or uncheck 'Add as items'.");
      }

      const categoryId = await resolveCategoryEntry(queryClient, workspaceId, values.direction, values.category_id, categoryEntry);
      if (categoryId !== values.category_id) {
        form.setValue("category_id", categoryId);
        setCategoryEntry(null);
      }
      const body = {
        direction: values.direction,
        amount: values.amount,
        currency,
        effective_date: values.effective_date,
        money_account_id: Number(values.money_account_id),
        destination_account_id:
          values.direction === "transfer" ? Number(values.destination_account_id) : undefined,
        category_id:
          values.direction !== "transfer" && categoryId ? Number(categoryId) : undefined,
        purpose: values.purpose || (cleanedItems.length > 0 ? cleanedItems.map((i) => i.item_name).slice(0, 3).join(", ") : "other"),
        counterparty_id: values.direction !== "transfer" && contactId ? Number(contactId) : undefined,
        counterparty_name: values.counterparty_name || undefined,
        notes: values.notes || undefined,
        items: cleanedItems.length > 0 ? cleanedItems : undefined,
        charges: chargesForSubmit(charges),
      };
      const outcome = await submitOrQueue({
        userId, workspace: active, command: "transaction.create",
        payload: JSON.parse(JSON.stringify({ ...body, idempotency_key: idempotencyKey.current })) as Record<string, unknown>,
        online: () => moneyApi.createTransaction({ workspaceId, idempotencyKey: idempotencyKey.current, ...body }),
      });
      if (outcome.queued) return { queued: true as const };
      const created = outcome.result;
      return { queued: false as const, jobHref: values.direction === "money_out" ? await jobCost.finish("money_transaction", created.transaction.id) : undefined };
    },
    onSuccess: ({ queued, jobHref }) => {
      idempotencyKey.current = createIdempotencyKey();
      setError(null);
      if (!queued) toast.success("Record saved");
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      onCreated?.();
      if (recordPage) router.push(jobHref ?? overview.href);
      else if (!bare) router.push("/transactions");
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  const heading = bare ? null : (
    <div className="flex items-start gap-3">
      <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary">
        <Money size={22} aria-hidden="true" />
      </div>
      <div>
        <h2 className="text-[16px] font-bold text-foreground">Record money</h2>
        <p className="mt-0.5 text-[13px] text-muted">Save a confirmed income, expense, or transfer.</p>
      </div>
    </div>
  );
  const Wrapper = bare ? Fragment : DashboardCard;

  const actions = <>
    <AppButton variant="ghost" label="Cancel" isDisabled={mutation.isPending}
      onPress={onCancel ?? (() => recordPage ? router.push(overview.href) : router.back())} />
    <AppButton type="submit" form={formId} size="lg" label="Confirm and save" isLoading={mutation.isPending}
      endContent={direction === "transfer" ? <ArrowsLeftRight /> : <ArrowRight />} />
  </>;
  const errorAlert = error ? <Alert status="error" description={error} onDismiss={() => setError(null)} /> : null;

  // Business income and expenses pick a saved customer or supplier (or add one in
  // place); the record keeps the contact's name. Personal spaces type a name.
  const contactKind = isBusiness && direction !== "transfer" ? (direction === "money_in" ? "customers" : "suppliers") : null;
  const counterpartyField = contactKind ? (
    <Controller
      control={form.control}
      name="counterparty_name"
      render={({ field }) => (
        <ContactPicker
          workspaceId={workspaceId}
          kind={contactKind}
          label={contactKind === "customers" ? "Received from" : "Supplier / vendor"}
          value={field.value ? { id: contactId ?? "", name: field.value } : null}
          onChange={(contact) => {
            setContactId(contact?.id ?? null);
            field.onChange(contact?.name ?? "");
          }}
        />
      )}
    />
  ) : (
    <Controller
      control={form.control}
      name="counterparty_name"
      render={({ field }) => (
        <AppInput
          label={isExpensePage ? "Supplier / vendor" : direction === "money_in" ? "Received from" : "Customer or supplier"}
          placeholder={isExpensePage ? "e.g. OfficeMart, Shoprite" : direction === "money_in" ? "Who paid you?" : "Optional external party"}
          value={field.value}
          onChange={(event) => field.onChange(event.target.value)}
          onBlur={field.onBlur}
        />
      )}
    />
  );

  const categoryFields = direction !== "transfer" ? (
    <div className="grid gap-4 sm:grid-cols-2">
      <Controller
        control={form.control}
        name="category_id"
        render={({ field, fieldState }) => (
          <CategoryFields
            key={direction}
            workspaceId={workspaceId}
            direction={direction}
            isBusiness={isBusiness}
            isRequired
            value={field.value}
            onChange={(nextId) => {
              field.onChange(nextId);
              if (nextId) form.clearErrors("category_id");
            }}
            onCategoryChange={handleCategoryChange}
            error={fieldState.error?.message}
            entryText={categoryEntry}
            onEntryTextChange={setCategoryEntry}
          />
        )}
      />
    </div>
  ) : null;

  const itemsSubtotalMinor = lineItems.reduce((sum, row) => sum + itemTotalMinor(row, exponent), BigInt(0));

  const itemizedToggleAndList = direction !== "transfer" ? (
    <div className="space-y-3">
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13.5px] font-medium text-foreground">
        <input
          type="checkbox"
          className="size-4 rounded border-border accent-primary"
          checked={addAsItems}
          onChange={(e) => {
            const next = e.target.checked;
            setUserToggledItems(true);
            setAddAsItems(next);
            setItemsError(null);
            if (next) {
              const total = computeItemsTotalMajor(lineItems, exponent);
              if (total) form.setValue("amount", total, { shouldValidate: true });
            }
          }}
        />
        <span>Add as items (name, qty, rate — does not affect stock)</span>
      </label>

      {addAsItems ? (
        <div className="space-y-3">
          {lineItems.length === 0 ? (
            <button
              type="button"
              onClick={() => openItemDrawer()}
              data-invalid={itemsError ? true : undefined}
              style={{ borderStyle: "dashed" }}
              className="field-shell flex w-full cursor-pointer flex-col items-center gap-2 px-4 py-8 text-center"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-primary text-white">
                <Plus size={18} weight="bold" aria-hidden="true" />
              </span>
              <span className="text-[14px] font-semibold">Add item</span>
              <span className="text-[12px] text-muted">Enter item name, quantity and rate — does not affect stock.</span>
            </button>
          ) : (
            <>
              <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">
                {lineItems.map((item, index) => (
                  <li key={item.id} className="animate-fade-up flex items-center gap-3 bg-surface px-3.5 py-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-secondary text-[12px] font-bold tabular">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{item.item_name}</span>
                      <span className="block text-[12px] text-muted tabular">
                        {item.quantity} × {showMinor(toMinor(item.unit_rate, exponent))}
                      </span>
                    </span>
                    <span className="shrink-0 text-[14px] font-bold tabular">
                      {showMinor(itemTotalMinor(item, exponent))}
                    </span>
                    <button
                      type="button"
                      aria-label={`Edit ${item.item_name}`}
                      onClick={() => openItemDrawer(index)}
                      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
                    >
                      <PencilSimple size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${item.item_name}`}
                      onClick={() => handleRemoveItem(index)}
                      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-danger transition-colors hover:bg-danger-soft"
                    >
                      <Trash size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between gap-3">
                <AppButton
                  variant="tertiary"
                  size="sm"
                  startContent={<Plus weight="bold" />}
                  label="Add item"
                  onPress={() => openItemDrawer()}
                />
                <p className="text-[13px] text-muted">
                  Subtotal{" "}
                  <span
                    key={itemsSubtotalMinor.toString()}
                    className="animate-fade-up ml-1 text-[15px] font-bold text-foreground tabular"
                  >
                    {showMinor(itemsSubtotalMinor)}
                  </span>
                </p>
              </div>
            </>
          )}
          {itemsError ? <p className="animate-fade-up text-[12px] font-medium text-danger">{itemsError}</p> : null}
        </div>
      ) : null}
    </div>
  ) : null;

  const recordTypeField = <>
    {!recordPage && <Controller
      control={form.control}
      name="direction"
      render={({ field }) => (
        <div>
          <p className="mb-2 text-[13px] font-medium text-foreground">What happened?</p>
          <Segmented
            aria-label="Record type"
            options={DIRECTION_OPTIONS}
            value={field.value}
            onChange={(value) => {
              field.onChange(value);
              form.setValue("category_id", "");
              form.clearErrors("category_id");
              form.setValue("counterparty_name", "");
              setContactId(null);
              setSelectedCategoryName("");
              setCategoryEntry(null);
              setUserToggledItems(false);
              setAddAsItems(false);
              setLineItems([]);
              setItemsError(null);
            }}
          />
        </div>
      )}
    />}
  </>;

  const amountFields = (
    <div className="space-y-4">
      {itemizedToggleAndList}
      {!addAsItems ? (
        <Controller
          control={form.control}
          name="amount"
          render={({ field, fieldState }) => (
            <MoneyInput
              label={isExpensePage ? "Amount paid" : "Amount"}
              placeholder="0.00"
              isRequired
              currency={currency}
              exponent={exponent}
              value={field.value}
              onValueChange={field.onChange}
              onBlur={field.onBlur}
              errorMessage={fieldState.error?.message}
            />
          )}
        />
      ) : null}
    </div>
  );

  const paymentFields = <>
    <div className="grid gap-4 sm:grid-cols-2">
      <Controller
        control={form.control}
        name="money_account_id"
        render={({ field, fieldState }) => (
          direction !== "transfer" ? <PaymentFields workspaceId={workspaceId} recordingPayment
            accountId={field.value} onAccountChange={field.onChange} errors={{ account: fieldState.error?.message }}
            accountLabel={direction === "money_in" ? "Money arrived in" : "Paid from"} /> : <AppSelect
            label="From account"
            placeholder={accounts.isPending ? "Loading accounts…" : "Choose account"}
            options={accountOptions}
            selectedKey={field.value || undefined}
            onSelectionChange={field.onChange}
            error={fieldState.error?.message}
          />
        )}
      />
      {direction === "transfer" ? (
        <Controller
          control={form.control}
          name="destination_account_id"
          render={({ field, fieldState }) => (
            <AppSelect
              label="To account"
              placeholder="Choose destination"
              options={accountOptions.filter((option) => option.key !== accountId)}
              selectedKey={field.value || undefined}
              onSelectionChange={field.onChange}
              error={fieldState.error?.message}
            />
          )}
        />
      ) : null}
    </div>

    {!recordPage && categoryFields}

    {selectedAccount ? (
      <PaymentChargesField
        workspaceId={workspaceId}
        direction={direction}
        amount={amount}
        account={selectedAccount}
        value={charges}
        onChange={setCharges}
      />
    ) : null}
  </>;

  const recordDetails = <>
    <div className="grid gap-4 sm:grid-cols-2">
      <Controller
        control={form.control}
        name="effective_date"
        render={({ field, fieldState }) => (
          <AppInput
            label="Date"
            type="date"
            isRequired
            max={today()}
            value={field.value}
            onChange={(event) => field.onChange(event.target.value)}
            onBlur={field.onBlur}
            errorMessage={fieldState.error?.message}
          />
        )}
      />

      <Controller
        control={form.control}
        name="purpose"
        render={({ field }) => (
          <AppInput label="Purpose / title" placeholder="What was this for?" value={field.value} onChange={(event) => field.onChange(event.target.value)} onBlur={field.onBlur} />
        )}
      />
      {counterpartyField}
      {jobCost.field}
    </div>

    <Controller
      control={form.control}
      name="notes"
      render={({ field }) => (
        <AppTextarea label="Note" placeholder="Optional note or reference" value={field.value} onChange={(event) => field.onChange(event.target.value)} onBlur={field.onBlur} />
      )}
    />
  </>;

  const editingItem = itemDrawer?.editIndex !== undefined ? lineItems[itemDrawer.editIndex] : undefined;
  const drawerInitial: NonStockItem = editingItem ?? {
    id: createIdempotencyKey(),
    item_name: "",
    quantity: "1",
    unit_rate: "",
  };

  // In bare mode (already inside QuickRecordDrawer), swap the view inline instead of
  // opening a drawer inside a drawer.
  if (bare && itemDrawer) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setItemDrawer(null)}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-muted hover:text-foreground"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {editingItem ? "Edit item" : "Add item"}
        </button>
        <NonStockItemFormFields
          key={itemDrawer.key}
          direction={direction}
          currency={currency}
          exponent={exponent}
          initial={drawerInitial}
          isEditing={Boolean(editingItem)}
          onSave={handleSaveItem}
          onCancel={() => setItemDrawer(null)}
        />
      </div>
    );
  }

  const itemSideSheet = !bare && itemDrawer ? (
    <SideSheet
      isOpen
      onClose={() => setItemDrawer(null)}
      title={editingItem ? "Edit item" : "Add item"}
      width="max-w-[440px]"
    >
      <NonStockItemFormFields
        key={itemDrawer.key}
        direction={direction}
        currency={currency}
        exponent={exponent}
        initial={drawerInitial}
        isEditing={Boolean(editingItem)}
        onSave={handleSaveItem}
        onCancel={() => setItemDrawer(null)}
      />
    </SideSheet>
  ) : null;

  if (recordPage) {
    const activeItemCount = addAsItems ? lineItems.length : 0;
    return (
      <>
        <RecordFormFlow
          title={recordTitle}
          back={overview}
          pending={mutation.isPending}
          aside={
            <SummaryPanel
              rows={[
                ...(direction !== "transfer" ? [{ label: "Category", value: selectedCategoryName || "—" }] : []),
                ...(isExpensePage ? [{ label: "Supplier", value: supplierName || "—" }] : []),
                ...(activeItemCount > 0 ? [{ label: "Items", value: `${activeItemCount} line${activeItemCount === 1 ? "" : "s"}` }] : []),
                { label: "Account", value: selectedAccount?.name ?? "—" },
              ]}
              total={{ label: isExpensePage ? "Amount paid" : "Amount", value: formatDraftAmount(amount, currency, exponent) }}
            />
          }
          submitLabel="Confirm and save"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values), () => {
            setError("Review the category, amount, date and account before saving.");
          })}
          steps={[
            {
              label: "Category & amount",
              validate: validateStepOne,
              sections: [
                ...(direction !== "transfer" ? [{ title: isExpensePage ? "Expense category" : "Income category", fields: categoryFields }] : []),
                { title: addAsItems ? "Items & total" : "Amount", fields: amountFields },
              ],
            },
            { label: "Contact & details", validate: () => form.trigger(["effective_date"]), fields: recordDetails },
            { label: "Payment", fields: <>{errorAlert}{paymentFields}</> },
          ]}
        />
        {itemSideSheet}
      </>
    );
  }

  return (
    <>
      <Wrapper>
        {heading}
        {errorAlert}
        <form
          id={formId}
          noValidate
          className={bare ? "grid gap-5" : "mt-6 grid gap-5"}
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
        >
          {recordTypeField}
          {amountFields}
          {paymentFields}
          {recordDetails}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">{actions}</div>
        </form>
      </Wrapper>
      {itemSideSheet}
    </>
  );
}
