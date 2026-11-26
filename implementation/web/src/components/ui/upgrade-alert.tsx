"use client";

// Inline upgrade prompt for forms and drawers that hit a plan limit.

import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { isPlanError, upgradePath } from "@/lib/errors";

export function UpgradeAlert({ error, label = "Upgrade plan", className }: { error: unknown; label?: string; className?: string }) {
  if (!isPlanError(error)) return null;
  return (
    <div className={`flex flex-col gap-3 rounded-2xl border border-secondary/40 bg-secondary-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${className ?? ""}`}>
      <p className="text-[13px] text-foreground">{error.message}</p>
      <Link href={upgradePath(error)} className="shrink-0"><AppButton size="sm" label={label} /></Link>
    </div>
  );
}

/** Upgrade prompt for plan errors, plain error alert for anything else. */
export function ErrorOrUpgrade({ error, label }: { error: unknown; label?: string }) {
  if (!error) return null;
  if (isPlanError(error)) return <UpgradeAlert error={error} label={label} />;
  return <Alert status="error" description={error instanceof Error ? error.message : "Something went wrong."} />;
}
