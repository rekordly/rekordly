"use client";

import { PaymentFields } from "@/components/ui/payment-fields";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, ArrowsLeftRight, Money, Plus, Trash } from "@phosphor-icons/react";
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
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { Segmented } from "@/components/ui/page";
import { formatDraftAmount, moneyApi, moneyKeys } from "@/lib/money";
import { moneyCaptureSchema, type MoneyCaptureValues } from "@/lib/schemas/money.schemas";
import { createIdempotencyKey } from "@/lib/utils";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MoneyCategory } from "@/types/finance";

import { useJobCost } from "./jobs/job-cost-field";

const DIRECTION_OPTIONS = [
  { key: "money_in", label: "Income" },
  { key: "money_out", label: "Expense" },
  { key: "transfer", label: "Transfer" },
] as const;

interface LineItemDraft {
  id: string;
  item_name: string;
  quantity: string;
  unit_rate: string;
}

function emptyLineItem(): LineItemDraft {
  return { id: createIdempotencyKey(), item_name: "", quantity: "1", unit_rate: "" };
}

function parsePositiveDecimal(raw: string): number {
  const n = Number(raw.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function computeItemsTotalMajor(rows: LineItemDraft[], exponent: number): string {
  const factor = 10 ** exponent;
  let totalMinor = 0;
  for (const row of rows) {
    const qty = parsePositiveDecimal(row.quantity);
    const rate = parsePositiveDecimal(row.unit_rate);
    if (qty > 0 && rate > 0) {
      totalMinor += Math.round(qty * Math.round(rate * factor));
    }
  }
  if (totalMinor <= 0) return "";
  return (totalMinor / factor).toFixed(exponent);
}

function today() {
  return new Date().toISOString().slice(0, 10);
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
  const jobCost = useJobCost(workspaceId, initialJobId, businessExpense);
  const overview = initialDirection === "money_in"
    ? { href: "/income", label: "Income" }
    : { href: "/expenses", label: "Expenses" };
  const recordTitle = initialDirection === "money_in" ? "Record income" : "Record expense";
  const formId = useId();
  const queryClient = useQueryClient();
  const [categoryEntry, setCategoryEntry] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Optional non-stock itemized breakdown (available on any Expense or Income category).
  const [addAsItems, setAddAsItems] = useState(false);
  const [userToggledItems, setUserToggledItems] = useState(false);
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([emptyLineItem()]);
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

  const syncItemsToAmount = (nextRows: LineItemDraft[]) => {
    setLineItems(nextRows);
    const total = computeItemsTotalMajor(nextRows, exponent);
    form.setValue("amount", total, { shouldValidate: true });
  };

  const handleCategoryChange = (cat: MoneyCategory | undefined) => {
    if (!userToggledItems && cat?.supports_items) {
      setAddAsItems(true);
    }
  };

  const mutation = useMutation({
    mutationFn: async (values: MoneyCaptureValues) => {
      jobCost.check();
      const cleanedItems = addAsItems && values.direction !== "transfer"
        ? lineItems
            .map((row) => ({
              item_name: row.item_name.trim(),
              quantity: row.quantity.trim() || "1",
              unit_rate: row.unit_rate.trim(),
            }))
            .filter((row) => row.item_name !== "" || row.unit_rate !== "")
        : [];
      if (addAsItems && values.direction !== "transfer") {
        if (cleanedItems.length === 0) {
          throw new Error("Add at least one item or uncheck 'Add as items'.");
        }
        for (const item of cleanedItems) {
          if (!item.item_name) throw new Error("Every item row needs an item name.");
          if (parsePositiveDecimal(item.quantity) <= 0) throw new Error(`Quantity for "${item.item_name}" must be greater than 0.`);
          if (parsePositiveDecimal(item.unit_rate) <= 0) throw new Error(`Rate for "${item.item_name}" must be greater than 0.`);
        }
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
            value={field.value}
            onChange={field.onChange}
            onCategoryChange={handleCategoryChange}
            error={fieldState.error?.message}
            entryText={categoryEntry}
            onEntryTextChange={setCategoryEntry}
          />
        )}
      />
    </div>
  ) : null;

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
            if (next) {
              const total = computeItemsTotalMajor(lineItems, exponent);
              if (total) form.setValue("amount", total, { shouldValidate: true });
            }
          }}
        />
        <span>Add as items (name, qty, rate — does not affect stock)</span>
      </label>

      {addAsItems ? (
        <div className="space-y-3 rounded-2xl border border-border bg-surface-secondary/40 p-3.5">
          <div className="space-y-2.5">
            {lineItems.map((row, idx) => {
              const qty = parsePositiveDecimal(row.quantity);
              const rate = parsePositiveDecimal(row.unit_rate);
              const lineTotal = qty > 0 && rate > 0 ? (qty * rate).toFixed(exponent) : "";
              return (
                <div key={row.id} className="grid gap-2.5 sm:grid-cols-[minmax(0,2fr)_88px_130px_110px_auto] sm:items-end">
                  <AppInput
                    label={idx === 0 ? "Item name" : undefined}
                    aria-label="Item name"
                    placeholder={direction === "money_out" ? "e.g. Yam, Printer paper, Paracetamol" : "e.g. Logo design, Consulting hour"}
                    value={row.item_name}
                    onChange={(e) => {
                      const next = lineItems.map((it) => (it.id === row.id ? { ...it, item_name: e.target.value } : it));
                      syncItemsToAmount(next);
                    }}
                  />
                  <AppInput
                    label={idx === 0 ? "Qty" : undefined}
                    aria-label="Quantity"
                    type="number"
                    placeholder="1"
                    value={row.quantity}
                    onChange={(e) => {
                      const next = lineItems.map((it) => (it.id === row.id ? { ...it, quantity: e.target.value } : it));
                      syncItemsToAmount(next);
                    }}
                  />
                  <MoneyInput
                    label={idx === 0 ? "Rate" : undefined}
                    aria-label="Unit rate"
                    currency={currency}
                    exponent={exponent}
                    placeholder="0.00"
                    value={row.unit_rate}
                    onValueChange={(val) => {
                      const next = lineItems.map((it) => (it.id === row.id ? { ...it, unit_rate: val } : it));
                      syncItemsToAmount(next);
                    }}
                  />
                  <div className="flex h-11 items-center justify-end rounded-xl border border-border bg-surface px-3 font-mono text-[13px] font-semibold text-foreground">
                    {lineTotal ? formatDraftAmount(lineTotal, currency, exponent) : "—"}
                  </div>
                  <div className="flex h-11 items-center justify-end">
                    <AppButton
                      size="sm"
                      variant="ghost"
                      isIconOnly
                      aria-label="Remove item"
                      isDisabled={lineItems.length === 1}
                      startContent={<Trash size={15} />}
                      onPress={() => {
                        const next = lineItems.filter((it) => it.id !== row.id);
                        syncItemsToAmount(next.length > 0 ? next : [emptyLineItem()]);
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <AppButton
              size="sm"
              variant="secondary"
              startContent={<Plus size={14} />}
              label="Add item"
              onPress={() => setLineItems((prev) => [...prev, emptyLineItem()])}
            />
            <span className="text-[13px] font-semibold text-foreground">
              Items total: <span className="font-mono">{formatDraftAmount(amount, currency, exponent)}</span>
            </span>
          </div>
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
          <Segmented aria-label="Record type" options={DIRECTION_OPTIONS} value={field.value} onChange={(value) => { field.onChange(value); form.setValue("category_id", ""); setCategoryEntry(null); setUserToggledItems(false); setAddAsItems(false); }} />
        </div>
      )}
    />}
  </>;

  const amountFields = (
    <div className="space-y-4">
      {itemizedToggleAndList}
      {!addAsItems ? (
        <div className="grid gap-4 sm:grid-cols-2">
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
        </div>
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

  if (recordPage) {
    const activeItemCount = addAsItems ? lineItems.filter((it) => it.item_name.trim() !== "").length : 0;
    return (
      <RecordFormFlow title={recordTitle} back={overview} pending={mutation.isPending}
        aside={<SummaryPanel rows={[
          ...(isExpensePage ? [{ label: "Supplier", value: supplierName || "—" }] : []),
          ...(activeItemCount > 0 ? [{ label: "Items", value: `${activeItemCount} line${activeItemCount === 1 ? "" : "s"}` }] : []),
          { label: "Account", value: selectedAccount?.name ?? "—" },
        ]}
          total={{ label: isExpensePage ? "Amount paid" : "Amount", value: formatDraftAmount(amount, currency, exponent) }} />}
        submitLabel="Confirm and save"
        onSubmit={form.handleSubmit((values) => mutation.mutate(values), () => {
          setError("Review the amount, date and account before saving.");
        })}
        steps={[
          {
            label: "Category & amount",
            validate: () => form.trigger(["amount"]),
            sections: [
              ...(direction !== "transfer" ? [{ title: isExpensePage ? "Expense category" : "Income category", fields: categoryFields }] : []),
              { title: addAsItems ? "Items & total" : "Amount", fields: amountFields },
            ],
          },
          { label: "Contact & details", validate: () => form.trigger(["effective_date"]), fields: recordDetails },
          { label: "Payment", fields: <>{errorAlert}{paymentFields}</> },
        ]}
      />
    );
  }

  return (
    <Wrapper>
      {heading}
      {errorAlert}
      <form id={formId} noValidate className={bare ? "grid gap-5" : "mt-6 grid gap-5"}
        onSubmit={form.handleSubmit((values) => mutation.mutate(values))}>
        {recordTypeField}{amountFields}{paymentFields}
        {recordDetails}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">{actions}</div>
      </form>
    </Wrapper>
  );
}
