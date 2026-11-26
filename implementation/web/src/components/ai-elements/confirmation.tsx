"use client";

// AI Elements `Confirmation`: the draft Rekordly made from your message.
//
//   ┌ Bought paper for the office            ₦5,000 ┐
//   │ Expense · 26 Nov 2026                          │
//   │ Category   Stationery     Paid with  —         │
//   │ Paid to    —              Space      Business  │
//   │ ── How did you pay? ──                         │
//   │ (Cash) (Transfer) (Card / POS)                 │
//   └ Edit · ⚖ · 🗑                  Confirm & record┘
//
// Missing details are asked one at a time as tap-to-answer chips, in the order
// people think: what it was for → how it was paid (method, then account) → who.
// Answers update the draft directly (no AI credit). Once nothing is missing the
// card shows the final summary and one "Confirm & record". Full editing is a
// drawer, never a form inside the chat.

import { ArrowSquareOut, CheckCircle, PencilSimple, Scales, Trash, Warning } from "@phosphor-icons/react";
import Link from "next/link";
import React, { useState } from "react";

import { PaymentMethodAccount, availablePaymentAccounts } from "@/components/pickers/payment-account-picker";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { FormDrawer } from "@/components/ui/form-drawer";
import { ChoiceCards } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import type { PosPaymentMethod } from "@/lib/pos";
import type { AIDraft } from "@/types/ai-imports";
import type { MoneyAccount } from "@/types/finance";

import { Suggestion, Suggestions } from "./suggestion";

export type DraftAccountOption = MoneyAccount;

export interface DraftCategoryOption {
  id: number;
  name: string;
  direction: string;
  parent_id?: number | null;
}

export interface DraftPatch {
  scope?: string;
  direction?: string;
  amount_major?: string;
  effective_date?: string;
  account_id?: number;
  category_id?: number;
  supplier_name?: string;
  description?: string;
}

export interface DraftConfirmationCardProps {
  draft: AIDraft;
  currency: string;
  workspaceKind: "personal" | "business";
  accounts: MoneyAccount[];
  categories: DraftCategoryOption[];
  canConfirm: boolean;
  isUpdating?: boolean;
  isConfirming?: boolean;
  isDiscarding?: boolean;
  onUpdate: (draftId: number, patch: DraftPatch) => Promise<void> | void;
  onPreview: (draftId: number) => void;
  onConfirm: (draft: AIDraft) => void;
  onDiscard: (draftId: number) => void;
}

const METHODS: { key: PosPaymentMethod; label: string }[] = [
  { key: "cash", label: "Cash" },
  { key: "transfer", label: "Transfer" },
  { key: "card", label: "Card / POS" },
];

function categoryLabel(category: DraftCategoryOption, categories: DraftCategoryOption[]) {
  const parent = category.parent_id ? categories.find((item) => item.id === category.parent_id) : undefined;
  return parent ? `${parent.name} › ${category.name}` : category.name;
}

function matchesDirection(category: DraftCategoryOption, direction: string) {
  const value = category.direction.toLowerCase();
  if (direction === "money_in") return value === "money_in" || value === "income";
  if (direction === "money_out") return value === "money_out" || value === "expense";
  return true;
}

type Question = { key: string; title: string; chips: { label: string; onPick: () => void }[]; extra?: React.ReactNode };

