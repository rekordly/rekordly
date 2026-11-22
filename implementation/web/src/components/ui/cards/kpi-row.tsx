"use client";

import { Children, type ReactNode } from "react";

// The one row for stat, KPI and summary cards.
//
// Large screens always use four equal columns, so a card is a quarter of the row
// wherever it appears: two cards fill half the row and three fill three quarters,
// instead of stretching. Phones scroll the cards sideways; small screens use two columns.
//
// `layout="bento"` keeps a 2 × 2 block for dashboards, where the row sits inside a
// wider grid next to a hero card.

export type KpiRowLayout = "row" | "bento";

export const KPI_GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4";

export function KpiRow({ children, className = "", layout = "row" }: { children: ReactNode; className?: string; layout?: KpiRowLayout }) {
  const columns = layout === "row" ? "lg:grid-cols-4" : "";
  return (
    <div
      className={`-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 ${columns} ${className}`}
    >
      {Children.map(children, (child) => (child ? <div className="w-[72%] shrink-0 snap-start sm:w-auto [&>*]:h-full">{child}</div> : null))}
    </div>
  );
}
