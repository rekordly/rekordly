"use client";

import { CaretDown, CaretRight, Cpu, FolderOpen } from "@phosphor-icons/react";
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

  const summary = [scopeLabel, directionLabel, categoryPath].filter(Boolean).join(" · ");

  return (
    <div className="text-[13px]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 text-muted transition-colors hover:text-foreground"
      >
        {open ? <CaretDown size={12} className="shrink-0" /> : <CaretRight size={12} className="shrink-0" />}
        <span className="shrink-0">Read as</span>
        <span className={`truncate font-medium ${hasScopeWarning ? "text-secondary" : "text-foreground"}`}>{summary}</span>
      </button>
      {open ? (
        <dl className="animate-fade-up mt-2 space-y-1.5 border-l-2 border-separator pl-3.5">
          <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted">Scope</dt><dd className="min-w-0 font-medium">{scopeLabel} · {directionLabel}</dd></div>
          <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted">Category</dt><dd className="min-w-0 font-medium">{categoryPath || "Needs choosing"}</dd></div>
          <div className="flex gap-3"><dt className="flex w-24 shrink-0 items-center gap-1 text-muted"><FolderOpen size={12} />Recorded in</dt><dd className="min-w-0 font-medium capitalize">{matchedModule || "money"}{supplierName ? ` · ${supplierName}` : ""}</dd></div>
          {totalTokens > 0 ? (
            <div className="flex gap-3"><dt className="flex w-24 shrink-0 items-center gap-1 text-muted"><Cpu size={12} />Tokens</dt><dd className="min-w-0 font-medium tabular">{totalTokens.toLocaleString()} <span className="font-normal text-muted">({inputTokens} in · {outputTokens} out)</span></dd></div>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}
