"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Trash } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { usePermission } from "@/components/auth/can";
import { CategoryField, useOutlets } from "@/components/pickers";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSwitch } from "@/components/ui/app-switch";
import { ChoiceCards, FormGrid, FormPage, FormSection, FormStepBack, FormStepNext, StepNav, SummaryPanel, scrollFormToTop } from "@/components/ui/form-kit";
import { ListAddRow, ListItemRow, ListRowIconButton } from "@/components/ui/list-rows";
import { Page, PageHeader } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { budgetKeys, budgetPlansApi, minorForInput, repeatOptions, type BudgetPlan, type BudgetPlanValues } from "@/lib/budgets";
import { formatMinorAmount } from "@/lib/money";
import { MoneyField, NotesField, SelectField, TextInputField } from "../finance/fields";
import { today, useCategoryOptions, useFinanceAction, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const planSteps = [{ label: "Plan details" }, { label: "Budget period" }, { label: "Spending limits" }];

const periods = [
  { key: "weekly", label: "Weekly" }, { key: "monthly", label: "Monthly" },
  { key: "quarterly", label: "Quarterly" }, { key: "annual", label: "Yearly" },
  { key: "custom", label: "Custom dates" },
];

const lineSchema = z.object({
  type: z.enum(["category", "everything_else", "group"]),
  category: z.string(),
  group: z.string(),
  limit: z.string().regex(/^\d+(\.\d+)?$/, "Enter a valid amount.").refine((value) => /[1-9]/.test(value), "Enter a limit greater than zero."),
}).superRefine((line, ctx) => {
  if (line.type === "category" && !/^\d+$/.test(line.category)) {
    ctx.addIssue({ code: "custom", path: ["category"], message: "Choose an expense category." });
  }
});
type LineValues = z.infer<typeof lineSchema>;

const planSchema = z.object({
  name: z.string().trim().min(1, "Enter a plan name.").max(120),
  period: z.enum(["weekly", "monthly", "quarterly", "annual", "custom"]),
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  repeat: z.enum(["none", "weekly", "monthly", "quarterly", "yearly"]),
  carry_over: z.boolean(),
  outlet: z.string(),
  notes: z.string().trim().max(2000),
  lines: z.array(lineSchema).min(1, "Add at least one spending limit.").max(100),
}).superRefine((plan, ctx) => {
  if (plan.end_date < plan.start_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "Choose an end date on or after the start." });
  }
});
type PlanValues = z.infer<typeof planSchema>;

function lineIdentity(line: LineValues) {
  return line.type === "category" ? `category:${line.category}` : line.type === "group" ? `group:${line.group}` : "everything_else";
}

