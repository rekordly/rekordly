"use client";

// Opening a till (outlet, opening cash, cash account) and closing it with a cash count.

import { CashRegister, Storefront } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { majorToMinor, PAYMENT_METHOD_LABELS, posApi, posKeys, type PosSessionSummary } from "@/lib/pos";
import type { InventoryOutlet, MoneyAccount } from "@/types/finance";

export function OpenTill({
  workspaceId,
  currency,
  outlets,
  accounts,
  outletId,
  onOutletChange,
  onOpened,
}: {
  workspaceId: number;
  currency: string;
  outlets: InventoryOutlet[];
  accounts: MoneyAccount[];
  outletId: number | undefined;
  onOutletChange: (id: number) => void;
  onOpened: (summary: PosSessionSummary) => void;
}) {
  const cashAccounts = accounts.filter((a) => a.is_active && a.account_type === "cash" && a.currency === currency);
  const [float, setFloat] = useState("");
  const [cashAccountId, setCashAccountId] = useState<string>("");
  const chosenCash = cashAccountId || (cashAccounts[0] ? String(cashAccounts[0].id) : "");
  const queryClient = useQueryClient();

  const open = useMutation({
    mutationFn: () =>
      posApi.openSession(workspaceId, {
        outlet_id: outletId ?? 0,
        opening_float: float || "0",
        cash_account_id: chosenCash ? Number(chosenCash) : undefined,
      }),
    onSuccess: (summary) => {
      void queryClient.invalidateQueries({ queryKey: posKeys.all(workspaceId) });
      onOpened(summary);
    },
    onError: (error: Error) => toast.danger(error.message),
  });

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-8">
        <span className="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary">
          <CashRegister size={30} weight="duotone" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-[22px] font-bold tracking-[-0.02em]">Open the till</h1>
        <p className="mt-1 text-[14px] text-muted">Count the cash in the drawer before your first sale.</p>
        <div className="mt-6 grid gap-4">
          <AppSelect
            label="Outlet"
            options={outlets.filter((o) => o.is_active).map((o) => ({ key: String(o.id), label: o.name, icon: <Storefront size={16} aria-hidden="true" /> }))}
            selectedKey={outletId ? String(outletId) : undefined}
            onSelectionChange={(key) => onOutletChange(Number(key))}
            placeholder="Choose an outlet"
          />
          <MoneyInput label="Cash in the drawer" value={float} onValueChange={setFloat} currency={currency} placeholder="0.00" />
          {cashAccounts.length > 1 ? (
            <AppSelect
              label="Cash account"
              options={cashAccounts.map((a) => ({ key: String(a.id), label: a.name }))}
              selectedKey={chosenCash}
              onSelectionChange={setCashAccountId}
            />
          ) : null}
          {cashAccounts.length === 0 ? (
            <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]">Add a cash account in Money first. Cash sales go into it.</p>
          ) : null}
          <AppButton size="lg" label="Open till" isLoading={open.isPending} isDisabled={!outletId || cashAccounts.length === 0} onPress={() => open.mutate()} />
        </div>
      </div>
    </div>
  );
}

