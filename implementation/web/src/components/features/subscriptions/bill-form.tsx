"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { AccountField, CategoryField, ContactField } from "@/components/pickers";
import { AppSwitch } from "@/components/ui/app-switch";
import { PermissionGuard } from "@/components/auth/can";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { FormGrid, RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { Page, PageHeader } from "@/components/ui/page";
import { billFrequencies, subscriptionsApi, subscriptionsKeys, type BillFields, type RecurringBill } from "@/lib/subscriptions";
import { MoneyField, NotesField, SelectField, TextInputField } from "../finance/fields";
import { today, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { billAmountInput, useBillAction } from "./bill-action";

const schema = z.object({
  name: z.string().trim().min(1, "Enter the bill name.").max(120),
  payee_name: z.string().trim().max(120),
  party: z.object({ id: z.string().regex(/^\d+$/), name: z.string() }).nullable(),
  amount: z.string().regex(/^(\d+(\.\d+)?)?$/, "Enter a valid amount."),
  amount_varies: z.boolean(),
  frequency: z.enum(["weekly", "monthly", "quarterly", "yearly", "custom_days"]),
  interval: z.string(),
  next_due_date: z.iso.date(),
  category_id: z.string().regex(/^\d+$/, "Choose an expense category."),
  default_money_account_id: z.string(),
  reminder_days: z.string().regex(/^\d{1,2}$/, "Enter a number from 0 to 90.").refine((value) => Number(value) <= 90, "Enter a number from 0 to 90."),
  end_date: z.union([z.literal(""), z.iso.date()]),
  notes: z.string().trim().max(2000),
}).superRefine((value, ctx) => {
  if (!value.amount_varies && !/[1-9]/.test(value.amount)) {
    ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter an amount greater than zero." });
  }
  if (value.frequency === "custom_days" && (!/^\d{1,4}$/.test(value.interval) || Number(value.interval) < 1 || Number(value.interval) > 3650)) {
    ctx.addIssue({ code: "custom", path: ["interval"], message: "Enter 1 to 3650 days." });
  }
  if (value.end_date && value.end_date < value.next_due_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "Choose a date on or after the next due date." });
  }
});

type Values = z.infer<typeof schema>;

