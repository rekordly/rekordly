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

  return (
    <div
      className={`rounded-2xl border bg-surface p-4 transition-colors ${
        isConfirmed
          ? "border-primary/40 bg-primary-soft/30"
          : hasScopeMismatch
            ? "border-secondary/50"
            : "border-border"
      }`}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-heading text-[14.5px] font-bold text-foreground">
              {draft.description || draft.purpose.replaceAll("_", " ")}
            </span>
            <StatusPill tone={tone}>{statusLabel}</StatusPill>
            <span className="font-mono text-[11px] text-muted">rev {draft.revision}</span>
          </div>
          <p className="text-[12px] text-muted">
            {draft.direction === "money_in" ? "Income" : draft.direction === "money_out" ? "Expense" : "Transaction"}
            {draft.supplier_name ? ` · ${draft.supplier_name}` : ""}
            {draft.effective_date ? ` · ${formatDate(draft.effective_date)}` : " · Date needed"}
          </p>
        </div>

        <div className="text-right">
          <p className="font-mono text-[16px] font-bold text-foreground">{formattedAmount}</p>
          <p className="text-[11px] text-muted">{draft.account_name || "Account not selected"}</p>
        </div>
      </div>

      {/* Scope mismatch warning */}
      {hasScopeMismatch && isEditable ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-secondary/35 bg-secondary-soft px-3 py-2 text-[12px] text-foreground">
          <Warning size={16} weight="duotone" className="mt-0.5 shrink-0 text-secondary" />
          <div className="space-y-1">
            <p className="font-medium">Personal vs. Business check</p>
            <p className="text-muted">
              {draft.clarification_question ||
                `This draft looks ${draft.scope}, while you are currently in a ${workspaceKind} workspace.`}
            </p>
            <button
              type="button"
              onClick={() => {
                setScope(workspaceKind);
                void onUpdate(draft.id, { scope: workspaceKind });
              }}
              className="text-[12px] font-semibold text-primary hover:underline"
            >
              Keep in this {workspaceKind} workspace
            </button>
          </div>
        </div>
      ) : null}

      {/* Missing fields / specialized manual workflow notice */}
      {isEditable && draft.missing_fields.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="font-medium text-secondary">Needs check:</span>
          {draft.missing_fields.map((f) => (
            <span
              key={f}
              className="rounded-full bg-secondary-soft px-2 py-0.5 text-[11px] font-medium text-secondary"
            >
              {f.replaceAll("_", " ")}
            </span>
          ))}
        </div>
      ) : null}

      {isEditable && draft.route_to_manual_flow ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary-soft/60 px-3 py-2 text-[12px]">
          <span className="text-foreground">This workflow needs a specialized form before posting.</span>
          <Link
            href={draft.route_to_manual_flow}
            className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
          >
            Open {draft.route_to_manual_flow}
            <ArrowSquareOut size={13} />
          </Link>
        </div>
      ) : null}

      {/* Compact read-only summary grid OR inline edit form */}
      {!editing ? (
        <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-surface-secondary/50 p-3 text-[12px] sm:grid-cols-4">
          <div>
            <dt className="text-[11px] text-muted">Category</dt>
            <dd className="font-medium text-foreground">{draft.category_path || draft.category_name || "Uncategorized"}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted">Supplier / Party</dt>
            <dd className="font-medium text-foreground">{draft.supplier_name || "—"}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted">Account</dt>
            <dd className="font-medium text-foreground">{draft.account_name || "Select account"}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted">Scope</dt>
            <dd className="font-medium capitalize text-foreground">{draft.scope}</dd>
          </div>
        </dl>
      ) : (
        <form onSubmit={handleSaveEdit} className="mt-3 space-y-3 rounded-xl border border-border bg-surface-secondary/40 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <AppInput
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              isRequired
            />
            <AppInput
              label="Supplier / Counterparty"
              placeholder="e.g. OfficeMart"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
            />
            <MoneyInput
              label={`Amount (${draft.currency || currency})`}
              currency={draft.currency || currency}
              exponent={draft.currency_exponent ?? 2}
              value={amount}
              onValueChange={setAmount}
              isRequired
            />
            <AppInput
              label="Date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              isRequired
            />
            <AppSelect
              label="Direction"
              selectedKey={direction}
              onSelectionChange={setDirection}
              options={[
                { key: "money_out", label: "Expense (Money out)" },
                { key: "money_in", label: "Income (Money in)" },
              ]}
            />
            <AppSelect
              label="Account"
              placeholder="Select account…"
              selectedKey={accountId || undefined}
              onSelectionChange={setAccountId}
              options={accounts.map((a) => ({ key: String(a.id), label: `${a.name} (${a.currency})` }))}
              isRequired
            />
            <AppSelect
              label="Category"
              placeholder="Select category…"
              selectedKey={categoryId || undefined}
              onSelectionChange={setCategoryId}
              options={categoryOptions}
            />
            <AppSelect
              label="Scope"
              selectedKey={scope}
              onSelectionChange={setScope}
              options={[
                { key: "business", label: "Business" },
                { key: "personal", label: "Personal" },
              ]}
            />
          </div>

          <div className="flex justify-end gap-2">
            <AppButton size="sm" variant="ghost" label="Cancel" onPress={() => setEditing(false)} />
            <AppButton size="sm" type="submit" label="Save changes" isLoading={isUpdating} />
          </div>
        </form>
      )}

      {/* Footer actions */}
      {isConfirmed ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-primary/20 pt-3 text-[12.5px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-primary">
            <CheckCircle size={16} weight="duotone" />
            Saved to your records (#{draft.confirmed_record_id})
          </span>
          <Link
            href={draft.confirmed_record_route || "/transactions"}
            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
          >
            View saved record
            <ArrowSquareOut size={14} />
          </Link>
        </div>
      ) : isEditable ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {!editing ? (
              <AppButton
                size="sm"
                variant="ghost"
                startContent={<PencilSimple size={14} />}
                label="Edit"
                onPress={openEditor}
              />
            ) : null}
            <AppButton
              size="sm"
              variant="ghost"
              startContent={<Scales size={14} />}
              label="Ledger preview"
              onPress={() => onPreview(draft.id)}
            />
            <AppButton
              size="sm"
              variant="ghost"
              startContent={<Trash size={14} />}
              label="Discard"
              isLoading={isDiscarding}
              onPress={() => onDiscard(draft.id)}
            />
          </div>

          {canConfirm && draft.status === "draft" && !draft.route_to_manual_flow && !editing ? (
            <AppButton
              size="sm"
              startContent={<CheckCircle size={15} />}
              label="Confirm & record"
              isLoading={isConfirming}
              onPress={() => onConfirm(draft)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
