"use client";

import { toast } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppModal } from "@/components/ui/app-modal";
import { docsSharingApi } from "@/lib/docs-sharing";
import { financeApi, moneyKeys } from "@/lib/money";
import type { Invoice } from "@/types/finance";

import { useFinanceAction } from "./shared";

export function SendInvoiceModal({ workspaceId, invoice, onClose }: {
  workspaceId: number;
  invoice: Invoice;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState<string>();
  const customer = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "invoice-recipient", invoice.customer_id],
    queryFn: () => financeApi.getContact(workspaceId, "customers", invoice.customer_id),
  });
  const recipient = (email ?? customer.data?.email ?? "").trim();
  const issueIfDraft = async (key: string) => {
    const latest = await financeApi.getInvoice(workspaceId, invoice.id);
    if (latest.invoice.status === "draft") {
      await financeApi.finalizeInvoice(workspaceId, invoice.id, key);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    }
  };
  const send = useFinanceAction(workspaceId, async (address: string, key) => {
    await issueIfDraft(key);
    const delivery = await docsSharingApi.sendDocumentEmail(workspaceId, "invoice", invoice.id, address, key);
    return delivery;
  }, { success: "", keepKeyOnError: true, onDone: (result) => {
    const delivery = result as Awaited<ReturnType<typeof docsSharingApi.sendDocumentEmail>>;
    if (["accepted", "delivered", "opened"].includes(delivery.status)) {
      toast.success("Invoice sent");
      onClose();
    } else if (delivery.status === "retry_scheduled" || delivery.status === "queued") {
      toast.warning("Email is pending. You can also share the invoice link.");
    } else {
      toast.danger("The invoice is issued, but the email could not be sent.");
    }
  } });
  const copyLink = useFinanceAction(workspaceId, async (_: void, key) => {
    await issueIfDraft(key);
    const share = await financeApi.createInvoiceShare(workspaceId, invoice.id);
    await navigator.clipboard.writeText(new URL(share.share_url, window.location.origin).href);
  }, { success: "Invoice link copied", onDone: onClose });

  return <AppModal isOpen title="Send invoice" description={invoice.invoice_number}
    onOpenChange={(open) => { if (!open && !send.isPending && !copyLink.isPending) onClose(); }}
    onSubmit={(event) => { event.preventDefault(); if (recipient && !send.isPending && !copyLink.isPending) send.mutate(recipient); }}
    footer={<>
      <AppButton type="button" label="Copy share link" variant="secondary" isLoading={copyLink.isPending} isDisabled={send.isPending}
        onPress={() => copyLink.mutate()} />
      <AppButton type="submit" label="Send email" isLoading={send.isPending} isDisabled={!recipient || copyLink.isPending} />
    </>}>
    <AppInput type="email" label="Customer email" value={email ?? customer.data?.email ?? ""}
      onChange={(event) => setEmail(event.target.value)} isRequired />
  </AppModal>;
}
