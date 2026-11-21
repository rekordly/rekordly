"use client";

import {
  DOCUMENT_SECTIONS,
  majorToMinorBigInt,
  multiplyQtyByMinor,
  type EditorLineDraft,
} from "@/lib/documents-editor";
import { formatMinorAmount } from "@/lib/money";
import type { CustomerViewMode, DocumentSection } from "@/types/finance";

export function CustomerViewPreview({
  customerView,
  useSections,
  lines,
  sectionTotals,
  subtotalMinor,
  currency,
  exponent = 2,
}: {
  customerView: CustomerViewMode;
  useSections: boolean;
  lines: EditorLineDraft[];
  sectionTotals: Record<DocumentSection, bigint>;
  subtotalMinor: bigint;
  currency: string;
  exponent?: number;
}) {
  const fmt = (v: bigint) => formatMinorAmount(v.toString(), currency, exponent);

  return (
    <div className="rounded-xl border border-border/60 bg-surface-secondary/35 p-3 text-[12px]">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
        What the customer sees
      </p>
      {lines.length === 0 ? (
        <p className="text-muted">Add a line to preview.</p>
      ) : customerView === "total_only" ? (
        <div className="flex items-center justify-between gap-2 font-medium text-foreground">
          <span>Total for the work</span>
          <span className="tabular">{fmt(subtotalMinor)}</span>
        </div>
      ) : customerView === "section_totals" ? (
        <div className="space-y-1.5">
          {DOCUMENT_SECTIONS.filter((sec) => lines.some((l) => (useSections ? l.section : "items") === sec.key)).map(
            (sec) => (
              <div key={sec.key} className="flex items-center justify-between gap-2 text-foreground">
                <span>{sec.label}</span>
                <span className="tabular font-medium">{fmt(sectionTotals[sec.key] ?? BigInt(0))}</span>
              </div>
            ),
          )}
        </div>
      ) : (
        <div className="space-y-1">
          {lines.slice(0, 5).map((l) => {
            const amt = multiplyQtyByMinor(l.quantity || "1", majorToMinorBigInt(l.unit_price, exponent));
            return (
              <div key={l.localId} className="flex items-center justify-between gap-2 text-foreground">
                <span className="truncate">
                  {l.description || "Untitled"} × {l.quantity || "1"}
                </span>
                <span className="shrink-0 tabular">{fmt(amt)}</span>
              </div>
            );
          })}
          {lines.length > 5 ? (
            <p className="text-[11px] text-muted">+{lines.length - 5} more line{lines.length - 5 === 1 ? "" : "s"}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
