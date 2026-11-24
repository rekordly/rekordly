"use client";

// Share of a whole as a donut (e.g. spending by category). Colours come from the
// validated --viz-1…6 tokens in fixed order; anything past six folds into
// "Other". Every slice is named in the legend with its amount and share, so
// identity never depends on colour alone. Hover a slice for its tooltip.

import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { CardFrame, CardHeader, CardSkeleton } from "./card-frame";

export interface DonutSlice {
  key: string;
  label: string;
  /** Exact minor-unit amount as a string; drawing uses a bounded share. */
  minor: string;
  display: string;
}

const COLORS = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"];
const OTHER = "var(--viz-other)";

export function DonutCard({ title, icon, action, slices, centerLabel, centerValue, formatMinor, loading, className, empty = "Nothing to show yet." }: {
  title: string;
  icon?: PhosphorIcon;
  action?: ReactNode;
  slices: DonutSlice[];
  centerLabel: string;
  centerValue: ReactNode;
  /** Formats a minor-unit amount (used for the folded "Other" slice). */
  formatMinor: (minor: string) => string;
  loading?: boolean;
  className?: string;
  empty?: ReactNode;
}) {
  if (loading) return <CardSkeleton className={className} lines={7} />;
  const sorted = [...slices].filter((slice) => BigInt(slice.minor) > BigInt(0)).sort((a, b) => (BigInt(b.minor) > BigInt(a.minor) ? 1 : -1));
  const top = sorted.slice(0, sorted.length > 6 ? 5 : 6);
  const rest = sorted.slice(top.length);
  const restMinor = rest.reduce((sum, slice) => sum + BigInt(slice.minor), BigInt(0));
  const shown = [...top.map((slice, index) => ({ ...slice, color: COLORS[index] })),
    ...(rest.length ? [{ key: "other", label: `Other (${rest.length})`, minor: restMinor.toString(), display: formatMinor(restMinor.toString()), color: OTHER }] : [])];
  const total = shown.reduce((sum, slice) => sum + BigInt(slice.minor), BigInt(0));
  const share = (minor: string) => (total > BigInt(0) ? Number((BigInt(minor) * BigInt(1000)) / total) / 10 : 0);
  const data = shown.map((slice) => ({ ...slice, value: share(slice.minor) }));

  return (
    <CardFrame className={className}>
      <CardHeader icon={icon} title={title} action={action} />
      {data.length ? (
        <>
          <div className="relative mx-auto mt-4 aspect-square w-full max-w-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data} dataKey="value" nameKey="label" innerRadius="64%" outerRadius="100%" paddingAngle={data.length > 1 ? 1.5 : 0}
                  stroke="var(--surface)" strokeWidth={2} cornerRadius={4} startAngle={90} endAngle={-270} isAnimationActive={false}>
                  {data.map((slice) => <Cell key={slice.key} fill={slice.color} />)}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    const slice = payload?.[0]?.payload as (typeof data)[number] | undefined;
                    if (!active || !slice) return null;
                    return (
                      <div className="rounded-xl border border-border bg-overlay px-3.5 py-2.5 text-foreground shadow-sm">
                        <p className="text-[13px] text-muted">{slice.label}</p>
                        <p className="text-[15px] font-bold tabular">{slice.display} <span className="text-[12px] font-medium text-muted">· {slice.value}%</span></p>
                      </div>
                    );
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="text-[12px] text-muted">{centerLabel}</p>
                <p className="text-[18px] font-bold tracking-[-0.02em] tabular">{centerValue}</p>
              </div>
            </div>
          </div>
          <ul className="mt-5 space-y-2.5">
            {data.map((slice) => (
              <li key={slice.key} className="flex items-center gap-2.5 text-[13px]">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: slice.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{slice.label}</span>
                <span className="shrink-0 font-semibold tabular">{slice.display}</span>
                <span className="w-11 shrink-0 text-right text-muted tabular">{slice.value}%</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="mt-4 grid h-48 place-items-center text-[13px] text-muted">{empty}</div>
      )}
    </CardFrame>
  );
}
