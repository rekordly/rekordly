"use client";

import { CalendarBlank, Pause, PencilSimple, Play, Stop } from "@phosphor-icons/react";
import { HeaderActions } from "@/components/ui/actions-menu";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { ListItemRow } from "@/components/ui/list-rows";
import { DetailList, StatusPill } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { billFrequencies, subscriptionsApi, subscriptionsKeys, type RecurringBill } from "@/lib/subscriptions";
import { useBillAction } from "./bill-action";

type Confirm = "skip" | "end" | null;

export function BillDetailSheet({ workspaceId, id, name, canWrite, onClose, onPay, onEdit }: {
  workspaceId: number;
  id: number;
  name: string;
  canWrite: boolean;
  onClose: () => void;
  onPay: (bill: RecurringBill) => void;
  onEdit: (bill: RecurringBill) => void;
}) {
  const [cursors, setCursors] = useState([0]);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const before = cursors.at(-1) ?? 0;
  const detail = useQuery({
    queryKey: subscriptionsKeys.detail(workspaceId, id, before),
    queryFn: () => subscriptionsApi.detail(workspaceId, id, before),
  });
  const bill = detail.data ? {
    ...detail.data.bill,
    last_payment: detail.data.payments.find((payment) => payment.status === "paid") ?? detail.data.bill.last_payment,
  } : undefined;
  const closeConfirmation = () => { setConfirm(null); setCursors([0]); };
  const skip = useBillAction(workspaceId, (current: RecurringBill, key) =>
    subscriptionsApi.skip(workspaceId, current.id, current.next_due_date, key), "Due date skipped", closeConfirmation);
  const change = useBillAction(workspaceId, (current: RecurringBill, key) =>
    subscriptionsApi.update(workspaceId, current.id, {
      status: confirm === "end" ? "ended" : current.status === "active" ? "paused" : "active",
      expected_version: current.version,
    }, key), confirm === "end" ? "Bill ended" : bill?.status === "active" ? "Bill paused" : "Bill resumed", closeConfirmation);

  const busy = skip.isPending || change.isPending;
  const next = detail.data?.next_before_id;
  const title = confirm === "skip" ? "Skip this due date?" : confirm === "end" ? "End this bill?" : name;
  const close = () => { if (!busy) onClose(); };
  return (
    <SideSheet
      isOpen
      title={title}
      onClose={close}
      onBack={confirm && !busy ? closeConfirmation : undefined}
      footer={confirm && bill ? <>
        <AppButton variant="ghost" label="Cancel" isDisabled={busy} onPress={closeConfirmation} />
        <AppButton label={confirm === "skip" ? "Skip due date" : "End bill"} isLoading={busy}
          variant={confirm === "end" ? "danger" : "primary"}
          onPress={() => { if (confirm === "skip") skip.mutate(bill); else change.mutate(bill); }} />
      </> : <>
        <div className="w-full space-y-3">
          {bill && <div className="flex flex-wrap justify-between gap-2 text-sm">
            <span className="text-muted">Bill amount</span>
            <span className="tabular font-semibold">{bill.amount_minor === "0" ? "Varies" : formatMinorAmount(bill.amount_minor, bill.currency, bill.currency_exponent)}</span>
          </div>}
          <div className="flex justify-end gap-2">
            <AppButton variant="ghost" label="Close" isDisabled={busy} onPress={close} />
            {canWrite && bill?.status === "active" && <AppButton label="Record payment" isDisabled={busy} onPress={() => onPay(bill)} />}
          </div>
        </div>
      </>}
    >
      {confirm === "skip" && <p className="text-sm text-muted">Move to the next due date without recording a payment.</p>}
      {confirm === "end" && <p className="text-sm text-muted">Stop future due dates and reminders. Past payments stay in your records.</p>}
      {!confirm && (detail.isError
        ? <Alert status="error" description={detail.error.message} />
        : !bill ? <div className="h-36 animate-pulse rounded-xl bg-surface" aria-label="Loading bill" />
        : (
          <div className="grid gap-5">
            <DetailList items={[
              { label: "Supplier", value: bill.payee_name, hidden: !bill.payee_name },
              { label: "Status", value: <StatusPill tone={bill.status === "active" ? "success" : "neutral"}>{bill.status === "active" ? "Active" : bill.status === "paused" ? "Paused" : "Ended"}</StatusPill> },
              { label: "Frequency", value: bill.frequency === "custom_days" ? `Every ${bill.interval_days} days` : billFrequencies.find((item) => item.key === bill.frequency)?.label },
              { label: "Next due", value: formatDate(bill.next_due_date), hidden: bill.status === "ended" },
              { label: "Notes", value: bill.notes, hidden: !bill.notes },
            ]} />
            {canWrite && bill.status !== "ended" && (
              <HeaderActions items={[
                { key: "edit", label: "Edit bill", icon: <PencilSimple />, disabled: busy, onClick: () => onEdit(bill) },
                { key: "pause", label: bill.status === "active" ? "Pause bill" : "Resume bill",
                  icon: bill.status === "active" ? <Pause /> : <Play />, disabled: busy, onClick: () => change.mutate(bill) },
                bill.status === "active" && { key: "skip", label: "Skip due date", icon: <CalendarBlank />, disabled: busy, onClick: () => setConfirm("skip") },
                { key: "end", label: "End bill", icon: <Stop />, danger: true, disabled: busy, onClick: () => setConfirm("end") },
              ]} />
            )}
            <section>
              <h3 className="mb-2 font-semibold">Payment history</h3>
              {detail.data?.payments.length ? (
                <ul className="divide-y divide-separator">
                  {detail.data.payments.map((payment) => (
                    <ListItemRow key={payment.id}
                      title={payment.status === "paid" ? formatMinorAmount(payment.amount_minor, bill.currency, bill.currency_exponent) : "Skipped"}
                      description={payment.status === "paid" ? `Paid ${formatDate(payment.paid_date)}` : `Due ${formatDate(payment.due_date)}`}
                      trailing={<StatusPill tone={payment.status === "paid" ? "success" : "neutral"}>{payment.status === "paid" ? "Paid" : "Skipped"}</StatusPill>}
                    />
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">No payments yet.</p>}
              {(cursors.length > 1 || next) && (
                <div className="mt-3 flex justify-end gap-2">
                  <AppButton size="sm" variant="ghost" label="Previous" isDisabled={cursors.length < 2} onPress={() => setCursors(cursors.slice(0, -1))} />
                  <AppButton size="sm" variant="secondary" label="Next" isDisabled={!next} onPress={() => { if (next) setCursors([...cursors, next]); }} />
                </div>
              )}
            </section>
          </div>
        ))}
    </SideSheet>
  );
}
