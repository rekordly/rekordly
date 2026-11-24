"use client";

import { AppButton } from "@/components/ui/app-button";
import { AppModal } from "@/components/ui/app-modal";
import { financeApi } from "@/lib/money";

import { useFinanceAction } from "./shared";

export function FulfillSaleDialog({ workspaceId, invoiceId, onClose }: {
  workspaceId: number;
  invoiceId: number;
  onClose: () => void;
}) {
  const fulfill = useFinanceAction<void>(workspaceId, () => financeApi.fulfillInvoice(workspaceId, invoiceId),
    { success: "Delivery recorded", onDone: onClose });
  return <AppModal isOpen onOpenChange={(open) => { if (!open && !fulfill.isPending) onClose(); }}
    title="Mark goods delivered" description="All stock items on this sale will be taken out of inventory."
    footer={<>
      <AppButton label="Cancel" variant="ghost" isDisabled={fulfill.isPending} onPress={onClose} />
      <AppButton label="Mark delivered" isLoading={fulfill.isPending} onPress={() => fulfill.mutate()} />
    </>} />;
}
