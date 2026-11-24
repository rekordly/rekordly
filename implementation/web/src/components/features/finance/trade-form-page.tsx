"use client";

import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";

// Full-page form for recording a sale or a purchase.
// 1. Items and total  2. Contact and dates  3. Payment
// Stock products in the items move stock: a sale takes them out, a purchase adds them.
// A live summary sits on the right; the action bar sticks to the bottom.
// Customers and suppliers are chosen in a drawer that can add a new one in place.

import { CalendarBlank, CheckCircle, Clock, HandCoins } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { ChoiceCards, FormGrid, FormPage, FormSection, FormStepBack, FormStepNext, StepNav, SuccessPanel, SummaryPanel, useFormSteps } from "@/components/ui/form-kit";
import { CategoryPicker, ContactPicker, LineItemsField, lineTotal, useOutlets, type ContactValue, type LineItem } from "@/components/pickers";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { formatDate } from "@/lib/format";
import { financeApi, formatMinorAmount } from "@/lib/money";

import { today, useFinanceAction, WorkspaceGate, type WorkspaceInfo } from "./shared";

type Kind = "sale" | "purchase";
type PaymentStatus = "paid" | "part" | "unpaid";

const COPY = {
  sale: {
    title: "Record a sale",
    description: "What you sold, who bought it, and how they paid.",
    back: { href: "/sales", label: "Sales" },
    party: "Customer",
    partyPlural: "customers",
    fallback: "Walk-in customer",
    partyHint: "Leave blank for a walk-in customer.",
    amountLabel: "Total sale amount",
    itemsTitle: "What was sold",
    itemsHint: "Add items so stock goes down by itself, or just enter the total.",
    outletLabel: "Sold from",
    accountLabel: "Paid into",
    paid: "Paid in full",
    part: "Part paid",
    unpaid: "Not paid yet",
    unpaidHint: "They owe you the full amount",
    save: "Save sale",
    saved: "Sale recorded",
    newOne: "Record another sale",
    list: "View sales",
  },
  purchase: {
    title: "Record a purchase",
    description: "What you bought, from whom, and how you paid.",
    back: { href: "/purchases", label: "Purchases" },
    party: "Supplier",
    partyPlural: "suppliers",
    fallback: "Unnamed supplier",
    partyHint: "Leave blank if you did not get the supplier's name.",
    amountLabel: "Total purchase amount",
    itemsTitle: "What was bought",
    itemsHint: "Add items so stock goes up by itself, or just enter the total.",
    outletLabel: "Received at",
    accountLabel: "Paid from",
    paid: "Paid in full",
    part: "Part paid",
    unpaid: "Not paid yet",
    unpaidHint: "You owe the supplier the full amount",
    save: "Save purchase",
    saved: "Purchase recorded",
    newOne: "Record another purchase",
    list: "View purchases",
  },
} as const;

const TRADE_STEPS = [
  { label: "Items & total", description: "Items, prices and stock" },
  { label: "Contact & date", description: "Who and when" },
  { label: "Payment", description: "How much was paid" },
];

const EXPONENT = 2;

/** "2,500.50" or "2500.5" → 250050 minor units, without floating point. */
function toMinor(major: string): bigint {
  const clean = major.replace(/,/g, "").trim();
  if (!/^\d*\.?\d*$/.test(clean) || clean === "" || clean === ".") return BigInt(0);
  const [whole = "0", fraction = ""] = clean.split(".");
  return BigInt(whole || "0") * BigInt(10 ** EXPONENT) + BigInt((fraction + "00").slice(0, EXPONENT));
}

interface Errors {
  amount?: string;
  date?: string;
  account?: string;
  paid?: string;
}