export function DraftConfirmationCard({
  draft,
  currency,
  workspaceKind,
  accounts,
  categories,
  canConfirm,
  isUpdating = false,
  isConfirming = false,
  isDiscarding = false,
  onUpdate,
  onPreview,
  onConfirm,
  onDiscard,
}: DraftConfirmationCardProps) {
  const [editing, setEditing] = useState(false);
  const [method, setMethod] = useState<PosPaymentMethod | null>(null);
  const [skippedParty, setSkippedParty] = useState(false);
  const [partyName, setPartyName] = useState("");

  const isConfirmed = draft.status === "confirmed";
  const isDiscarded = draft.status === "discarded";
  const isEditable = !isConfirmed && !isDiscarded;
  const isIncome = draft.direction === "money_in";
  const docCurrency = draft.currency || currency;
  const hasScopeMismatch = draft.warnings.includes("scope_mismatch_with_workspace");
  const leafCategories = categories.filter((category) => matchesDirection(category, draft.direction) && !categories.some((item) => item.parent_id === category.id));
  const account = accounts.find((item) => item.id === draft.account_id);
  const paidWith = account ? `${account.account_type === "cash" ? "Cash" : "Transfer"} · ${account.name}` : draft.account_name;

  /* ------------------------- the next question to ask ------------------------- */
  let question: Question | null = null;
  if (isEditable && !draft.route_to_manual_flow && !hasScopeMismatch) {
    if (!draft.amount_major || !draft.effective_date) {
      question = { key: "basics", title: !draft.amount_major ? "How much was it?" : "When was it?", chips: [{ label: "Add it", onPick: () => setEditing(true) }] };
    } else if (!draft.category_id) {
      question = {
        key: "category",
        title: isIncome ? "What was the money for?" : "What was it for?",
        chips: [
          ...leafCategories.slice(0, 4).map((category) => ({ label: category.name, onPick: () => void onUpdate(draft.id, { category_id: category.id }) })),
          { label: "Something else", onPick: () => setEditing(true) },
        ],
      };
    } else if (!draft.account_id) {
      if (!method) {
        question = {
          key: "method",
          title: isIncome ? "How did the money come in?" : "How did you pay?",
          chips: METHODS.map((item) => ({
            label: item.label,
            onPick: () => {
              const options = availablePaymentAccounts(accounts, item.key, docCurrency);
              if (options.length === 1) void onUpdate(draft.id, { account_id: options[0].id });
              else setMethod(item.key);
            },
          })),
        };
      } else {
        const eligible = availablePaymentAccounts(accounts, method, docCurrency);
        question = {
          key: "account",
          title: method === "cash" ? "Which cash account?" : isIncome ? "Which account did it go into?" : "Which account did it come from?",
          chips: [
            ...eligible.map((item) => ({ label: item.name, onPick: () => void onUpdate(draft.id, { account_id: item.id }) })),
            { label: "Back", onPick: () => setMethod(null) },
          ],
          extra: eligible.length === 0 ? <p className="text-[12.5px] text-muted">No {method === "cash" ? "cash" : "bank"} account in {docCurrency} yet. Add one in Accounts.</p> : undefined,
        };
      }
    } else if (!draft.supplier_name && !skippedParty) {
      question = {
        key: "party",
        title: isIncome ? "Who paid you?" : "Who did you pay?",
        chips: [{ label: "Skip", onPick: () => setSkippedParty(true) }],
        extra: (
          <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (partyName.trim()) void onUpdate(draft.id, { supplier_name: partyName.trim() }); }}>
            <input value={partyName} onChange={(event) => setPartyName(event.target.value)} placeholder={isIncome ? "e.g. Ada Stores" : "e.g. OfficeMart"} aria-label={isIncome ? "Who paid you" : "Who you paid"}
              className="field-shell h-9 min-w-0 flex-1 px-3 text-[13px] outline-none" />
            <AppButton size="sm" type="submit" label="Add" isDisabled={!partyName.trim()} isLoading={isUpdating} />
          </form>
        ),
      };
    }
  }
  const ready = isEditable && !question && !hasScopeMismatch && !draft.route_to_manual_flow && Boolean(draft.amount_major && draft.effective_date && draft.account_id && draft.category_id);

  const formattedAmount = draft.amount_major ? formatMinorAmount(draft.amount_minor, docCurrency, draft.currency_exponent) : "—";
  const statusPill = isConfirmed ? <StatusPill tone="success">Recorded</StatusPill>
    : isDiscarded ? <StatusPill tone="neutral">Discarded</StatusPill>
      : ready ? <StatusPill tone="success">Ready</StatusPill>
        : <StatusPill tone="warning">A few details</StatusPill>;

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex min-w-0 items-baseline justify-between gap-3 py-2 sm:block">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="truncate text-[13.5px] font-medium sm:mt-0.5">{value || <span className="font-normal text-muted">—</span>}</dd>
    </div>
  );

  return (
    <div className={`w-full max-w-[460px] overflow-hidden rounded-2xl border bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${isConfirmed ? "border-primary/40" : "border-border"}`}>
      {/* Title and amount */}
      <div className="px-4 pt-4">
        <div className="flex items-start justify-between gap-4">
          <p className="min-w-0 text-[14.5px] leading-snug font-semibold">{draft.description || draft.purpose.replaceAll("_", " ")}</p>
          <p className="shrink-0 text-[20px] leading-none font-semibold tracking-[-0.02em] tabular">{formattedAmount}</p>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          <span>{isIncome ? "Income" : draft.direction === "money_out" ? "Expense" : "Record"}{draft.effective_date ? ` · ${formatDate(draft.effective_date)}` : ""}</span>
          {statusPill}
        </div>
      </div>

      {/* Summary */}
      <dl className="mx-4 mt-3 grid divide-y divide-separator border-t border-separator sm:grid-cols-2 sm:gap-x-6 sm:divide-y-0 sm:py-1">
        {row("Category", draft.category_path || draft.category_name)}
        {row(isIncome ? "Received in" : "Paid with", paidWith)}
        {row(isIncome ? "From" : "Paid to", draft.supplier_name)}
        {row("Space", <span className="capitalize">{draft.scope === "unknown" ? workspaceKind : draft.scope}</span>)}
      </dl>

      {/* Blockers */}
      {hasScopeMismatch && isEditable ? (
        <div className="mx-4 mt-2 flex items-start gap-2.5 rounded-xl bg-secondary-soft px-3 py-2.5 text-[13px]">
          <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-secondary" />
          <div className="min-w-0">
            <p>{draft.clarification_question || `This looks ${draft.scope}, but you're in your ${workspaceKind} space.`}</p>
            <button type="button" onClick={() => void onUpdate(draft.id, { scope: workspaceKind })} className="mt-1 cursor-pointer font-semibold text-primary hover:underline">
              Keep it in {workspaceKind}
            </button>
          </div>
        </div>
      ) : null}
      {isEditable && draft.route_to_manual_flow ? (
        <div className="mx-4 mt-2 flex items-center justify-between gap-3 rounded-xl bg-surface-secondary px-3 py-2.5 text-[13px]">
          <span>This needs its own form.</span>
          <Link href={draft.route_to_manual_flow} className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline">Open form <ArrowSquareOut size={13} /></Link>
        </div>
      ) : null}

      {/* The next question */}
      {question ? (
        <div className="mx-4 mt-2 rounded-xl bg-surface-secondary px-3 py-3">
          <p className="mb-2 text-[13px] font-semibold">{question.title}</p>
          <Suggestions className="flex-wrap">
            {question.chips.map((chip) => (
              <Suggestion key={chip.label} suggestion={chip.label} onClick={chip.onPick} disabled={isUpdating} />
            ))}
          </Suggestions>
          {question.extra ? <div className="mt-2.5">{question.extra}</div> : null}
        </div>
      ) : null}

      {/* Footer */}
      {isConfirmed ? (
        <div className="mt-3 flex items-center justify-between gap-4 border-t border-separator px-4 py-2.5 text-[13px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-success"><CheckCircle size={16} weight="fill" />Recorded</span>
          <Link href={draft.confirmed_record_route || "/transactions"} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">View record <ArrowSquareOut size={14} /></Link>
        </div>
      ) : isEditable ? (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-separator px-2 py-2">
          <div className="flex items-center">
            <AppButton size="sm" variant="ghost" startContent={<PencilSimple size={14} />} label="Edit" onPress={() => setEditing(true)} />
            <AppButton size="sm" variant="ghost" startContent={<Scales size={14} />} label="Preview" onPress={() => onPreview(draft.id)} />
            <AppButton size="sm" variant="danger-soft" startContent={<Trash size={14} />} label="Discard" isLoading={isDiscarding} onPress={() => onDiscard(draft.id)} />
          </div>
          {canConfirm && ready ? (
            <AppButton size="sm" startContent={<CheckCircle size={15} />} label="Confirm & record" isLoading={isConfirming} onPress={() => onConfirm(draft)} />
          ) : null}
        </div>
      ) : <div className="h-3" />}

      {editing ? (
        <DraftEditDrawer draft={draft} currency={docCurrency} accounts={accounts} categories={categories} isSaving={isUpdating}
          onClose={() => setEditing(false)}
          onSave={async (patch) => { await onUpdate(draft.id, patch); setEditing(false); }} />
      ) : null}
    </div>
  );
}