function currencyExponent(currency: string): number {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

function limitMinor(limit: string, exponent: number): bigint {
  const [whole = "0", fraction = ""] = limit.split(".");
  return BigInt(`${whole}${fraction.padEnd(exponent, "0").slice(0, exponent)}` || "0");
}

function LineSheet({ workspaceId, currency, exponent, initial, used, onSave, onClose }: {
  workspaceId: number;
  currency: string;
  exponent: number;
  initial?: LineValues;
  used: Set<string>;
  onSave: (line: LineValues) => void;
  onClose: () => void;
}) {
  const form = useForm<LineValues>({
    resolver: zodResolver(lineSchema),
    defaultValues: initial ?? { type: "category", category: "", group: "", limit: "" },
  });
  const type = useWatch({ control: form.control, name: "type" });
  const saveLine = form.handleSubmit((line) => {
    if (used.has(lineIdentity(line))) {
      form.setError("root", { message: "This budget already has a line for that spending." });
      return;
    }
    onSave(line);
  });
  return (
    <SideSheet isOpen title={initial ? "Edit line" : "Add a line"} onClose={onClose}
      footer={<>
        <AppButton label="Cancel" variant="ghost" onPress={onClose} />
        <AppButton label={initial ? "Save line" : "Add line"} type="submit" form="budget-line-form" />
      </>}
    >
      <form id="budget-line-form" className="grid gap-4" onSubmit={saveLine}>
        {initial?.type === "group" ? <p className="text-sm font-medium">{initial.group}</p> : (
          <Controller control={form.control} name="type" render={({ field }) => (
            <ChoiceCards label="What does this cover?" value={field.value} onChange={field.onChange}
              options={[{ key: "category", label: "Expense category" }, { key: "everything_else", label: "Everything else" }]} />
          )} />
        )}
        {type === "category" && <CategoryField control={form.control} name="category" workspaceId={workspaceId} direction="money_out" isRequired />}
        <MoneyField name="limit" control={form.control} currency={currency} exponent={exponent} label="Spending limit" isRequired />
        {form.formState.errors.root?.message && <Alert status="error" description={form.formState.errors.root.message} />}
      </form>
    </SideSheet>
  );
}

function PlanEditor({ workspaceId, currency, isBusiness, plan }: WorkspaceInfo & { plan?: BudgetPlan }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [editing, setEditing] = useState<number | "add" | null>(null);
  const currencyCode = plan?.currency ?? currency;
  const exponent = plan?.currency_exponent ?? currencyExponent(currencyCode);
  const start = `${today().slice(0, 7)}-01`;
  const first = new Date(`${start}T00:00:00Z`);
  const end = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const form = useForm<PlanValues>({
    resolver: zodResolver(planSchema),
    defaultValues: {
      name: plan?.name ?? "",
      period: plan?.period ?? "monthly",
      start_date: plan?.start_date ?? start,
      end_date: plan?.end_date ?? end,
      repeat: plan?.repeat ?? "none",
      carry_over: plan?.carry_over ?? false,
      outlet: String(plan?.outlet_id ?? 0),
      notes: plan?.notes ?? "",
      lines: plan?.lines.map((line) => ({
        type: line.category_group ? "group" : line.is_everything_else ? "everything_else" : "category",
        category: line.category_id ? String(line.category_id) : "",
        group: line.category_group ?? "",
        limit: minorForInput(line.limit_minor, exponent),
      })) ?? [],
    },
  });
  const { fields, append, update, remove } = useFieldArray({ control: form.control, name: "lines" });
  const lines = useWatch({ control: form.control, name: "lines" });
  const repeat = useWatch({ control: form.control, name: "repeat" });
  const categories = useCategoryOptions(workspaceId, "money_out");
  const outlets = useOutlets(workspaceId);
  const total = lines.reduce((sum, line) => sum + limitMinor(line.limit, exponent), BigInt(0));
  const save = useFinanceAction(workspaceId, (values: PlanValues, key) => {
    const body: BudgetPlanValues = {
      name: values.name,
      period: values.period,
      start_date: values.start_date,
      end_date: values.end_date,
      repeat: values.repeat,
      carry_over: values.repeat !== "none" && values.carry_over,
      outlet_id: Number(values.outlet) || undefined,
      notes: values.notes,
      status: "active",
      lines: values.lines.map((line) => ({
        category_id: line.type === "category" ? Number(line.category) : undefined,
        category_group: line.type === "group" ? line.group : undefined,
        is_everything_else: line.type === "everything_else",
        limit: line.limit,
      })),
    };
    return plan ? budgetPlansApi.update(workspaceId, plan.id, { ...body, expected_version: plan.version }, key)
      : budgetPlansApi.create(workspaceId, body, key);
  }, { success: "Budget plan saved", keepKeyOnError: true, onDone: () => router.push("/budgets") });
  const quickStart = useFinanceAction(workspaceId, (_: undefined, key) => budgetPlansApi.fromLastPeriod(workspaceId, "monthly", key), {
    success: "Budget draft created",
    keepKeyOnError: true,
    onDone: (result) => {
      if (result && typeof result === "object" && "id" in result) router.replace(`/budgets/${result.id}/edit`);
    },
  });

  const openStep = (next: number) => {
    setStep(next);
    scrollFormToTop();
  };
  const goTo = async (next: number) => {
    if (save.isPending || quickStart.isPending) return;
    for (let current = step; current < next; current++) {
      if (!await form.trigger(current === 1 ? "name" : ["start_date", "end_date"])) {
        openStep(current);
        return;
      }
    }
    openStep(next);
  };

  const submitPlan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending || quickStart.isPending) return;
    if (step === planSteps.length) {
      await form.handleSubmit((values) => save.mutate(values), (errors) => {
        if (errors.name) openStep(1);
        else if (errors.start_date || errors.end_date) openStep(2);
      })(event);
      return;
    }
    await goTo(step + 1);
  };

  return (
    <FormPage
      title={plan ? "Edit budget plan" : "New budget plan"}
      back={{ href: "/budgets", label: "Budgets" }}
      aside={<SummaryPanel rows={[{ label: "Budget lines", value: lines.length }]}
        total={{ label: "Total limit", value: formatMinorAmount(total.toString(), currencyCode, exponent) }} />}
      actions={<>
        <FormStepBack href="/budgets" disabled={save.isPending || quickStart.isPending}
          onBack={step > 1 ? () => openStep(step - 1) : undefined} />
        {step === planSteps.length
          ? <AppButton label="Save plan" type="submit" form="budget-plan-form" isLoading={save.isPending} isDisabled={quickStart.isPending} className="min-w-32" />
          : <FormStepNext form="budget-plan-form" disabled={quickStart.isPending} />}
      </>}
    >
      <StepNav steps={planSteps} current={step} onStep={goTo} canJump={Boolean(plan)} />
      <form id="budget-plan-form" noValidate onSubmit={submitPlan}>
        {step === 1 && <FormSection step={1} title="Plan details" action={!plan ? <AppButton variant="ghost" size="sm" label="Start from last month’s spending"
          isLoading={quickStart.isPending} isDisabled={save.isPending}
          onPress={() => quickStart.mutate(undefined)} /> : undefined}>
          <TextInputField control={form.control} name="name" label="Plan name" isRequired />
        </FormSection>}
        {step === 2 && <FormSection step={2} title="Budget period">
          <FormGrid>
            <SelectField control={form.control} name="period" label="Period" options={periods} />
            <SelectField control={form.control} name="repeat" label="Repeat" options={repeatOptions} />
            <TextInputField control={form.control} name="start_date" label="Start date" type="date" isRequired />
            <TextInputField control={form.control} name="end_date" label="End date" type="date" isRequired />
          </FormGrid>
          {repeat !== "none" && <Controller control={form.control} name="carry_over" render={({ field }) => (
            <AppSwitch label="Carry over what’s left" isSelected={field.value} onChange={field.onChange} />
          )} />}
          {isBusiness && <SelectField control={form.control} name="outlet" label="Outlet" options={[
            { key: "0", label: "All outlets" },
            ...(outlets.data ?? []).filter((outlet) => outlet.is_active).map((outlet) => ({ key: String(outlet.id), label: outlet.name })),
          ]} />}
          <NotesField control={form.control} name="notes" label="Notes (optional)" />
        </FormSection>}
        {step === 3 && <FormSection step={3} title="Spending limits">
          <ul className="divide-y divide-separator">
            {fields.map((field, index) => {
              const line = lines[index];
              if (!line) return null;
              const title = line.type === "everything_else" ? "Everything else" : line.type === "group" ? line.group :
                categories.find((category) => category.key === line.category)?.label ?? "Expense category";
              return <ListItemRow key={field.id} title={title}
                description={formatMinorAmount(limitMinor(line.limit, exponent).toString(), currencyCode, exponent)}
                onPress={() => setEditing(index)}
                trailing={<ListRowIconButton label={`Remove ${title}`} icon={<Trash />} tone="danger" onPress={() => remove(index)} />} />;
            })}
          </ul>
          <ListAddRow label="Add a line" isDisabled={fields.length >= 100} onPress={() => setEditing("add")} />
          {form.formState.errors.lines?.message && <Alert status="error" description={form.formState.errors.lines.message} />}
        </FormSection>}
      </form>
      {editing !== null && <LineSheet key={editing} workspaceId={workspaceId} currency={currencyCode} exponent={exponent}
        initial={typeof editing === "number" ? lines[editing] : undefined}
        used={new Set(lines.filter((_, index) => index !== editing).map(lineIdentity))}
        onClose={() => setEditing(null)}
        onSave={(line) => {
          if (editing === "add") append(line); else update(editing, line);
          form.clearErrors("lines");
          setEditing(null);
        }} />}
    </FormPage>
  );
}

function PlanEditorContent({ id, ...workspace }: WorkspaceInfo & { id?: number }) {
  const canWrite = usePermission("money.create");
  const existing = useQuery({
    queryKey: budgetKeys.detail(workspace.workspaceId, id ?? 0),
    queryFn: () => budgetPlansApi.detail(workspace.workspaceId, id!),
    enabled: Boolean(id) && canWrite,
  });
  if (!canWrite) return <Alert status="error" description="You do not have permission to edit budget plans." />;
  if (id && !existing.data) return (
    <Page><PageHeader title="Edit budget plan" />
      {existing.isError ? <Alert status="error" description={existing.error.message} /> : <div className="h-48 animate-pulse rounded-2xl bg-surface" aria-label="Loading plan" />}
    </Page>
  );
  return <PlanEditor key={id ?? "new"} {...workspace} plan={existing.data} />;
}

export function BudgetPlanFormPage({ id }: { id?: number }) {
  return <WorkspaceGate>{(workspace) => <PlanEditorContent key={`${workspace.workspaceId}:${id ?? "new"}`} {...workspace} id={id} />}</WorkspaceGate>;
}
