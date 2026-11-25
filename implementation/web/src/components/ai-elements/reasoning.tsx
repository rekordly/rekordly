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

  return (
    <div className="rounded-xl border border-border bg-surface text-[12px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-surface-secondary/60"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {open ? <CaretDown size={13} className="text-muted" /> : <CaretRight size={13} className="text-muted" />}
          <span className="font-medium text-foreground">Classification trace</span>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
              hasScopeWarning
                ? "bg-secondary-soft text-secondary"
                : "bg-primary-soft text-primary-soft-foreground"
            }`}
          >
            {scopeLabel}
          </span>
          <span className="inline-flex items-center rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">
            {directionLabel}
          </span>
          {categoryPath ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-secondary px-2 py-0.5 text-[11px] text-muted">
              <Tag size={11} />
              {categoryPath}
            </span>
          ) : null}
        </div>

        {totalTokens > 0 ? (
          <span className="shrink-0 font-mono text-[11px] text-muted">
            {totalTokens.toLocaleString()} tok
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="grid gap-2 border-t border-border px-3 py-2.5 text-[12px] sm:grid-cols-2">
          <div className="flex items-start gap-2">
            <Scales size={14} className="mt-0.5 shrink-0 text-primary" />
            <div>
              <p className="text-[11px] text-muted">Scope & Direction</p>
              <p className="font-medium text-foreground">
                {scopeLabel} · {directionLabel}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Tag size={14} className="mt-0.5 shrink-0 text-primary" />
            <div>
              <p className="text-[11px] text-muted">Matched Category</p>
              <p className="font-medium text-foreground">{categoryPath || "Needs selection"}</p>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <FolderOpen size={14} className="mt-0.5 shrink-0 text-secondary" />
            <div>
              <p className="text-[11px] text-muted">Module & Counterparty</p>
              <p className="font-medium text-foreground">
                {matchedModule || "money"}
                {supplierName ? ` · ${supplierName}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Cpu size={14} className="mt-0.5 shrink-0 text-muted" />
            <div>
              <p className="text-[11px] text-muted">Model & Token Usage</p>
              <p className="font-mono text-[11.5px] text-foreground">
                {metadata?.provider ? `${metadata.provider}/${metadata.model ?? ""}` : "server-verified"}
                {totalTokens > 0 ? ` · ${inputTokens} in / ${outputTokens} out` : ""}
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
