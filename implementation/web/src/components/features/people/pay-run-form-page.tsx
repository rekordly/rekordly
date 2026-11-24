"use client";

import { Check, DownloadSimple } from "@phosphor-icons/react";
import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { FormPage, FormSection, FormStepBack, FormStepNext, StepNav, useFormSteps, SummaryPanel } from "@/components/ui/form-kit";
import { ListItemRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { majorToMinorBigInt, minorToMajorInput } from "@/lib/documents-editor";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type PayItem } from "@/lib/people";
import { PayItemsFields, sumPayItems } from "./pay-items-fields";
import { downloadTransferList } from "./payroll-export";
import { createIdempotencyKey } from "@/lib/utils";

interface DraftPayLine {
  items: PayItem[];
  notes: string;
  staff_member_id: number;
  staff_name: string;
  base_pay: string;
  bonus: string;
  paye: string;
  pension: string;
  nhf: string;
  other_deductions: string;
}

function payLineAmounts(line: DraftPayLine, exponent: number) {
  const gross = majorToMinorBigInt(line.base_pay, exponent) + majorToMinorBigInt(line.bonus, exponent)
    + sumPayItems(line.items, "earning", exponent);
  const deductions = [line.paye, line.pension, line.nhf, line.other_deductions].reduce(
    (total, value) => total + majorToMinorBigInt(value, exponent), sumPayItems(line.items, "deduction", exponent),
  );
  return { gross, deductions, net: gross - deductions };
}


