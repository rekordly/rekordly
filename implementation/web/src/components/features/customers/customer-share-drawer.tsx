"use client";

import { Copy, Envelope, WhatsappLogo } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { FormDrawer } from "@/components/ui/form-drawer";
import { financeApi } from "@/lib/money";

/** An expiring link to the customer's statement, to send by WhatsApp or email. */
export function CustomerShareDrawer({ workspaceId, customer, onClose }: { workspaceId: number; customer: { id: number; name: string; email?: string | null }; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const share = useQuery({
    queryKey: ["customer-statement-share", workspaceId, customer.id],
    queryFn: () => financeApi.createCustomerStatementShare(workspaceId, customer.id, { expiry_days: 14 }),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const url = share.data ? `${window.location.origin}${share.data.share_url}` : "";
  const message = `Hello ${customer.name}, here is your statement of account: ${url}`;

  return (
    <FormDrawer isOpen onOpenChange={(open) => !open && onClose()} title="Share statement" description={`Send ${customer.name} a link that works for 14 days.`}>
      {share.isError ? (
        <Alert status="error" description={share.error instanceof Error ? share.error.message : "Could not create the link"} />
      ) : !url ? (
        <div className="h-11 animate-pulse rounded-2xl bg-surface-secondary" aria-label="Creating link" />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <input readOnly value={url} aria-label="Statement link" className="field-shell h-11 min-w-0 flex-1 rounded-2xl px-3.5 text-[13px] text-foreground" />
            <AppButton startContent={<Copy size={15} />} label={copied ? "Copied" : "Copy"} onPress={() => {
              void navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"
              className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-[13px] font-semibold text-foreground hover:bg-surface-secondary">
              <WhatsappLogo size={18} weight="fill" className="text-success" /> WhatsApp
            </a>
            <a href={`mailto:${customer.email || ""}?subject=${encodeURIComponent("Statement of account")}&body=${encodeURIComponent(message)}`}
              className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-[13px] font-semibold text-foreground hover:bg-surface-secondary">
              <Envelope size={18} /> Email
            </a>
          </div>
        </div>
      )}
    </FormDrawer>
  );
}
