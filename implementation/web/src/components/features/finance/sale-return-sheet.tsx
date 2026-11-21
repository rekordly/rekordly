"use client";

// Return items from a sale: pick lines and quantities (only what has not come
// back yet), say why, then refund through an account or credit the customer.

import { Minus, Plus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppSwitch } from "@/components/ui/app-switch";
import { Segmented } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { financeApi, formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { PAYMENT_METHOD_LABELS, type PosPaymentMethod, type SaleReturnable } from "@/lib/pos";

import { today, useFinanceAction } from "./shared";

type Refund = "refund" | "customer_credit";

function trimQty(value: string) {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

/** Quantity text → ten-thousandths, so quantities compare without floats. */
function qtyUnits(value: string): bigint {
  const clean = value.trim();
  if (!/^\d+(\.\d{1,4})?$/.test(clean)) return BigInt(0);
  const [whole, fraction = ""] = clean.split(".");
  return BigInt(whole + fraction.padEnd(4, "0"));
}

export function SaleReturnSheet({
  workspaceId,
  returnable,
  isOpen,
  onClose,
  onDone,
}: {
  workspaceId: number;
  returnable: SaleReturnable;
  isOpen: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { currency, currency_exponent: exp } = returnable;
  const money = (minor: bigint | string) => formatMinorAmount(minor.toString(), currency, exp);
  const lines = returnable.lines.filter((l) => qtyUnits(l.returnable_quantity) > BigInt(0));

  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState("");
  const canCredit = returnable.customer_id !== null;
  const [action, setAction] = useState<Refund>("refund");
  const [accountId, setAccountId] = useState("");
  const [method, setMethod] = useState<PosPaymentMethod | "">("");

  const accounts = useQuery({ queryKey: moneyKeys.accounts(workspaceId), queryFn: () => moneyApi.listAccounts({ workspaceId }) });
  const usable = (accounts.data ?? []).filter((a) => a.is_active && a.currency === currency);
  const chosenAccount = accountId || (usable.find((a) => a.account_type === "cash") ?? usable[0])?.id?.toString() || "";
  const account = usable.find((a) => String(a.id) === chosenAccount);
  const chosenMethod: PosPaymentMethod = method || (account?.account_type === "cash" ? "cash" : "transfer");

  const picked = lines.filter((l) => qtyUnits(quantities[l.sale_item_id] ?? "0") > BigInt(0));
  // An estimate for display; the API works out the exact refund from the sale lines.
  const estimate = picked.reduce((sum, l) => {
    const sold = qtyUnits(l.sold_quantity);
    if (sold === BigInt(0)) return sum;
    return sum + (BigInt(l.amount_minor) * qtyUnits(quantities[l.sale_item_id] ?? "0")) / sold;
  }, BigInt(0));
  // Only money actually paid comes back; the rest comes off what the customer still owes.
  const refundable = BigInt(returnable.refundable_minor);
  const moneyBack = estimate > refundable ? refundable : estimate;
  const owedLess = estimate - moneyBack;

  const save = useFinanceAction(
    workspaceId,
    (_: void, key: string) =>
      financeApi.createSalesReturn(
        workspaceId,
        {
          sale_id: returnable.sale_id,
          return_date: today(),
          currency,
          reason: reason.trim(),
          action_taken: action,
          refund_money_account_id: action === "refund" ? Number(chosenAccount) : undefined,
          refund_method: action === "refund" ? chosenMethod : undefined,
          idempotency_key: key,
          items: picked.map((l) => ({
            sale_item_id: l.sale_item_id,
            description: l.description,
            quantity: quantities[l.sale_item_id],
            restock_inventory: l.tracks_stock && (restock[l.sale_item_id] ?? true),
          })),
        },
        key,
      ),
    { success: action === "refund" ? "Return saved and refund recorded" : "Return saved and customer credited", onDone },
  );

  const setQty = (id: number, value: string) => setQuantities((q) => ({ ...q, [id]: value }));
  const step = (id: number, delta: number, max: string) => {
    const current = Number(quantities[id] ?? "0") || 0;
    const next = Math.max(0, current + delta);
    const cap = Number(max);
    setQty(id, String(next > cap ? cap : next));
  };

  const ready = picked.length > 0 && reason.trim() !== "" && (action === "customer_credit" || moneyBack === BigInt(0) || Boolean(chosenAccount));

  return (
    <SideSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Return items"
      description={returnable.customer_name}
      footer={
        <>
          <AppButton variant="ghost" label="Cancel" onPress={onClose} />
          <AppButton label={picked.length ? `Return ${money(estimate)}` : "Return items"} isDisabled={!ready} isLoading={save.isPending} onPress={() => save.mutate()} />
        </>
      }
    >
      <div className="grid gap-5">
        {lines.length === 0 ? <p className="text-[14px] text-muted">Everything on this sale has already been returned.</p> : null}
        <ul className="divide-y divide-separator">
          {lines.map((line) => {
            const qty = quantities[line.sale_item_id] ?? "0";
            const active = qtyUnits(qty) > BigInt(0);
            return (
              <li key={line.sale_item_id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold">{line.description}</p>
                    <p className="text-[12px] text-muted">
                      {trimQty(line.returnable_quantity)} of {trimQty(line.sold_quantity)} can come back · {money(line.unit_price_minor)} each
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" aria-label={`One less ${line.description}`} onClick={() => step(line.sale_item_id, -1, line.returnable_quantity)} className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted hover:text-foreground">
                      <Minus size={14} aria-hidden="true" />
                    </button>
                    <input
                      aria-label={`Quantity of ${line.description} coming back`}
                      inputMode="decimal"
                      value={qty}
                      onChange={(e) => setQty(line.sale_item_id, e.target.value.replace(/[^\d.]/g, ""))}
                      className="tabular h-8 w-12 rounded-lg border border-border bg-surface text-center text-[14px] font-semibold outline-none focus:border-primary"
                    />
                    <button type="button" aria-label={`One more ${line.description}`} onClick={() => step(line.sale_item_id, 1, line.returnable_quantity)} className="grid size-8 cursor-pointer place-items-center rounded-lg bg-primary text-primary-foreground">
                      <Plus size={14} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {qtyUnits(qty) > qtyUnits(line.returnable_quantity) ? <p className="mt-1 text-[12px] text-danger">Only {trimQty(line.returnable_quantity)} can come back.</p> : null}
                {active && line.tracks_stock ? (
                  <div className="mt-2">
                    <AppSwitch
                      label="Put back in stock"
                      description={returnable.outlet_name ? `At ${returnable.outlet_name}` : undefined}
                      isSelected={restock[line.sale_item_id] ?? true}
                      onChange={(on) => setRestock((r) => ({ ...r, [line.sale_item_id]: on }))}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>

        <AppInput label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Damaged, wrong size…" isRequired />

        <div className="grid gap-3">
          {canCredit ? (
            <Segmented<Refund>
              aria-label="Refund or credit"
              value={action}
              onChange={setAction}
              options={[
                { key: "refund", label: "Refund money" },
                { key: "customer_credit", label: "Credit customer" },
              ]}
            />
          ) : null}
          {action === "refund" ? (
            <>
              <AppSelect label="Pay back from" options={usable.map((a) => ({ key: String(a.id), label: a.name }))} selectedKey={chosenAccount} onSelectionChange={setAccountId} placeholder="Choose an account" />
              <AppSelect
                label="Refund method"
                options={(["cash", "transfer", "card", "other"] as const).map((m) => ({ key: m, label: PAYMENT_METHOD_LABELS[m] }))}
                selectedKey={chosenMethod}
                onSelectionChange={(key) => setMethod(key as PosPaymentMethod)}
              />
              <p className="text-[12px] text-muted">
                Up to {money(returnable.refundable_minor)} can be refunded. A cash refund while your till is open comes out of that till.
              </p>
            </>
          ) : (
            <p className="text-[13px] text-muted">The amount is added to {returnable.customer_name}&apos;s credit to use on a later invoice.</p>
          )}
          {owedLess > BigInt(0) ? (
            <p className="text-[13px] text-muted">
              {moneyBack > BigInt(0) ? `${money(moneyBack)} comes back${action === "refund" ? "" : " as credit"}. ` : "Nothing was paid yet, so no money goes back. "}
              {money(owedLess)} comes off what {returnable.customer_name || "the customer"} still owes.
            </p>
          ) : null}
        </div>
      </div>
    </SideSheet>
  );
}
