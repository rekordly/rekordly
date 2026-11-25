"use client";

import { ArrowSquareOut, CheckCircle, PencilSimple, Scales, Trash, Warning } from "@phosphor-icons/react";
import Link from "next/link";
import React, { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { MoneyInput } from "@/components/ui/money-input";
import { StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import type { AIDraft } from "@/types/ai-imports";

export interface DraftAccountOption {
  id: number;
  name: string;
  currency: string;
}

export interface DraftCategoryOption {
  id: number;
  name: string;
  direction: string;
  parent_id?: number | null;
}

export interface DraftConfirmationCardProps {
  draft: AIDraft;
  currency: string;
  workspaceKind: "personal" | "business";
  accounts: DraftAccountOption[];
  categories: DraftCategoryOption[];
  canConfirm: boolean;
  isUpdating?: boolean;
  isConfirming?: boolean;
  isDiscarding?: boolean;
  onUpdate: (
    draftId: number,
    patch: {
      scope?: string;
      direction?: string;
      amount_major?: string;
      effective_date?: string;
      account_id?: number;
      category_id?: number;
      supplier_name?: string;
      description?: string;
    },
  ) => Promise<void> | void;
  onPreview: (draftId: number) => void;
  onConfirm: (draft: AIDraft) => void;
  onDiscard: (draftId: number) => void;
}

/**
 * Shadcn AI Elements `Confirmation` card adapted to Rekordly's financial authority model:
 * - Draft is always editable inline before posting
 * - Shows missing fields, scope-mismatch warnings, and specialized manual-flow links
 * - Confirm CTA is strictly bound to `draft.revision`
 * - Resolves in-place into a committed record receipt with a direct link only after DB save
 */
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
  const [editing, setEditing] = useState(draft.status === "needs_review" && !draft.route_to_manual_flow);
  const [amount, setAmount] = useState(draft.amount_major);
  const [date, setDate] = useState(draft.effective_date ?? "");
  const [accountId, setAccountId] = useState(draft.account_id ? String(draft.account_id) : "");
  const [categoryId, setCategoryId] = useState(draft.category_id ? String(draft.category_id) : "");
  const [supplier, setSupplier] = useState(draft.supplier_name ?? "");
  const [description, setDescription] = useState(draft.description);
  const [direction, setDirection] = useState<string>(draft.direction);
  const [scope, setScope] = useState<string>(draft.scope);

  const openEditor = () => {
    setAmount(draft.amount_major);
    setDate(draft.effective_date ?? "");
    setAccountId(draft.account_id ? String(draft.account_id) : "");
    setCategoryId(draft.category_id ? String(draft.category_id) : "");
    setSupplier(draft.supplier_name ?? "");
    setDescription(draft.description);
    setDirection(draft.direction);
    setScope(draft.scope);
    setEditing(true);
  };

  const isConfirmed = draft.status === "confirmed";
  const isDiscarded = draft.status === "discarded";
  const isEditable = !isConfirmed && !isDiscarded;
  const hasScopeMismatch = draft.warnings.includes("scope_mismatch_with_workspace");

  const filteredCategories = categories.filter((c) => {
    const cDir = c.direction.toLowerCase();
    if (direction === "money_in") return cDir === "money_in" || cDir === "income";
    if (direction === "money_out") return cDir === "money_out" || cDir === "expense";
    return true;
  });

  const parentMap = new Map<number, string>();
  for (const c of categories) {
    if (!c.parent_id) parentMap.set(c.id, c.name);
  }

  const categoryOptions = filteredCategories.map((c) => {
    const parent = c.parent_id ? parentMap.get(c.parent_id) : undefined;
    return {
      key: String(c.id),
      label: parent ? `${parent} › ${c.name}` : c.name,
    };
  });

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdate(draft.id, {
      scope: scope || undefined,
      direction: direction || undefined,
      amount_major: amount || undefined,
      effective_date: date || undefined,
      account_id: accountId ? Number(accountId) : undefined,
      category_id: categoryId ? Number(categoryId) : undefined,
      supplier_name: supplier,
      description: description || undefined,
    });
    setEditing(false);
  };

  const formattedAmount = draft.amount_major
    ? formatMinorAmount(draft.amount_minor, draft.currency || currency, draft.currency_exponent)
    : "Amount needed";

  const tone = isConfirmed ? "success" : isDiscarded ? "neutral" : draft.status === "needs_review" ? "warning" : "neutral";
  const statusLabel = isConfirmed
    ? "Recorded"
    : isDiscarded
      ? "Discarded"
      : draft.status === "needs_review"
        ? "Needs review"
        : "Ready to confirm";

  const detail = (label: string, value: React.ReactNode) => (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="text-[13px] font-medium [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  return (
    <div className={`w-fit min-w-[min(100%,300px)] max-w-full overflow-hidden rounded-2xl border bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${isConfirmed ? "border-primary/40" : hasScopeMismatch ? "border-secondary/50" : "border-border"}`}>
      <div className="flex items-start justify-between gap-4 px-4 pt-3.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[14px] font-semibold">{draft.description || draft.purpose.replaceAll("_", " ")}</p>
            <StatusPill tone={tone}>{statusLabel}</StatusPill>
          </div>
          <p className="text-[12px] text-muted">
            {draft.direction === "money_in" ? "Income" : draft.direction === "money_out" ? "Expense" : "Record"}
            {draft.effective_date ? ` · ${formatDate(draft.effective_date)}` : " · Date needed"}
          </p>
        </div>
        <p className={`shrink-0 text-[18px] font-semibold tracking-[-0.02em] tabular ${draft.amount_major ? "" : "text-secondary"}`}>{formattedAmount}</p>
      </div>

      {hasScopeMismatch && isEditable ? (
        <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-xl bg-secondary-soft px-3 py-2.5 text-[13px]">
          <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-secondary" />
          <div className="min-w-0">
            <p>{draft.clarification_question || `This looks ${draft.scope}, but you're in your ${workspaceKind} space.`}</p>
            <button type="button" onClick={() => { setScope(workspaceKind); void onUpdate(draft.id, { scope: workspaceKind }); }}
              className="mt-1 cursor-pointer font-semibold text-primary hover:underline">
              Keep it in {workspaceKind}
            </button>
          </div>
        </div>
      ) : null}

      {isEditable && draft.missing_fields.length > 0 ? (
        <div className="mx-4 mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-muted">Still needed:</span>
          {draft.missing_fields.map((field) => (
            <span key={field} className="rounded-full bg-secondary-soft px-2 py-0.5 font-medium text-secondary">{field.replaceAll("_", " ")}</span>
          ))}
        </div>
      ) : null}

      {isEditable && draft.route_to_manual_flow ? (
        <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl bg-surface-secondary px-3 py-2.5 text-[13px]">
          <span>This needs its own form.</span>
          <Link href={draft.route_to_manual_flow} className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline">
            Open form <ArrowSquareOut size={13} />
          </Link>
        </div>
      ) : null}

      {!editing ? (
        <dl className="mx-4 mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-separator pt-3">
          {detail("Category", draft.category_path || draft.category_name || <span className="text-secondary">Choose one</span>)}
          {detail(draft.direction === "money_in" ? "Into" : "From account", draft.account_name || <span className="text-secondary">Choose one</span>)}
          {detail(draft.direction === "money_in" ? "From" : "Paid to", draft.supplier_name || "—")}
          {detail("Space", <span className="capitalize">{draft.scope}</span>)}
        </dl>
      ) : (
        <form onSubmit={handleSaveEdit} className="mx-4 mt-3 space-y-4 rounded-2xl bg-surface-secondary/60 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AppInput label="Description" value={description} onChange={(e) => setDescription(e.target.value)} isRequired />
            <MoneyInput label="Amount" currency={draft.currency || currency} exponent={draft.currency_exponent ?? 2} value={amount} onValueChange={setAmount} isRequired />
            <AppInput label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} isRequired />
            <AppInput label={direction === "money_in" ? "From" : "Paid to"} placeholder="e.g. OfficeMart" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            <AppSelect label="Type" selectedKey={direction} onSelectionChange={setDirection}
              options={[{ key: "money_out", label: "Expense" }, { key: "money_in", label: "Income" }]} />
            <AppSelect label="Account" placeholder="Choose account" selectedKey={accountId || undefined} onSelectionChange={setAccountId}
              options={accounts.map((a) => ({ key: String(a.id), label: `${a.name} · ${a.currency}` }))} isRequired />
            <AppSelect label="Category" placeholder="Choose category" selectedKey={categoryId || undefined} onSelectionChange={setCategoryId} options={categoryOptions} />
            <AppSelect label="Space" selectedKey={scope} onSelectionChange={setScope}
              options={[{ key: "business", label: "Business" }, { key: "personal", label: "Personal" }]} />
          </div>
          <div className="flex justify-end gap-2">
            <AppButton size="sm" variant="ghost" label="Cancel" onPress={() => setEditing(false)} />
            <AppButton size="sm" type="submit" label="Save changes" isLoading={isUpdating} />
          </div>
        </form>
      )}

      {isConfirmed ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t border-separator px-4 py-2.5 text-[13px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-success"><CheckCircle size={16} weight="fill" />Recorded</span>
          <Link href={draft.confirmed_record_route || "/transactions"} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
            View record <ArrowSquareOut size={14} />
          </Link>
        </div>
      ) : isEditable && !editing ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-separator px-2 py-2">
          <div className="flex items-center gap-0.5">
            <AppButton size="sm" variant="ghost" startContent={<PencilSimple size={14} />} label="Edit" onPress={openEditor} />
            <AppButton size="sm" variant="ghost" startContent={<Scales size={14} />} label="Ledger preview" onPress={() => onPreview(draft.id)} />
            <AppButton size="sm" variant="ghost" startContent={<Trash size={14} />} label="Discard" isLoading={isDiscarding} onPress={() => onDiscard(draft.id)} />
          </div>
          {canConfirm && draft.status === "draft" && !draft.route_to_manual_flow ? (
            <AppButton size="sm" startContent={<CheckCircle size={15} />} label="Confirm & record" isLoading={isConfirming} onPress={() => onConfirm(draft)} />
          ) : null}
        </div>
      ) : <div className="h-3" />}
    </div>
  );
}