export function CloseTillSheet({
  workspaceId,
  summary,
  isOpen,
  onClose,
  onClosed,
}: {
  workspaceId: number;
  summary: PosSessionSummary;
  isOpen: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { session } = summary;
  const exp = session.currency_exponent;
  const money = (minor: string | bigint) => formatMinorAmount(minor.toString(), session.currency, exp);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<PosSessionSummary | null>(null);
  const queryClient = useQueryClient();

  // Fresh figures each time the sheet opens.
  const live = useQuery({
    queryKey: [...posKeys.all(workspaceId), "summary", session.id],
    queryFn: () => posApi.session(workspaceId, session.id),
    enabled: isOpen && !result,
    initialData: summary,
  });
  const figures = result ?? live.data ?? summary;
  const expected = BigInt(figures.expected_cash_minor);
  const difference = counted ? majorToMinor(counted, exp) - expected : null;

  const [confirmClose, setConfirmClose] = useState(false);
  const close = useMutation({
    mutationFn: () => posApi.closeSession(workspaceId, session.id, { counted_cash: counted, note: note || undefined }),
    onSuccess: (closed) => {
      setConfirmClose(false);
      setResult(closed);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (error: Error) => toast.danger(error.message),
  });

  const finished = result !== null;
  const shownDifference = finished ? BigInt(result.session.difference_minor ?? "0") : difference;
  const diffTone = shownDifference === null || shownDifference === BigInt(0) ? "text-foreground" : shownDifference > BigInt(0) ? "text-primary" : "text-danger";
  const diffLabel = shownDifference === null ? "—" : shownDifference === BigInt(0) ? "Balanced" : shownDifference > BigInt(0) ? `${money(shownDifference)} over` : `${money(-shownDifference)} short`;

  const row = "flex items-center justify-between gap-3 py-2 text-[14px]";
  return (
    <>
    <SideSheet
      isOpen={isOpen}
      onClose={() => (finished ? onClosed() : onClose())}
      title={finished ? "Till closed" : "Close till"}
      description={`${session.outlet_name} · opened ${new Date(session.opened_at).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}`}
      footer={
        finished ? (
          <AppButton label="Done" onPress={onClosed} />
        ) : (
          <>
            <AppButton variant="ghost" label="Cancel" onPress={onClose} />
            <AppButton label="Close till" isLoading={close.isPending} isDisabled={!counted} onPress={() => setConfirmClose(true)} />
          </>
        )
      }
    >
      <div className="grid gap-5">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-surface-secondary p-3">
            <p className="text-[12px] text-muted">Sales</p>
            <p className="tabular text-[18px] font-bold">{figures.sales_count}</p>
          </div>
          <div className="rounded-2xl bg-surface-secondary p-3">
            <p className="text-[12px] text-muted">Total sold</p>
            <p className="tabular text-[18px] font-bold">{money(figures.sales_total_minor)}</p>
          </div>
        </div>

        <div>
          <p className="mb-1 text-[13px] font-semibold">By payment</p>
          <div className="divide-y divide-separator">
            {figures.payments.length === 0 ? <p className="py-2 text-[14px] text-muted">No sales yet.</p> : null}
            {figures.payments.map((p) => (
              <div key={p.method} className={row}>
                <span>{PAYMENT_METHOD_LABELS[p.method]} <span className="text-muted">· {p.count}</span></span>
                <span className="tabular font-semibold">{money(p.total_minor)}</span>
              </div>
            ))}
            {figures.refunds.map((r) => (
              <div key={`r-${r.method}`} className={row}>
                <span>{PAYMENT_METHOD_LABELS[r.method]} refunds <span className="text-muted">· {r.count}</span></span>
                <span className="tabular font-semibold text-danger">-{money(r.total_minor)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-border p-4">
          <div className={row}><span className="text-muted">Opening cash</span><span className="tabular">{money(session.opening_float_minor)}</span></div>
          <div className={row}><span className="text-muted">Cash sales</span><span className="tabular">{money(figures.cash_sales_minor)}</span></div>
          {BigInt(figures.cash_refunds_minor) > BigInt(0) ? <div className={row}><span className="text-muted">Cash refunds</span><span className="tabular">-{money(figures.cash_refunds_minor)}</span></div> : null}
          <div className={`${row} border-t border-separator font-bold`}><span>Expected cash</span><span className="tabular">{money(figures.expected_cash_minor)}</span></div>
        </div>

        {finished ? (
          <div className={row}><span className="text-muted">Counted</span><span className="tabular font-semibold">{money(result.session.counted_cash_minor ?? "0")}</span></div>
        ) : (
          <>
            <MoneyInput label="Cash counted" value={counted} onValueChange={setCounted} currency={session.currency} exponent={exp} placeholder="0.00" autoFocus />
            <AppInput label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
          </>
        )}
        <div className="flex items-center justify-between rounded-2xl bg-surface-secondary px-4 py-3">
          <span className="text-[14px] font-semibold">Difference</span>
          <span className={`tabular text-[16px] font-bold ${diffTone}`}>{diffLabel}</span>
        </div>
      </div>
    </SideSheet>
    <ConfirmDialog isOpen={confirmClose} onOpenChange={(open) => { if (!close.isPending) setConfirmClose(open); }}
      title="Close this till?" description={`Counted cash: ${money(majorToMinor(counted, exp))}. This ends the current till session.`}
      confirmLabel="Close till" isLoading={close.isPending} onConfirm={() => close.mutate()} />
    </>
  );
}