function TradeForm({ workspaceId, currency, kind }: WorkspaceInfo & { kind: Kind }) {
  const copy = COPY[kind];
  const router = useRouter();
  const [party, setParty] = useState<ContactValue | null>(null);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [status, setStatus] = useState<PaymentStatus>("paid");
  const [accountId, setAccountId] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<LineItem[]>([]);
  const [outletId, setOutletId] = useState("");
  const outlets = useOutlets(workspaceId);
  const activeOutlets = (outlets.data ?? []).filter((outlet) => outlet.is_active !== false);
  const movesStock = items.some((line) => line.tracks_stock);
  const [errors, setErrors] = useState<Errors>({});
  const [saved, setSaved] = useState<{ total: bigint; paid: bigint; party: string } | null>(null);

  const total = items.length ? items.reduce((sum, line) => sum + lineTotal(line), BigInt(0)) : toMinor(amount);
  const paidNow = status === "paid" ? total : status === "part" ? toMinor(paidAmount) : BigInt(0);
  const balance = total - paidNow > BigInt(0) ? total - paidNow : BigInt(0);
  const show = (minor: bigint) => formatMinorAmount(minor.toString(), currency, EXPONENT);

  const validate = (step: number) => {
    const next: Errors = {};
    if (step === 1 && total <= BigInt(0)) next.amount = items.length ? "Give your items a price" : "Add items, or enter an amount greater than zero";
    if (step === 2 && !date) next.date = "Choose a date";
    if (step === 3 && status !== "unpaid" && !accountId) next.account = `Choose where the money was ${kind === "sale" ? "paid into" : "paid from"}`;
    if (step === 3 && status === "part") {
      const part = toMinor(paidAmount);
      if (part <= BigInt(0)) next.paid = "Enter how much was paid";
      else if (part >= total) next.paid = "For the full amount, choose “Paid in full”";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const flow = useFormSteps(validate);

  const create = useFinanceAction(
    workspaceId,
    async (_: void, key: string) => {
      const partyId = party ? Number(party.id) : undefined;
      const legs =
        status === "unpaid" ? undefined : [{ money_account_id: Number(accountId), ...(status === "part" ? { amount: paidAmount.replace(/,/g, "") } : {}) }];
      const lines = items.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unit_price.replace(/,/g, ""),
        discount_amount: kind === "sale" ? line.discount_amount : undefined,
        product_id: line.product_id,
        variant_id: line.variant_id,
      }));
      const common = {
        currency,
        amount: items.length ? undefined : amount.replace(/,/g, ""),
        items: lines.length ? lines : undefined,
        outlet_id: movesStock && outletId ? Number(outletId) : undefined,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        payment_legs: legs,
      };
      return kind === "sale"
        ? financeApi.createSale(workspaceId, { ...common, customer_id: partyId, customer_name: party?.name || copy.fallback, sale_date: date }, key)
        : financeApi.createPurchase(
            workspaceId,
            { ...common, supplier_id: partyId, supplier_name: party?.name || copy.fallback, purchase_date: date, category_id: categoryId ? Number(categoryId) : undefined },
            key,
          );
    },
    {
      success: copy.saved,
      onDone: () => setSaved({ total, paid: paidNow, party: party?.name || copy.fallback }),
    },
  );

  const submit = () => {
    if (flow.validateAll(TRADE_STEPS.length)) create.mutate();
  };

  const reset = () => {
    setSaved(null);
    flow.openStep(1);
    setAccountId("");
    setCategoryId("");
    setOutletId("");
    setParty(null);
    setDate(today());
    setAmount("");
    setItems([]);
    setStatus("paid");
    setPaidAmount("");
    setReference("");
    setNotes("");
    setErrors({});
  };

  if (saved) {
    const owed = saved.total - saved.paid;
    return (
      <SuccessPanel
        title={copy.saved}
        description={
          <>
            {show(saved.total)} {kind === "sale" ? "to" : "from"} {saved.party}.{" "}
            {owed > BigInt(0) ? `${show(owed)} is still ${kind === "sale" ? "to collect" : "to pay"}.` : "Fully paid."}
          </>
        }
      >
        <AppButton label={copy.newOne} onPress={reset} />
        <AppButton variant="secondary" label={copy.list} onPress={() => router.push(copy.back.href)} />
      </SuccessPanel>
    );
  }

  return (
    <FormPage
      title={copy.title}
      description={copy.description}
      back={copy.back}
      aside={
        <SummaryPanel
          rows={[
            { label: copy.party, value: party?.name ?? copy.fallback, tone: party ? "strong" : "muted" },
            { label: "Date", value: date ? formatDate(date) : "—" },
            { label: "Paid now", value: show(paidNow), tone: paidNow > BigInt(0) ? "positive" : "muted" },
            { label: kind === "sale" ? "Still to collect" : "Still to pay", value: show(balance), tone: balance > BigInt(0) ? "negative" : "muted" },
          ]}
          total={{ label: "Total", value: show(total) }}
          note={status === "unpaid" ? copy.unpaidHint : undefined}
        />
      }
      actions={
        <>
          <FormStepBack href={copy.back.href} onBack={flow.step > 1 ? () => flow.goTo(flow.step - 1) : undefined} disabled={create.isPending} />
          {flow.step < TRADE_STEPS.length
            ? <FormStepNext onNext={() => flow.goTo(flow.step + 1)} />
            : <AppButton label={copy.save} isLoading={create.isPending} onPress={submit} className="min-w-36" />}

        </>
      }
    >
      <StepNav steps={TRADE_STEPS} current={flow.step} onStep={flow.goTo} />
      {flow.step === 1 && <FormSection title={copy.itemsTitle} description={copy.itemsHint}>
        <LineItemsField
          workspaceId={workspaceId}
          currency={currency}
          context={kind}
          items={items}
          onAdd={(line) => {
            setItems([...items, line]);
            if (errors.amount) setErrors({ ...errors, amount: undefined });
          }}
          onUpdate={(index, line) => setItems(items.map((current, at) => (at === index ? line : current)))}
          onRemove={(index) => setItems(items.filter((_, at) => at !== index))}
          error={items.length ? errors.amount : undefined}
        />
        {items.length === 0 ? (
          <MoneyInput
            label={`Or enter the ${copy.amountLabel.toLowerCase()}`}
            size="lg"
            currency={currency}
            exponent={EXPONENT}
            placeholder="0.00"
            value={amount}
            onValueChange={(value) => {
              setAmount(value);
              if (errors.amount) setErrors({ ...errors, amount: undefined });
            }}
            errorMessage={errors.amount}
            description="The full value, even if only part was paid. Stock does not change without items."
          />
        ) : null}
      </FormSection>}

      {flow.step === 2 && <>
      <FormSection title="Who and when" description={copy.partyHint}>
        <ContactPicker workspaceId={workspaceId} kind={kind === "sale" ? "customers" : "suppliers"} value={party} onChange={setParty} />
        <FormGrid>
          <AppInput
            label="Date"
            type="date"
            isRequired
            value={date}
            max={today()}
            startContent={<CalendarBlank />}
            onChange={(event) => setDate(event.target.value)}
            errorMessage={errors.date}
          />
          {kind === "purchase" ? (
            <CategoryPicker workspaceId={workspaceId} direction="money_out" value={categoryId} onChange={setCategoryId} />
          ) : null}
        </FormGrid>
      </FormSection>

        {movesStock && activeOutlets.length > 1 ? (
          <FormSection title={copy.outletLabel} description={kind === "sale" ? "Stock is taken from this outlet." : "Stock is added to this outlet."}>
            <AppSelect
              label="Outlet"
              placeholder="Main outlet"
              options={activeOutlets.map((outlet) => ({ key: String(outlet.id), label: outlet.is_default ? `${outlet.name} (main)` : outlet.name }))}
              selectedKey={outletId || String(activeOutlets.find((outlet) => outlet.is_default)?.id ?? "")}
              onSelectionChange={setOutletId}
            />
          </FormSection>
        ) : null}

      <FormSection title="More options" description="Reference and notes, if you need them." collapsible defaultOpen={false}>
        <AppInput label="Reference" placeholder={kind === "sale" ? "Receipt or order number" : "Supplier invoice number"} value={reference} onChange={(event) => setReference(event.target.value)} />
        <AppTextarea label="Notes" placeholder="Anything worth remembering" value={notes} onChange={(event) => setNotes(event.target.value)} />
      </FormSection>
      </>}

      {flow.step === 3 && <FormSection title="Payment" description="How much has been paid so far.">
        <ChoiceCards<PaymentStatus>
          label="Payment status"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setErrors({ ...errors, account: undefined, paid: undefined });
          }}
          options={[
            { key: "paid", label: copy.paid, description: "Settled today", icon: CheckCircle },
            { key: "part", label: copy.part, description: "Some now, the rest later", icon: HandCoins },
            { key: "unpaid", label: copy.unpaid, description: "Record the payment later", icon: Clock },
          ]}
        />
        {status !== "unpaid" ? (
          <div className="animate-fade-up">
            <FormGrid>
              <PaymentAccountPicker
                workspaceId={workspaceId}
                label={copy.accountLabel}
                currency={currency}
                value={accountId}
                onChange={(id) => {
                  setAccountId(id);
                  if (errors.account) setErrors({ ...errors, account: undefined });
                }}
                error={errors.account}
                isRequired
              />
              {status === "part" ? (
                <MoneyInput
                  label="Amount paid now"
                  isRequired
                  currency={currency}
                  exponent={EXPONENT}
                  placeholder={total > BigInt(0) ? `Of ${show(total)}` : "0.00"}
                  startContent={paidAmount || total <= BigInt(0) ? undefined : false}
                  value={paidAmount}
                  onValueChange={(value) => {
                    setPaidAmount(value);
                    if (errors.paid) setErrors({ ...errors, paid: undefined });
                  }}
                  errorMessage={errors.paid}
                />
              ) : null}
            </FormGrid>
          </div>
        ) : null}
      </FormSection>}



    </FormPage>
  );
}

export function TradeFormPage({ kind }: { kind: Kind }) {
  return (
    <WorkspaceGate businessOnly>{(workspace) => <TradeForm key={workspace.workspaceId} {...workspace} kind={kind} />}</WorkspaceGate>
  );
}

