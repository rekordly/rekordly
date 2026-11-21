"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { useOutlets } from "@/components/pickers";
import { FormDrawer } from "@/components/ui/form-drawer";
import { minorForInput, repeatOptions } from "@/lib/budgets";
import { targetMetrics, targetsApi, type BusinessTarget, type TargetStaff } from "@/lib/targets";
import { MoneyField, SelectField, TextInputField } from "../finance/fields";
import { today, useFinanceAction } from "../finance/shared";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a target name.").max(120),
  metric: z.enum(["sales", "gross_profit", "net_profit", "new_customers", "collections"]),
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  repeat: z.enum(["none", "weekly", "monthly", "quarterly", "yearly"]),
  amount: z.string().regex(/^\d+(\.\d+)?$/, "Enter a target amount.").refine((value) => /[1-9]/.test(value), "Enter an amount greater than zero."),
  outlet: z.string(),
  staff: z.string(),
}).superRefine((value, ctx) => {
  if (value.end_date < value.start_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "Choose a date on or after the start." });
  }
  if (value.metric === "new_customers" && !/^\d+$/.test(value.amount)) {
    ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter a whole number of customers." });
  }
});

type Values = z.infer<typeof schema>;

export function TargetForm({ workspaceId, currency, staff, target, onClose }: {
  workspaceId: number;
  currency: string;
  staff: TargetStaff[];
  target?: BusinessTarget;
  onClose: () => void;
}) {
  const start = `${today().slice(0, 7)}-01`;
  const first = new Date(`${start}T00:00:00Z`);
  const end = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: target?.name ?? "",
      metric: target?.metric ?? "sales",
      start_date: target?.start_date ?? start,
      end_date: target?.end_date ?? end,
      repeat: target?.repeat ?? "none",
      amount: target ? minorForInput(target.amount_minor, target.metric === "new_customers" ? 0 : target.currency_exponent) : "",
      outlet: String(target?.outlet_id ?? 0),
      staff: String(target?.staff_user_id ?? 0),
    },
  });
  const metric = useWatch({ control: form.control, name: "metric" });
  const outlets = useOutlets(workspaceId);
  const submit = useFinanceAction(workspaceId, (values: Values, key) => {
    const { outlet, staff: person, ...fields } = values;
    const body = { ...fields, outlet_id: Number(outlet), staff_user_id: Number(person) };
    return target ? targetsApi.update(workspaceId, target.id, { ...body, expected_version: target.version }, key)
      : targetsApi.create(workspaceId, body, key);
  }, { success: target ? "Target updated" : "Target added", keepKeyOnError: true, onDone: onClose });

  return (
    <FormDrawer
      isOpen size="lg" title={target ? "Edit target" : "Add target"}
      submitLabel={target ? "Save changes" : "Add target"}
      isSubmitting={submit.isPending}
      onOpenChange={(open) => { if (!open && !submit.isPending) onClose(); }}
      onSubmit={form.handleSubmit((values) => submit.mutate(values))}
    >
      <div className="grid gap-4">
        <TextInputField label="Target name" name="name" control={form.control} isRequired />
        <SelectField control={form.control} name="metric" label="Metric" options={[...targetMetrics]} isRequired />
        {metric === "new_customers"
          ? <TextInputField control={form.control} name="amount" label="Number of customers" isRequired />
          : <MoneyField control={form.control} name="amount" label="Target amount" currency={target?.currency ?? currency} exponent={target?.currency_exponent} isRequired />}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInputField control={form.control} name="start_date" label="Start date" type="date" isRequired />
          <TextInputField control={form.control} name="end_date" label="End date" type="date" isRequired />
        </div>
        <SelectField control={form.control} name="repeat" label="Repeat" options={repeatOptions} />
        <SelectField control={form.control} name="outlet" label="Outlet" options={[
          { key: "0", label: "All outlets" },
          ...(outlets.data ?? []).filter((outlet) => outlet.is_active).map((outlet) => ({ key: String(outlet.id), label: outlet.name })),
        ]} />
        <SelectField control={form.control} name="staff" label="Team member" options={[
          { key: "0", label: "All team members" },
          ...staff.map((member) => ({ key: String(member.user_id), label: member.display_name })),
        ]} />
      </div>
    </FormDrawer>
  );
}
