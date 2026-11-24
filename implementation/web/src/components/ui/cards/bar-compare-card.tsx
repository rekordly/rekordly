"use client";

// Grouped bars: two (or three) series side by side per period, e.g. income vs
// spending by month. One y-axis, thin rounded bars, a 2px gap between bars,
// a legend that also shows each series' total, and a per-month hover tooltip.

import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { CardFrame, CardHeader, CardSkeleton } from "./card-frame";

export interface BarSeries {
  key: string;
  label: string;
  /** A CSS colour, e.g. "var(--primary)". */
  color: string;
  /** The series total, shown in the legend. */
  total?: ReactNode;
}

export interface BarPoint {
  label: string;
  /** Bounded, unitless positions for drawing (keep exact money in `display`). */
  values: Record<string, number>;
  display: Record<string, string>;
}

export function BarCompareCard({ title, icon, action, series, data, formatAxis, loading, className, height = 260, empty = "Nothing to chart yet." }: {
  title: string;
  icon?: PhosphorIcon;
  action?: ReactNode;
  series: BarSeries[];
  data: BarPoint[];
  formatAxis?: (value: number) => string;
  loading?: boolean;
  className?: string;
  height?: number;
  empty?: ReactNode;
}) {
  if (loading) return <CardSkeleton className={className} lines={7} />;
  const rows = data.map((point) => ({ label: point.label, ...point.values, _point: point }));
  const hasData = data.some((point) => Object.values(point.values).some((value) => value !== 0));

  return (
    <CardFrame className={className}>
      <CardHeader icon={icon} title={title} action={action} />
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
        {series.map((item) => (
          <div key={item.key} className="min-w-0">
            <p className="flex items-center gap-2 text-[12px] text-muted">
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden="true" />
              {item.label}
            </p>
            {item.total !== undefined ? <p className="mt-0.5 text-[17px] font-bold tabular">{item.total}</p> : null}
          </div>
        ))}
      </div>
      {hasData ? (
        <div className="mt-4 -mb-1" style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%">
              <CartesianGrid vertical={false} stroke="var(--separator)" strokeDasharray="4 4" />
              <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} stroke="var(--muted)" />
              <YAxis axisLine={false} tickLine={false} fontSize={11} width={48} stroke="var(--muted)" tickFormatter={formatAxis} />
              <Tooltip
                cursor={{ fill: "var(--surface-secondary)", opacity: 0.6 }}
                content={({ active, payload }) => {
                  const point = (payload?.[0]?.payload as { _point?: BarPoint } | undefined)?._point;
                  if (!active || !point) return null;
                  return (
                    <div className="rounded-xl border border-border bg-overlay px-3.5 py-3 text-foreground shadow-sm">
                      <p className="text-[13px] text-muted">{point.label}</p>
                      <dl className="mt-1.5 space-y-1">
                        {series.map((item) => (
                          <div key={item.key} className="flex items-center justify-between gap-6 text-[13px]">
                            <dt className="flex items-center gap-2 text-muted">
                              <span className="size-2.5 rounded-sm" style={{ background: item.color }} aria-hidden="true" />
                              {item.label}
                            </dt>
                            <dd className="font-semibold tabular">{point.display[item.key]}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  );
                }}
              />
              {series.map((item) => (
                <Bar key={item.key} dataKey={item.key} name={item.label} fill={item.color} radius={[4, 4, 0, 0]} maxBarSize={22} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="mt-4 grid place-items-center text-[13px] text-muted" style={{ height }}>{empty}</div>
      )}
    </CardFrame>
  );
}
