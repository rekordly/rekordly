"use client";

import { CaretDown, CaretRight, Cpu, FolderOpen, Scales, Tag } from "@phosphor-icons/react";
import React, { useState } from "react";

import type { AIDraft, AIMessageMetadata } from "@/types/ai-imports";

export interface ClassificationTraceProps {
  draft?: AIDraft;
  metadata?: AIMessageMetadata;
}

/**
 * Shadcn AI Elements `Reasoning` / `Tool` trace adapted for Rekordly domain classification:
 * shows workspace scope (Personal vs Business), income/expense direction, category hierarchy,
 * active module match, and request token usage.
 */
export function ClassificationTrace({ draft, metadata }: ClassificationTraceProps) {
  const [open, setOpen] = useState(false);

  const scope = draft?.scope ?? metadata?.scope;
  const direction = draft?.direction ?? metadata?.direction;
  const categoryPath = draft?.category_path || draft?.category_name || metadata?.category_path;
  const matchedModule = draft?.matched_module || metadata?.matched_module;
  const supplierName = draft?.supplier_name || metadata?.supplier_name;
  const inputTokens = metadata?.input_tokens ?? 0;
  const outputTokens = metadata?.output_tokens ?? 0;
  const totalTokens = metadata?.total_tokens ?? inputTokens + outputTokens;

  if (!scope && !categoryPath && !matchedModule && totalTokens === 0) {
    return null;
  }

  const directionLabel =
    direction === "money_in" ? "Income" : direction === "money_out" ? "Expense" : direction === "transfer" ? "Transfer" : "Unclear";
  const scopeLabel = scope === "business" ? "Business" : scope === "personal" ? "Personal" : "Unclear scope";
  const hasScopeWarning = (draft?.warnings ?? metadata?.warnings ?? []).includes("scope_mismatch_with_workspace");

  const chip = "inline-flex items-center gap-1 rounded-full bg-surface-secondary px-2.5 py-0.5 text-[12px] text-foreground";

  return (
    <div className="text-[13px]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex cursor-pointer items-center gap-1.5 text-muted transition-colors hover:text-foreground"
      >
        {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
        How Rekordly read this
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <span className={`${chip} ${hasScopeWarning ? "bg-secondary-soft text-secondary" : ""}`}><Scales size={12} />{scopeLabel}</span>
        <span className={chip}>{directionLabel}</span>
        {categoryPath ? <span className={chip}><Tag size={12} />{categoryPath}</span> : null}
      </div>
      {open ? (
        <dl className="animate-fade-up mt-3 grid gap-x-6 gap-y-2 rounded-2xl bg-surface-secondary/60 p-3.5 sm:grid-cols-2">
          <div><dt className="text-[12px] text-muted">Scope and direction</dt><dd className="font-medium">{scopeLabel} · {directionLabel}</dd></div>
          <div><dt className="text-[12px] text-muted">Category</dt><dd className="font-medium">{categoryPath || "Needs choosing"}</dd></div>
          <div><dt className="flex items-center gap-1 text-[12px] text-muted"><FolderOpen size={12} />Recorded in</dt><dd className="font-medium capitalize">{matchedModule || "money"}{supplierName ? ` · ${supplierName}` : ""}</dd></div>
          {totalTokens > 0 ? (
            <div><dt className="flex items-center gap-1 text-[12px] text-muted"><Cpu size={12} />Tokens</dt><dd className="font-medium tabular">{totalTokens.toLocaleString()} <span className="font-normal text-muted">({inputTokens} in · {outputTokens} out)</span></dd></div>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}
