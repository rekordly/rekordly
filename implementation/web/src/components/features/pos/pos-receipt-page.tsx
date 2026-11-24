"use client";

// Reprint or share the receipt of a counter sale.

import { Printer, WhatsappLogo } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { Page, PageHeader } from "@/components/ui/page";
import { moneyKeys } from "@/lib/money";
import { posApi } from "@/lib/pos";

import { DocumentError, DocumentSkeleton } from "../finance/document-page";
import { WorkspaceGate } from "../finance/shared";
import { ReceiptPaper, ReceiptPrintStyles, receiptWhatsAppText } from "./pos-receipt";

export function PosReceiptPage({ saleId }: { saleId: number }) {
  return <WorkspaceGate businessOnly>{(ws) => <ReceiptContent workspaceId={ws.workspaceId} saleId={saleId} />}</WorkspaceGate>;
}

function ReceiptContent({ workspaceId, saleId }: { workspaceId: number; saleId: number }) {
  const back = { href: `/sales/${saleId}`, label: "Sale" };
  const receipt = useQuery({ queryKey: [...moneyKeys.workspace(workspaceId), "pos-receipt", saleId], queryFn: () => posApi.receipt(workspaceId, saleId) });
  if (receipt.isPending) return <DocumentSkeleton />;
  if (receipt.isError || !receipt.data) return <DocumentError back={back} message="This sale has no counter receipt." />;
  const share = `https://wa.me/?text=${encodeURIComponent(receiptWhatsAppText(receipt.data))}`;
  return (
    <Page>
      <ReceiptPrintStyles />
      <PageHeader
        title={`Receipt ${receipt.data.receipt_number}`}
        back={<Link href={back.href} className="hover:text-foreground">Back to sale</Link>}
        actions={
          <HeaderActions
            items={[{ key: "whatsapp", label: "Send on WhatsApp", icon: <WhatsappLogo />, onClick: () => window.open(share, "_blank", "noopener,noreferrer") }]}
            primary={<AppButton startContent={<Printer />} label="Print" onPress={() => window.print()} />}
          />
        }
      />
      <div className="pos-print-area mx-auto w-full max-w-sm overflow-hidden rounded-2xl border border-border shadow-sm">
        <ReceiptPaper receipt={receipt.data} />
      </div>
    </Page>
  );
}
