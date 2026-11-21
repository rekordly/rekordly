"use client";

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormPage, FormSection, SummaryPanel } from "@/components/ui/form-kit";
import { ListItemRow } from "@/components/ui/list-rows";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { StatusBadge, today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { majorToMinorBigInt, minorToMajorInput } from "@/lib/documents-editor";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

interface DraftPayLine {
  staff_member_id: number;
  staff_name: string;
  base_pay: string;
  bonus: string;
  paye: string;
  pension: string;
  nhf: string;
  other_deductions: string;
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
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);

  const activeStaffQuery = useQuery({
    queryKey: [...peopleKeys.staff(workspaceId), "active"],
    queryFn: () => peopleApi.listStaff(workspaceId, "active"),
    enabled: !isExisting,
  });

  const existingQuery = useQuery({
    queryKey: peopleKeys.payRun(workspaceId, payRunId ?? 0),
    queryFn: () => peopleApi.getPayRun(workspaceId, payRunId!),
    enabled: isExisting && Boolean(payRunId),
  });

  useEffect(() => {
    if (hydrated) return;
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
          base_pay: minorToMajorInput(l.base_pay_minor),
          bonus: minorToMajorInput(l.bonus_minor),
          paye: minorToMajorInput(l.paye_minor),
          pension: minorToMajorInput(l.pension_minor),
          nhf: minorToMajorInput(l.nhf_minor),
          other_deductions: minorToMajorInput(l.other_deductions_minor),
        })),
      );
      setHydrated(true);
    } else if (!isExisting && activeStaffQuery.data) {
      setLines(
        activeStaffQuery.data.map((st) => ({
          staff_member_id: st.id,
          staff_name: st.full_name,
          base_pay: minorToMajorInput(st.base_pay_minor),
          bonus: "",
          paye: "",
          pension: "",
          nhf: "",
          other_deductions: "",
        })),
      );
      setHydrated(true);
    }
  }, [hydrated, isExisting, existingQuery.data, activeStaffQuery.data]);

  const status = existingQuery.data?.pay_run.status ?? "draft";
  const isDraft = status === "draft";

  const totals = useMemo(() => {
    let gross = BigInt(0);
    let deductions = BigInt(0);
    for (const l of lines) {
      const g = majorToMinorBigInt(l.base_pay) + majorToMinorBigInt(l.bonus);
      const d =
        majorToMinorBigInt(l.paye) +
        majorToMinorBigInt(l.pension) +
        majorToMinorBigInt(l.nhf) +
        majorToMinorBigInt(l.other_deductions);
      gross += g;
      deductions += d;
    }
    return { gross, deductions, net: gross - deductions };
  }, [lines]);

  const fmt = (v: bigint) => formatMinorAmount(v.toString(), currency, 2);

  const linesPayload = () =>
    lines.map((l) => ({
      staff_member_id: l.staff_member_id,
      base_pay: l.base_pay || "0",
      bonus: l.bonus || "0",
      paye: l.paye || "0",
      pension: l.pension || "0",
      nhf: l.nhf || "0",
      other_deductions: l.other_deductions || "0",
    }));

  const saveDraftAction = useMutation({
    mutationFn: async () => {
      if (lines.length === 0) throw new Error("Add at least one active staff member first.");
      if (isExisting && payRunId) {
        return peopleApi.updatePayRunLines(workspaceId, payRunId, linesPayload());
      }
      return peopleApi.createPayRun(
        workspaceId,
        {
          period_start: periodStart,
          period_end: periodEnd,
          pay_date: payDate,
          currency,
          money_account_id: Number(moneyAccountId || accounts.data?.[0]?.id || 0),
          lines: linesPayload(),
        },
        createIdempotencyKey(),
      );
    },
    onSuccess: (detail) => {
      toast.success("Pay run saved");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRuns(workspaceId) });
      if (!isExisting) router.push(`/people/payroll/${detail.pay_run.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const payAction = useMutation({
    mutationFn: async () => {
      const accountId = Number(moneyAccountId || accounts.data?.[0]?.id || 0);
      if (!accountId) throw new Error("Choose an account to pay from");
      let targetId = payRunId;
      if (!targetId) {
        const created = await peopleApi.createPayRun(
          workspaceId,
          {
            period_start: periodStart,
            period_end: periodEnd,
            pay_date: payDate,
            currency,
            money_account_id: accountId,
            lines: linesPayload(),
          },
          createIdempotencyKey(),
        );
        targetId = created.pay_run.id;
      } else {
        await peopleApi.updatePayRunLines(workspaceId, targetId, linesPayload());
      }
      return peopleApi.payPayRun(workspaceId, targetId, { money_account_id: accountId, pay_date: payDate });
    },
    onSuccess: (detail) => {
      toast.success("Payroll paid and posted to your books");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRuns(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRun(workspaceId, detail.pay_run.id) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      router.push(`/people/payroll/${detail.pay_run.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const voidAction = useMutation({
    mutationFn: () => peopleApi.voidPayRun(workspaceId, payRunId!, "Voided from payroll page"),
    onSuccess: () => {
      toast.success("Pay run voided and reversed");
      setVoidOpen(false);
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRuns(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: peopleKeys.payRun(workspaceId, payRunId!) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  if (isExisting && existingQuery.isPending) {
    return <p className="py-12 text-center text-[14px] text-muted">Loading pay run…</p>;
  }
  if (isExisting && existingQuery.isError) {
    return <Alert status="danger" title="Could not load pay run" description="Please try again." />;
  }

  const editingLine = editingIdx !== null ? lines[editingIdx] : null;
  const updateEditingLine = (patch: Partial<DraftPayLine>) => {
    if (editingIdx === null) return;
    setLines((prev) => prev.map((l, idx) => (idx === editingIdx ? { ...l, ...patch } : l)));
  };

  return (
    <>
      <FormPage
        title={isExisting ? `Pay run #${payRunId}` : "New pay run"}
        description="Tap any staff member to add a bonus or statutory deductions (PAYE, pension, NHF)."
        back={{ href: "/people/payroll", label: "Back to payroll" }}
        aside={
          <SummaryPanel
            title="Payroll summary"
            rows={[
              { label: "Gross pay", value: fmt(totals.gross) },
              { label: "Deductions to remit", value: fmt(totals.deductions) },
            ]}
            total={{ label: "Net to pay staff", value: fmt(totals.net) }}
            note="Gross pay posts as Salaries and wages. Deductions sit as liabilities until remitted."
          />
        }
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isExisting && status === "paid" ? (
              <AppButton variant="danger-soft" label="Void pay run" onPress={() => setVoidOpen(true)} />
            ) : null}
            {isDraft ? (
              <>
                <AppButton variant="ghost" label="Save draft" isLoading={saveDraftAction.isPending} onPress={() => saveDraftAction.mutate()} />
                <AppButton variant="primary" label="Pay staff now" isLoading={payAction.isPending} onPress={() => payAction.mutate()} />
              </>
            ) : (
              <StatusBadge status={status} />
            )}
          </div>
        }
      >
        <FormSection step={1} title="Pay period & account">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <AppInput label="Period start" type="date" isDisabled={!isDraft} value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
            <AppInput label="Period end" type="date" isDisabled={!isDraft} value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
            <AppInput label="Pay date" type="date" isDisabled={!isDraft} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </div>
          <div className="mt-3 space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Pay from account</label>
            <select
              disabled={!isDraft}
              value={moneyAccountId || String(accounts.data?.[0]?.id ?? "")}
              onChange={(e) => setMoneyAccountId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              {(accounts.data ?? []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency})
                </option>
              ))}
            </select>
          </div>
        </FormSection>

        <FormSection step={2} title="Staff lines" description="Tap a person to adjust bonus or deductions.">
          {lines.length === 0 ? (
            <Alert
              status="info"
              title="No active staff found"
              description="Add your staff members on the Staff page first, then come back to run payroll."
            />
          ) : (
            <div className="space-y-2">
              {lines.map((l, idx) => {
                const gross = majorToMinorBigInt(l.base_pay) + majorToMinorBigInt(l.bonus);
                const ded =
                  majorToMinorBigInt(l.paye) +
                  majorToMinorBigInt(l.pension) +
                  majorToMinorBigInt(l.nhf) +
                  majorToMinorBigInt(l.other_deductions);
                const net = gross - ded;
                return (
                  <ListItemRow
                    key={l.staff_member_id}
                    title={l.staff_name}
                    meta={`Gross ${fmt(gross)}${ded > BigInt(0) ? ` · Deductions ${fmt(ded)}` : ""}`}
                    trailing={fmt(net)}
                    onPress={isDraft ? () => setEditingIdx(idx) : undefined}
                  />
                );
              })}
            </div>
          )}
        </FormSection>
      </FormPage>

      <SideSheet
        isOpen={editingLine !== null}
        onOpenChange={(open) => !open && setEditingIdx(null)}
        title={editingLine ? editingLine.staff_name : "Edit staff pay"}
        description="Adjust base pay, bonus, or statutory deductions for this period."
        footer={
          <div className="flex justify-end">
            <AppButton variant="primary" label="Done" onPress={() => setEditingIdx(null)} />
          </div>
        }
      >
        {editingLine ? (
          <div className="space-y-3">
            <MoneyInput label="Base pay" currency={currency} value={editingLine.base_pay} onValueChange={(v) => updateEditingLine({ base_pay: v })} />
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

      <ConfirmDialog
        isOpen={voidOpen}
        onOpenChange={setVoidOpen}
        title="Void this pay run?"
        description="A reversing ledger entry will be posted and your account balance will be restored."
        confirmLabel="Void pay run"
        isLoading={voidAction.isPending}
        onConfirm={() => voidAction.mutate()}
      />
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
