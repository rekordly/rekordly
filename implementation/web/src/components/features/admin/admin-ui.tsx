"use client";

// Small shared pieces for the admin portal pages.

import { useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppTextarea } from "@/components/ui/app-textarea";
import { StatusPill, type StatusTone } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";

export const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

const TONES: Record<string, StatusTone> = {
  active: "success", enabled: "success", joined: "success", resolved: "success", paid: "success", success: "success", invited: "accent",
  in_progress: "accent", trialing: "accent", pending: "warning", new: "warning", past_due: "warning", grace: "warning",
  disabled: "danger", rejected: "danger", spam: "danger", failed: "danger", cancelled: "neutral", canceled: "neutral", expired: "neutral",
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="text-muted">—</span>;
  return <StatusPill tone={TONES[status] ?? "neutral"} dot>{status.replaceAll("_", " ")}</StatusPill>;
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="space-y-2">
      <Alert status="error" description={errorText(error, "Couldn't load this. The admin API may not be ready yet.")} />
      {onRetry ? <AppButton size="sm" variant="secondary" label="Try again" onPress={onRetry} /> : null}
    </div>
  );
}

/** A side sheet that asks for a reason before doing something sensitive. */
export function ReasonSheet({
  isOpen,
  onClose,
  title,
  description,
  confirmLabel,
  danger = false,
  isPending,
  onConfirm,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  isPending?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const close = () => {
    setReason("");
    onClose();
  };
  return (
    <SideSheet
      isOpen={isOpen}
      onClose={close}
      title={title}
      description={description}
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) onConfirm(reason.trim());
      }}
      footer={
        <>
          <AppButton variant="secondary" label="Cancel" onPress={close} />
          <AppButton type="submit" variant={danger ? "danger" : "primary"} label={confirmLabel} isLoading={isPending} isDisabled={!reason.trim()} />
        </>
      }
    >
      <div className="space-y-4">
        {children}
        <AppTextarea label="Reason" isRequired rows={3} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why are you doing this? It is saved in the audit log." />
      </div>
    </SideSheet>
  );
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
