"use client";

import { PaymentFields } from "@/components/ui/payment-fields";

import { toast } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, ArrowsLeftRight, Money } from "@phosphor-icons/react";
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

const DIRECTION_OPTIONS = [
  { key: "money_in", label: "Income" },
  { key: "money_out", label: "Expense" },
  { key: "transfer", label: "Transfer" },
] as const;

function today() {
  return new Date().toISOString().slice(0, 10);
}

export type CaptureDirection = MoneyCaptureValues["direction"];

import { useJobCost } from "./jobs/job-cost-field";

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
  const { workspaceId } = useActiveWorkspace();

  if (workspaceId === null) {
    return (
      <Alert
        status="info"
        title="Choose a space first"
        description="Switch to Personal or Business to record money. All spaces is a read-only summary."
      />
    );
  }

  // Keyed by workspace: switching spaces resets the form, so accounts picked in
  // one workspace can never be submitted against another.
  return <CaptureForm key={workspaceId} workspaceId={workspaceId} onCreated={onCreated} onCancel={onCancel} bare={bare} recordPage={recordPage} initialDirection={initialDirection} initialJobId={initialJobId} businessExpense={businessExpense} />;
}

function CaptureForm({
  workspaceId,
  onCreated,
  onCancel,
  bare,
  recordPage,
  initialDirection,
  initialJobId,
  businessExpense,
}: {
  workspaceId: number;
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
  // Charges kept on the form (pre-filled from Settings → Charges, editable).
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

  const mutation = useMutation({
    mutationFn: async (values: MoneyCaptureValues) => {
      jobCost.check();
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
        purpose: values.purpose || "other",
        counterparty_name: values.counterparty_name || undefined,
        notes: values.notes || undefined,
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
          label={isExpensePage ? "Supplier" : "Customer or supplier"}
          placeholder={isExpensePage ? "Enter supplier name" : "Optional external party"}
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
            value={field.value}
            onChange={field.onChange}
            error={fieldState.error?.message}
            entryText={categoryEntry} onEntryTextChange={setCategoryEntry}
          />
        )}
      />
    </div>
  ) : null;

  const recordTypeField = <>
    {!recordPage && <Controller
      control={form.control}
      name="direction"
      render={({ field }) => (
        <div>
          <p className="mb-2 text-[13px] font-medium text-foreground">What happened?</p>
          <Segmented aria-label="Record type" options={DIRECTION_OPTIONS} value={field.value} onChange={(value) => { field.onChange(value); form.setValue("category_id", ""); setCategoryEntry(null); }} />
        </div>
      )}
    />}

  </>;

  const amountFields = <>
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

  </>;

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
          <AppInput label="Purpose" placeholder="What was this for?" value={field.value} onChange={(event) => field.onChange(event.target.value)} onBlur={field.onBlur} />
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
    return (
      <RecordFormFlow title={recordTitle} back={overview} pending={mutation.isPending}
        aside={<SummaryPanel rows={[
          ...(isExpensePage ? [{ label: "Supplier", value: supplierName || "—" }] : []),
          { label: "Account", value: selectedAccount?.name ?? "—" },
        ]}
          total={{ label: isExpensePage ? "Amount paid" : "Amount", value: formatDraftAmount(amount, currency, exponent) }} />}
        submitLabel="Confirm and save"
        onSubmit={form.handleSubmit((values) => mutation.mutate(values), () => {
          setError("Review the amount, date and account before saving.");
        })}
        steps={[
          {
            label: "Item & amount",
            validate: () => form.trigger(["amount"]),
            sections: [
              ...(direction !== "transfer" ? [{ title: isExpensePage ? "Expense item" : "Category and item", fields: categoryFields }] : []),
              { title: "Amount", fields: amountFields },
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
