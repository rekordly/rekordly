"use client";

import { PaymentFields } from "@/components/ui/payment-fields";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Minus, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Fragment, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSwitch } from "@/components/ui/app-switch";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppTextarea } from "@/components/ui/app-textarea";
import { CategoryFields, resolveCategoryEntry } from "@/components/features/finance/category-fields";
import { chargesForSubmit, PaymentChargesField, type FormCharge } from "@/components/features/payment-charges-field";
import { lineTotal, toMinor } from "@/components/pickers/line-items-field";
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatDraftAmount, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { moneyCaptureSchema, type MoneyCaptureValues } from "@/lib/schemas/money.schemas";
import { createIdempotencyKey } from "@/lib/utils";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MoneyCategory } from "@/types/finance";

import { useJobCost } from "./jobs/job-cost-field";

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

function minorToMajorString(minor: bigint, exponent: number): string {
  if (minor <= BigInt(0)) return "";
  const base = BigInt(10 ** exponent);
  const whole = minor / base;
  const fraction = (minor % base).toString().padStart(exponent, "0");
  return exponent > 0 ? `${whole}.${fraction}` : `${whole}`;
}

function computeItemsTotalMajor(rows: NonStockItem[], exponent: number): string {
  const totalMinor = rows.reduce((sum, row) => sum + itemTotalMinor(row, exponent), BigInt(0));
  return minorToMajorString(totalMinor, exponent);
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

/** The staged record page for income (/income/new), expenses (/expenses/new) and transfers (/transfers/new). */
export function MoneyCaptureForm({
  initialJobId = null,
  businessExpense = false,
  initialDirection = "money_out",
}: {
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
        description="Switch to Personal or Business to record money."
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
      initialDirection={initialDirection}
      initialJobId={initialJobId}
      businessExpense={isBusiness}
    />
  );
}

function CaptureForm({
  workspaceId,
  isBusiness,
  initialDirection,
  initialJobId,
  businessExpense,
}: {
  workspaceId: number;
  isBusiness: boolean;
  initialJobId: string | null;
  businessExpense: boolean;
  initialDirection: CaptureDirection;
}) {
  const router = useRouter();
  const jobCost = useJobCost(workspaceId, initialJobId, businessExpense);
  const overview = initialDirection === "money_in"
    ? { href: "/income", label: "Income" }
    : initialDirection === "transfer"
      ? { href: "/transactions", label: "Records" }
      : { href: "/expenses", label: "Expenses" };
  const recordTitle = initialDirection === "money_in" ? "Record income" : initialDirection === "transfer" ? "Move money" : "Record expense";
  const queryClient = useQueryClient();
  const [categoryEntry, setCategoryEntry] = useState<string | null>(null);
  const [selectedCategoryName, setSelectedCategoryName] = useState<string>("");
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
  const isExpensePage = direction === "money_out";
  const supplierName = useWatch({ control: form.control, name: "counterparty_name" });
  const accountId = useWatch({ control: form.control, name: "money_account_id" });
  const amount = useWatch({ control: form.control, name: "amount" });
  const destinationAccountId = useWatch({ control: form.control, name: "destination_account_id" });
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
      const created = await moneyApi.createTransaction({
        workspaceId,
        idempotencyKey: idempotencyKey.current,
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
        counterparty_name: values.counterparty_name || undefined,
        notes: values.notes || undefined,
        items: cleanedItems.length > 0 ? cleanedItems : undefined,
        charges: chargesForSubmit(charges),
      });
      return values.direction === "money_out" ? jobCost.finish("money_transaction", created.transaction.id) : undefined;
    },
    onSuccess: (jobHref) => {
      idempotencyKey.current = createIdempotencyKey();
      setError(null);
      toast.success("Record saved");
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      router.push(jobHref ?? overview.href);
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  const errorAlert = error ? <Alert status="error" description={error} onDismiss={() => setError(null)} /> : null;

  const counterpartyField = (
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
      <AppSwitch
        isSelected={addAsItems}
        label="List the items"
        description="Name, quantity and price. Stock doesn't change."
        onChange={(next) => {
          setUserToggledItems(true);
          setAddAsItems(next);
          setItemsError(null);
          if (next) {
            const total = computeItemsTotalMajor(lineItems, exponent);
            if (total) form.setValue("amount", total, { shouldValidate: true });
          }
        }}
      />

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
                      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-danger/10 hover:text-danger"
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

  const itemSideSheet = itemDrawer ? (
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

  {
    const activeItemCount = addAsItems ? lineItems.length : 0;
    return (
      <>
        <RecordFormFlow
          title={recordTitle}
          back={overview}
          pending={mutation.isPending}
          aside={
            <SummaryPanel
              rows={direction === "transfer" ? [
                { label: "From", value: selectedAccount?.name ?? "—" },
                { label: "To", value: accountOptions.find((option) => option.key === destinationAccountId)?.label ?? "—" },
              ] : [
                { label: "Category", value: selectedCategoryName || "—" },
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
          steps={direction === "transfer" ? [
            {
              label: "Accounts & amount",
              validate: () => form.trigger(["money_account_id", "destination_account_id", "amount"]),
              sections: [
                { title: "Accounts", fields: paymentFields },
                { title: "Amount", fields: amountFields },
              ],
            },
            { label: "Details", validate: () => form.trigger(["effective_date"]), fields: <>{errorAlert}{recordDetails}</> },
          ] : [
            {
              label: "Category & amount",
              validate: validateStepOne,
              sections: [
                { title: isExpensePage ? "Expense category" : "Income category", fields: categoryFields },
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
}
