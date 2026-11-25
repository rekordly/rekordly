"use client";

// AI Elements "Context": a small ring showing how much of the AI allowance is
// used. Tap it for the detail: credits left (monthly + pack), tokens used this
// period, when it resets, and a link to billing.

import { Popover } from "@heroui/react";
import Link from "next/link";

import { formatDate } from "@/lib/format";
import type { AIUsageSummary } from "@/types/ai-imports";

function Ring({ used, size = 18 }: { used: number; size?: number }) {
  const stroke = 2.5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.min(Math.max(used, 0), 1) * circumference;
  const tone = used >= 0.9 ? "var(--danger)" : used >= 0.75 ? "var(--warning)" : "var(--primary)";
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--separator)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={tone} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`} />
    </svg>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-6 text-[13px]">
      <span className="text-muted">{label}</span>
      <span className="font-medium tabular">{value}</span>
    </div>
  );
}

export function CreditsContext({ usage }: { usage?: AIUsageSummary }) {
  if (!usage) {
    return <span className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-[13px] text-muted"><Ring used={0} /> …</span>;
  }
  const remaining = usage.total_credits_remaining ?? usage.credits_remaining;
  const limit = (usage.recurring_limit ?? usage.monthly_credit_limit) + (usage.pack_limit ?? 0);
  const used = limit > 0 ? (limit - remaining) / limit : 0;
  const percent = Math.round(used * 100);
  const tokens = usage.period_total_tokens ?? 0;

  return (
    <Popover>
      <Popover.Trigger
        aria-label={`AI credits: ${remaining} left`}
        className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-3 text-[13px] font-medium text-muted outline-none transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Ring used={used} />
        <span className="tabular">{percent}%</span>
      </Popover.Trigger>
      <Popover.Content placement="bottom end" className="w-72 rounded-2xl border border-border bg-overlay p-0 shadow-xl">
        <Popover.Dialog className="outline-none">
          <div className="space-y-1 border-b border-separator p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[13px] text-muted">AI credits left</p>
              <p className="text-[13px] text-muted tabular">{percent}% used</p>
            </div>
            <p className="text-[24px] font-bold tracking-[-0.02em] tabular">{remaining.toLocaleString()}</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-secondary" aria-hidden="true">
              <div className={`h-full rounded-full ${used >= 0.9 ? "bg-danger" : used >= 0.75 ? "bg-warning" : "bg-primary"}`} style={{ width: `${Math.min(percent, 100)}%` }} />
            </div>
          </div>
          <div className="space-y-2 p-4">
            <Row label="Monthly" value={`${(usage.recurring_remaining ?? usage.credits_remaining).toLocaleString()} of ${(usage.recurring_limit ?? usage.monthly_credit_limit).toLocaleString()}`} />
            {(usage.pack_limit ?? 0) > 0 ? <Row label="Credit pack" value={`${(usage.pack_remaining ?? 0).toLocaleString()} of ${(usage.pack_limit ?? 0).toLocaleString()}`} /> : null}
            <Row label="Tokens this period" value={tokens.toLocaleString()} />
            {usage.per_user_daily_limit > 0 ? <Row label="Today" value={`${usage.user_daily_used} of ${usage.per_user_daily_limit}`} /> : null}
            {usage.reset_at ? <Row label="Resets" value={formatDate(usage.reset_at)} /> : null}
          </div>
          <div className="border-t border-separator p-3">
            <Link href="/billing" className="flex h-9 items-center justify-center rounded-xl text-[13px] font-semibold text-primary hover:bg-primary-soft">
              {usage.can_buy_pack ? "Add credits" : "Billing & plans"}
            </Link>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
