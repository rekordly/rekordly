"use client";

// AI Elements "Context": a small ring showing how much of the AI allowance is
// used. Tap it for a compact card: credits used of the total, a thin bar, the
// breakdown, when it resets, and a link to billing.

import { Popover } from "@heroui/react";
import Link from "next/link";

import { formatDate } from "@/lib/format";
import type { AIUsageSummary } from "@/types/ai-imports";

/** 8420 → "8.4k", 128000 → "128k". */
function compact(value: number) {
  if (Math.abs(value) < 1000) return String(value);
  return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

function toneFor(used: number) {
  return used >= 0.9 ? "var(--danger)" : used >= 0.75 ? "var(--warning)" : "var(--foreground)";
}

function Ring({ used, size = 16 }: { used: number; size?: number }) {
  const stroke = 2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.min(Math.max(used, 0), 1) * circumference;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--border)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={toneFor(used)} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`} />
    </svg>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

const trigger = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2 text-[12px] font-medium text-muted outline-none transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent";

export function CreditsContext({ usage }: { usage?: AIUsageSummary }) {
  if (!usage) {
    return <span className={trigger}><Ring used={0} /></span>;
  }
  const remaining = usage.total_credits_remaining ?? usage.credits_remaining;
  const limit = (usage.recurring_limit ?? usage.monthly_credit_limit) + (usage.pack_limit ?? 0);
  const usedCredits = Math.max(limit - remaining, 0);
  const used = limit > 0 ? usedCredits / limit : 0;
  const percent = Math.min(100, Math.round(used * 100));
  const tokens = usage.period_total_tokens ?? 0;

  return (
    <Popover>
      <Popover.Trigger aria-label={`AI credits: ${percent}% used, ${remaining} left`} className={trigger}>
        <Ring used={used} />
        <span className="tabular">{percent}%</span>
      </Popover.Trigger>
      <Popover.Content placement="top end" offset={8} className="w-64 rounded-xl border border-border bg-overlay p-3 shadow-lg">
        <Popover.Dialog aria-label="AI credits" className="flex flex-col gap-3 text-[13px] outline-none">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium">AI credits</span>
            <span className="text-muted tabular">{compact(usedCredits)} / {compact(limit)}</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-surface-tertiary" role="progressbar" aria-label="Credits used" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full" style={{ width: `${percent}%`, background: toneFor(used) }} />
          </div>
          <div className="flex flex-col gap-1">
            <Row label="Left" value={remaining.toLocaleString()} />
            <Row label="Monthly" value={`${compact(usage.recurring_remaining ?? usage.credits_remaining)} / ${compact(usage.recurring_limit ?? usage.monthly_credit_limit)}`} />
            {(usage.pack_limit ?? 0) > 0 ? <Row label="Credit pack" value={`${compact(usage.pack_remaining ?? 0)} / ${compact(usage.pack_limit ?? 0)}`} /> : null}
            {usage.per_user_daily_limit > 0 ? <Row label="Today" value={`${usage.user_daily_used} / ${usage.per_user_daily_limit}`} /> : null}
            {tokens > 0 ? <Row label="Tokens" value={compact(tokens)} /> : null}
            {usage.reset_at ? <Row label="Resets" value={formatDate(usage.reset_at)} /> : null}
          </div>
          <Link href="/billing" className="-mx-1 -mb-1 rounded-lg px-1 py-1 text-center text-[12px] font-semibold bg-primary text-white hover:text-primary hover:bg-primary-soft">
            {usage.can_buy_pack ? "Add credits" : "Billing & plans"}
          </Link>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