function BillEditor({ workspaceId, currency, isBusiness, bill }: WorkspaceInfo & { bill?: RecurringBill }) {
  const router = useRouter();
  const onClose = () => router.push("/subscriptions");
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: bill?.name ?? "",
      payee_name: bill?.payee_name ?? "",
      party: bill?.party_id ? { id: String(bill.party_id), name: bill.payee_name ?? "Supplier" } : null,
      amount: bill && bill.amount_minor !== "0" ? billAmountInput(bill.amount_minor, bill.currency_exponent) : "",
      amount_varies: bill?.amount_varies ?? false,
      frequency: bill?.frequency ?? "monthly",
      interval: bill?.interval_days ? String(bill.interval_days) : "",
      next_due_date: bill?.next_due_date ?? today(),
      category_id: bill ? String(bill.category_id) : "",
      default_money_account_id: bill?.default_money_account_id ? String(bill.default_money_account_id) : "",
      reminder_days: String(bill?.remind_days_before ?? 3),
      end_date: bill?.end_date ?? "",
      notes: bill?.notes ?? "",
    },
  });
  const frequency = useWatch({ control: form.control, name: "frequency" });
  const amountVaries = useWatch({ control: form.control, name: "amount_varies" });
  const submit = useBillAction(workspaceId, (values: Values, key) => {
    const fields: BillFields = {
      name: values.name,
      payee_name: values.party?.name || values.payee_name,
      party_id: values.party ? Number(values.party.id) : undefined,
      category_id: Number(values.category_id),
      amount: values.amount,
      amount_varies: values.amount_varies,
      frequency: values.frequency,
      interval_days: values.frequency === "custom_days" ? Number(values.interval) : undefined,
      next_due_date: values.next_due_date,
      remind_days_before: Number(values.reminder_days),
      default_money_account_id: values.default_money_account_id ? Number(values.default_money_account_id) : undefined,
      end_date: values.end_date,
      notes: values.notes,
    };
    return bill ? subscriptionsApi.update(workspaceId, bill.id, { ...fields, expected_version: bill.version }, key)
      : subscriptionsApi.create(workspaceId, fields, key);
  }, bill ? "Bill updated" : "Bill added", onClose);

  const [name, amount, dueDate] = useWatch({ control: form.control, name: ["name", "amount", "next_due_date"] });
  const currencyCode = bill?.currency ?? currency;

  return (
    <RecordFormFlow title={bill ? "Edit bill" : "Add bill"} back={{ href: "/subscriptions", label: "Bills & subscriptions" }}
      aside={<SummaryPanel rows={[{ label: "Bill", value: name || "—" }, { label: "Next due", value: dueDate || "—" }]}
        total={{ label: "Amount", value: amount ? `${currencyCode} ${amount}` : amountVaries ? "Varies" : "—" }} />}
      pending={submit.isPending} submitLabel={bill ? "Save changes" : "Add bill"} onCancel={onClose}
      onSubmit={form.handleSubmit((values) => submit.mutate(values))}
      steps={[
        { label: "Bill and amount", validate: () => form.trigger(["name", "payee_name", "party", "category_id", "amount"]), fields: <>
          <TextInputField control={form.control} name="name" label="Bill name" placeholder="e.g. Internet" isRequired />
          <TextInputField control={form.control} name="payee_name" label="Payee (optional)" />
          {isBusiness && <ContactField control={form.control} name="party" workspaceId={workspaceId} kind="suppliers" label="Link supplier (optional)" />}
          <CategoryField control={form.control} name="category_id" workspaceId={workspaceId} direction="money_out" isRequired />
          <MoneyField control={form.control} name="amount" label={amountVaries ? "Estimated amount (optional)" : "Amount"} currency={bill?.currency ?? currency} exponent={bill?.currency_exponent} isRequired={!amountVaries} />
          <Controller control={form.control} name="amount_varies" render={({ field }) => (
            <AppSwitch label="Amount changes each time" isSelected={field.value} onChange={field.onChange} />
          )} />
          <AccountField control={form.control} name="default_money_account_id" workspaceId={workspaceId} label="Usual payment account (optional)" currency={bill?.currency ?? currency} />
        </> },
        { label: "Payment schedule", fields: <>
          <FormGrid>
            <SelectField control={form.control} name="frequency" label="How often?" options={[...billFrequencies]} isRequired />
            {frequency === "custom_days" && <TextInputField control={form.control} name="interval" label="Repeat every (days)" isRequired />}
            <TextInputField control={form.control} name="next_due_date" label="Next due date" type="date" isRequired />
            <TextInputField control={form.control} name="reminder_days" label="Remind me (days before)" />
            <TextInputField control={form.control} name="end_date" label="End date (optional)" type="date" />
          </FormGrid>
          <NotesField control={form.control} name="notes" label="Notes (optional)" />
        </> },
      ]}
    />
  );
}

function BillEditorRoute({ id, ...workspace }: WorkspaceInfo & { id?: number }) {
  const detail = useQuery({
    queryKey: subscriptionsKeys.detail(workspace.workspaceId, id ?? 0, 0),
    queryFn: () => subscriptionsApi.detail(workspace.workspaceId, id!, 0),
    enabled: id !== undefined,
  });

  if (id !== undefined && !detail.data) {
    return <Page><PageHeader title="Edit bill" />
      {detail.isError ? <Alert status="error" description={detail.error.message} /> :
        <div className="h-48 animate-pulse rounded-2xl bg-surface" aria-label="Loading bill" />}
    </Page>;
  }

  return <BillEditor {...workspace} bill={detail.data?.bill} />;
}

export function BillFormPage({ id }: { id?: number }) {
  return <WorkspaceGate>{(workspace) => (
    <PermissionGuard permission="money.create">
      <BillEditorRoute key={`${workspace.workspaceId}:${id ?? "new"}`} {...workspace} id={id} />
    </PermissionGuard>
  )}</WorkspaceGate>;
}