/** Full edit, in the standard drawer: type → what → amount/date → category → payment → who → space. */
function DraftEditDrawer({ draft, currency, accounts, categories, isSaving, onClose, onSave }: {
  draft: AIDraft;
  currency: string;
  accounts: MoneyAccount[];
  categories: DraftCategoryOption[];
  isSaving: boolean;
  onClose: () => void;
  onSave: (patch: DraftPatch) => Promise<void>;
}) {
  const current = accounts.find((item) => item.id === draft.account_id);
  const [direction, setDirection] = useState<"money_in" | "money_out">(draft.direction === "money_in" ? "money_in" : "money_out");
  const [description, setDescription] = useState(draft.description);
  const [amount, setAmount] = useState(draft.amount_major);
  const [date, setDate] = useState(draft.effective_date ?? new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState(draft.category_id ? String(draft.category_id) : "");
  const [method, setMethod] = useState<PosPaymentMethod>(current?.account_type === "cash" ? "cash" : current ? "transfer" : "cash");
  const [accountId, setAccountId] = useState(draft.account_id ? String(draft.account_id) : "");
  const [party, setParty] = useState(draft.supplier_name ?? "");
  const [scope, setScope] = useState<"business" | "personal">(draft.scope === "personal" ? "personal" : "business");
  const options = categories.filter((category) => matchesDirection(category, direction)).map((category) => ({ key: String(category.id), label: categoryLabel(category, categories) }));
  const isIncome = direction === "money_in";

  return (
    <FormDrawer
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title="Edit draft"
      submitLabel="Save"
      isSubmitting={isSaving}
      onSubmit={(event) => {
        event.preventDefault();
        void onSave({
          direction,
          description: description.trim() || undefined,
          amount_major: amount || undefined,
          effective_date: date || undefined,
          category_id: categoryId ? Number(categoryId) : undefined,
          account_id: accountId ? Number(accountId) : undefined,
          supplier_name: party.trim(),
          scope,
        });
      }}
    >
      <div className="space-y-4">
        <ChoiceCards label="Type" value={direction} onChange={(next) => { setDirection(next); setCategoryId(""); }}
          options={[{ key: "money_out", label: "Money out" }, { key: "money_in", label: "Money in" }]} />
        <AppInput label="What was it?" isRequired placeholder="e.g. Printer paper" value={description} onChange={(event) => setDescription(event.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyInput label="Amount" isRequired currency={currency} exponent={draft.currency_exponent ?? 2} value={amount} onValueChange={setAmount} />
          <AppInput label="Date" type="date" isRequired value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <AppSelect label="Category" isRequired placeholder="Choose a category" selectedKey={categoryId || undefined} onSelectionChange={setCategoryId} options={options} />
        <PaymentMethodAccount accounts={accounts} currency={currency} method={method} accountId={accountId}
          label={isIncome ? "Received in" : "Paid from"} isRequired
          onChange={(nextMethod, nextAccount) => { setMethod(nextMethod); setAccountId(nextAccount); }} />
        <AppInput label={isIncome ? "Who paid you?" : "Who did you pay?"} placeholder={isIncome ? "e.g. Ada Stores" : "e.g. OfficeMart"} value={party} onChange={(event) => setParty(event.target.value)} />
        <ChoiceCards label="Space" value={scope} onChange={setScope} options={[{ key: "business", label: "Business" }, { key: "personal", label: "Personal" }]} />
      </div>
    </FormDrawer>
  );
}
