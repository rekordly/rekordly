"use client";

import { CheckCircle, Clock, HandCoins, Receipt } from "@phosphor-icons/react";
import { ChoiceCards } from "@/components/ui/form-kit";

export type PaymentStatus = "paid" | "part" | "unpaid" | "receipt_only";

export function PaymentStatusField({ value, onChange, allowReceiptOnly = false }: {
  value: PaymentStatus;
  onChange: (status: PaymentStatus) => void;
  allowReceiptOnly?: boolean;
}) {
  return <ChoiceCards<PaymentStatus> label="Payment status" value={value} onChange={onChange}
    options={[
      { key: "paid", label: "Paid in full", description: "The full amount was settled", icon: CheckCircle },
      { key: "part", label: "Part paid", description: "Some now, the rest later", icon: HandCoins },
      { key: "unpaid", label: "Not paid yet", description: "The full amount is owed", icon: Clock },
      ...(allowReceiptOnly ? [{ key: "receipt_only" as const, label: "Receipt only", description: "Bill later", icon: Receipt }] : []),
    ]}
  />;
}