function PayRunFormContent({
  workspaceId,
  currency,
  payRunId,
}: {
  workspaceId: number;
  currency: string;
  payRunId?: number;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);
  const isExisting = Boolean(payRunId);

  const [periodStart, setPeriodStart] = useState(() => `${today().slice(0, 7)}-01`);
  const [periodEnd, setPeriodEnd] = useState(today());
  const [payDate, setPayDate] = useState(today());
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const [lines, setLines] = useState<DraftPayLine[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [seedPeriod, setSeedPeriod] = useState("");
  const [confirmedStaff, setConfirmedStaff] = useState<number[]>([]);
  const requestKey = useRef(createIdempotencyKey());
  const draftId = useRef<number | undefined>(undefined);

  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<DraftPayLine | null>(null);

  const activeStaffQuery = useQuery({
    queryKey: [...peopleKeys.staff(workspaceId), "active", periodEnd],
    queryFn: () => peopleApi.listStaff(workspaceId, "active", periodEnd),
    enabled: !isExisting && Boolean(periodEnd),
  });

  const existingQuery = useQuery({
    queryKey: peopleKeys.payRun(workspaceId, payRunId ?? 0),
    queryFn: () => peopleApi.getPayRun(workspaceId, payRunId!),
    enabled: isExisting && Boolean(payRunId),
  });

  const exponent = existingQuery.data?.pay_run.currency_exponent ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const input = (value: string | number | bigint) => minorToMajorInput(value.toString(), exponent);

  // Fill the form once from the loaded pay run, or from active staff for a new one.
  if (!hydrated) {
    if (isExisting && existingQuery.data) {
      const { pay_run, lines: existingLines } = existingQuery.data;
      setPeriodStart(String(pay_run.period_start).slice(0, 10));
      setPeriodEnd(String(pay_run.period_end).slice(0, 10));
      setPayDate(String(pay_run.pay_date).slice(0, 10));
      if (pay_run.money_account_id) setMoneyAccountId(String(pay_run.money_account_id));
      setLines(
        existingLines.map((l) => ({
          staff_member_id: l.staff_member_id,
          staff_name: l.staff_name,
          base_pay: input(l.base_pay_minor),
          items: l.items ?? [],
          notes: l.notes ?? "",
          bonus: input(BigInt(l.bonus_minor) - sumPayItems(l.items ?? [], "earning", exponent)),
          paye: input(l.paye_minor),
          pension: input(l.pension_minor),
          nhf: input(l.nhf_minor),
          other_deductions: input(BigInt(l.other_deductions_minor) - sumPayItems(l.items ?? [], "deduction", exponent)),
        })),
      );
      setHydrated(true);
    }
  }
  if (!isExisting && activeStaffQuery.data && seedPeriod !== periodEnd) {
      setLines(
        activeStaffQuery.data.map((st) => ({
          staff_member_id: st.id,
          staff_name: st.full_name,
          base_pay: st.pay_setup?.base_pay ?? input(st.base_pay_minor),
          items: st.pay_setup?.items ?? [],
          notes: "",
          bonus: "",
          paye: st.pay_setup?.withhold_paye ? st.pay_setup.paye : "",
          pension: st.pay_setup?.pension ?? "",
          nhf: st.pay_setup?.nhf ?? "",
          other_deductions: st.pay_setup?.other_deductions ?? "",
        })),
      );
      setSeedPeriod(periodEnd);
      setConfirmedStaff([]);
  }

  const status = existingQuery.data?.pay_run.status ?? "draft";
  const isDraft = status === "draft";

  const totals = useMemo(() => {
    let gross = BigInt(0);
    let deductions = BigInt(0);
    for (const l of lines) {
      const amounts = payLineAmounts(l, exponent);
      gross += amounts.gross;
      deductions += amounts.deductions;
    }
    return { gross, deductions, net: gross - deductions };
  }, [lines, exponent]);

  const fmt = (v: bigint) => formatMinorAmount(v.toString(), currency, exponent);
  const selectedNet = lines.filter((line) => confirmedStaff.includes(line.staff_member_id))
    .reduce((sum, line) => sum + payLineAmounts(line, exponent).net, BigInt(0));

  const linesPayload = () =>
    lines.map((l) => ({
      staff_member_id: l.staff_member_id,
      base_pay: l.base_pay || "0",
      items: l.items,
      notes: l.notes,
      bonus: l.bonus || "0",
      paye: l.paye || "0",
      pension: l.pension || "0",
      nhf: l.nhf || "0",
      other_deductions: l.other_deductions || "0",
    }));

  const steps = [
    { label: "Pay period", description: "Start and end dates" },
    { label: "Staff pay", description: "Pay and deductions" },
    { label: "Payment", description: "Date and account" },
  ];
  const flow = useFormSteps((step) => {
    if (!isDraft) return true;
    const error = step === 1 && (!periodStart || !periodEnd || periodStart > periodEnd)
      ? "Choose a valid pay period."
      : step === 1 && !isExisting && seedPeriod !== periodEnd ? "Wait for the pay setup for this period to load."
        : step === 2 && !lines.length ? "Add at least one active staff member." : "";
    if (error) toast.danger(error);
    return !error;
  });

  const saveDraft = async () => {
    if (!lines.length) throw new Error("Add at least one active staff member first.");
    const id = payRunId ?? draftId.current;
    const settings = { pay_date: payDate, money_account_id: Number(moneyAccountId || 0) };
    if (id) return peopleApi.updatePayRunLines(workspaceId, id, linesPayload(), settings);
    const detail = await peopleApi.createPayRun(workspaceId, {
      period_start: periodStart, period_end: periodEnd, currency, ...settings, lines: linesPayload(),
    }, requestKey.current);
    draftId.current = detail.pay_run.id;
    return detail;
  };

  const refresh = (id: number) => {
    void queryClient.invalidateQueries({ queryKey: peopleKeys.payRuns(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: peopleKeys.payRun(workspaceId, id) });
  };

  const saveDraftAction = useMutation({
    mutationFn: saveDraft,
    onSuccess: (detail) => {
      toast.success("Pay run saved");
      refresh(detail.pay_run.id);
      if (!isExisting) router.push(`/people/payroll/${detail.pay_run.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const bankExport = useMutation({
    mutationFn: async () => {
      const detail = await saveDraft();
      const id = detail.pay_run.id;
      refresh(id);
      if (!isExisting) router.push(`/people/payroll/${id}`);
      await downloadTransferList(workspaceId, id, exponent);
    },
    onSuccess: () => toast.success("Transfer list downloaded"),
    onError: (err: Error) => toast.danger(err.message),
  });

  const payAction = useMutation({
    mutationFn: async () => {
      if (!moneyAccountId) throw new Error("Choose an account to pay from.");
      if (!payDate) throw new Error("Choose the date the payment cleared.");
      if (!confirmedStaff.length) throw new Error("Select the staff whose payments cleared.");
      const draft = await saveDraft();
      refresh(draft.pay_run.id);
      return peopleApi.payPayRun(workspaceId, draft.pay_run.id, {
        money_account_id: Number(moneyAccountId), pay_date: payDate, staff_ids: confirmedStaff,
      });
    },
    onSuccess: (detail) => {
      toast.success(detail.remaining_run_id ? "Payments recorded. Unpaid staff are in a separate draft." : "Payroll payment recorded");
      refresh(detail.pay_run.id);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      setConfirmedStaff([]);
      router.push(`/people/payroll/${detail.remaining_run_id ?? detail.pay_run.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });


  if (isExisting && existingQuery.isPending) {
    return <p className="py-12 text-center text-[14px] text-muted">Loading pay run…</p>;
  }
  if (isExisting && existingQuery.isError) {
    return <Alert status="error" title="Could not load pay run" description="Please try again." />;
  }

  if (isExisting && !isDraft) {
    return (
      <Alert
        status="info"
        title="This pay run is already paid"
        description={<Link href={`/people/payroll/${payRunId}`} className="font-semibold text-primary hover:underline">Open the pay run</Link>}
      />
    );
  }

  const pending = saveDraftAction.isPending || bankExport.isPending || payAction.isPending;
  const editingLine = editingIdx !== null ? (editDraft ?? lines[editingIdx]) : null;
  const openLine = (index: number) => { setEditingIdx(index); setEditDraft(lines[index]); };
  const closeLine = () => { setEditingIdx(null); setEditDraft(null); };
  const updateEditingLine = (patch: Partial<DraftPayLine>) => setEditDraft((current) => (current ? { ...current, ...patch } : current));
  const saveLine = () => {
    if (editingIdx !== null && editDraft) setLines((prev) => prev.map((line, index) => (index === editingIdx ? editDraft : line)));
    closeLine();
  };

  return (
    <>
      <FormPage
        title={isExisting ? `Pay run #${payRunId}` : "New pay run"}
        back={isExisting ? { href: `/people/payroll/${payRunId}`, label: "Pay run" } : { href: "/people/payroll", label: "Payroll" }}
        aside={
          <SummaryPanel
            title="Payroll summary"
            rows={[
              { label: "Gross pay", value: fmt(totals.gross) },
              { label: "Deductions to remit", value: fmt(totals.deductions) },
            ]}
            total={{ label: "Net to pay staff", value: fmt(totals.net) }}
          />
        }
        actions={<>
          <FormStepBack href="/people/payroll" onBack={flow.step > 1 ? () => flow.goTo(flow.step - 1) : undefined}
            disabled={pending} />
          {flow.step < steps.length && <FormStepNext onNext={() => flow.goTo(flow.step + 1)} />}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isDraft && flow.step === steps.length ? (
              <>
                <AppButton variant="ghost" label="Save draft" isDisabled={pending} isLoading={saveDraftAction.isPending} onPress={() => { if (flow.validateAll(steps.length)) saveDraftAction.mutate(); }} />
                <AppButton variant="primary" label="Record payroll payment" isDisabled={pending || !confirmedStaff.length} isLoading={payAction.isPending} onPress={() => { if (flow.validateAll(steps.length)) payAction.mutate(); }} />
              </>
            ) : (
              isDraft ? null : <StatusBadge status={status} />
            )}
          </div>
        </>}
      >
        <StepNav steps={steps} current={flow.step} onStep={flow.goTo} canJump={isExisting} />
        {flow.step === 1 && <FormSection title="Pay period">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppInput label="Period start" type="date" isDisabled={isExisting} value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
            <AppInput label="Period end" type="date" isDisabled={isExisting} value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
          </div>
        </FormSection>}

        {flow.step === 2 && <FormSection title="Staff pay">
          {lines.length === 0 ? (
            <Alert
              status="info"
              title="No active staff found"
              description="Add staff on the Staff page first."
            />
          ) : (
            <div className="space-y-2">
              {lines.map((l, idx) => {
                const { gross, deductions: ded, net } = payLineAmounts(l, exponent);
                return (
                  <ListItemRow
                    key={l.staff_member_id}
                    title={l.staff_name}
                    description={`Gross ${fmt(gross)}${ded > BigInt(0) ? ` · Deductions ${fmt(ded)}` : ""}`}
                    trailing={fmt(net)}
                    onPress={() => openLine(idx)}
                  />
                );
              })}
            </div>
          )}
        </FormSection>}
        {flow.step === 3 && <FormSection title="Payment">
            <AppInput label="Pay date" type="date" isDisabled={!isDraft} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          {isDraft ? <PaymentAccountPicker workspaceId={workspaceId} currency={currency} label="Pay from account"
              value={moneyAccountId} onChange={setMoneyAccountId} isRequired /> : <p className="text-sm text-muted">Payment account: {accounts.options.find((option) => option.key === moneyAccountId)?.label ?? "—"}</p>}
          {isDraft && <>
            <AppButton variant="secondary" startContent={<DownloadSimple />} label="Download transfer list" isDisabled={pending}
              isLoading={bankExport.isPending} onPress={() => { if (flow.validateAll(steps.length)) bankExport.mutate(); }} />
            <div className="flex items-center justify-between gap-3 pt-2">
              <p className="text-[13px] font-medium">Whose payment cleared?</p>
              <button type="button" className="cursor-pointer text-[13px] font-semibold text-primary hover:underline"
                onClick={() => setConfirmedStaff(confirmedStaff.length === lines.length ? [] : lines.map((line) => line.staff_member_id))}>
                {confirmedStaff.length === lines.length ? "Clear all" : "Select all"}
              </button>
            </div>
            <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">
              {lines.map((line) => {
                const checked = confirmedStaff.includes(line.staff_member_id);
                return (
                  <li key={line.staff_member_id}>
                    <button type="button" aria-pressed={checked}
                      onClick={() => setConfirmedStaff((current) => checked ? current.filter((id) => id !== line.staff_member_id) : [...current, line.staff_member_id])}
                      className={`flex w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors ${checked ? "bg-primary-soft" : "bg-surface hover:bg-surface-secondary"}`}>
                      <span className={`grid size-5 shrink-0 place-items-center rounded-md border ${checked ? "border-primary bg-primary text-white" : "border-border"}`}>
                        {checked ? <Check size={12} weight="bold" aria-hidden="true" /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{line.staff_name}</span>
                      <span className="shrink-0 text-[14px] font-semibold tabular">{fmt(payLineAmounts(line, exponent).net)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between rounded-xl bg-surface-secondary px-4 py-3">
              <span className="text-[13px] text-muted">Selected</span>
              <span className="text-[16px] font-bold tabular">{fmt(selectedNet)}</span>
            </div>
          </>}
        </FormSection>}

      </FormPage>

      <SideSheet
        isOpen={editingLine !== null}
        onClose={closeLine}
        title={editingLine ? editingLine.staff_name : "Staff pay"}
        footer={
          isDraft ? (
            <div className="flex justify-end gap-2">
              <AppButton variant="ghost" label="Cancel" onPress={closeLine} />
              <AppButton label="Save" onPress={saveLine} />
            </div>
          ) : (
            <div className="flex justify-end">
              <AppButton variant="ghost" label="Close" onPress={closeLine} />
            </div>
          )
        }
      >
        {editingLine && !isDraft && <div className="space-y-2">
          {editingLine.items.map((item, index) => <p key={index} className="text-sm">{item.name} · {item.kind} · {fmt(majorToMinorBigInt(item.amount, exponent))}</p>)}
          {editingLine.notes && <p className="text-sm">{editingLine.notes}</p>}
          <p className="font-medium">Net pay {fmt(payLineAmounts(editingLine, exponent).net)}</p>
        </div>}
        {editingLine && isDraft ? (
          <div className="space-y-3">
            <MoneyInput label="Base pay" currency={currency} value={editingLine.base_pay} onValueChange={(v) => updateEditingLine({ base_pay: v })} />
            <PayItemsFields currency={currency} items={editingLine.items} onChange={(items) => updateEditingLine({ items })} />
            <AppInput label="Note" placeholder="Optional" value={editingLine.notes} onChange={(e) => updateEditingLine({ notes: e.target.value })} />
            <MoneyInput label="Bonus / overtime" currency={currency} value={editingLine.bonus} onValueChange={(v) => updateEditingLine({ bonus: v })} placeholder="0.00" />
            <div className="border-t border-border/50 pt-3 space-y-3">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Deductions</p>
              <MoneyInput label="PAYE tax" currency={currency} value={editingLine.paye} onValueChange={(v) => updateEditingLine({ paye: v })} placeholder="0.00" />
              <MoneyInput label="Pension" currency={currency} value={editingLine.pension} onValueChange={(v) => updateEditingLine({ pension: v })} placeholder="0.00" />
              <MoneyInput label="NHF" currency={currency} value={editingLine.nhf} onValueChange={(v) => updateEditingLine({ nhf: v })} placeholder="0.00" />
              <MoneyInput label="Other deductions" currency={currency} value={editingLine.other_deductions} onValueChange={(v) => updateEditingLine({ other_deductions: v })} placeholder="0.00" />
            </div>
          </div>
        ) : null}
      </SideSheet>

    </>
  );
}

export function PayRunFormPage({ payRunId }: { payRunId?: number }) {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => (
        <PayRunFormContent
          key={`${workspace.workspaceId}-${payRunId ?? "new"}`}
          workspaceId={workspace.workspaceId}
          currency={workspace.currency}
          payRunId={payRunId}
        />
      )}
    </WorkspaceGate>
  );
}
