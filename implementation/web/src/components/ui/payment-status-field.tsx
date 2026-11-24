"use client";

import { CheckCircle, Clock, HandCoins, Receipt } from "@phosphor-icons/react";
import { ChoiceCards } from "@/components/ui/form-kit";

export type PaymentStatus = "paid" | "part" | "unpaid" | "receipt_only";

export function PaymentStatusField({ value, onChange, allowReceiptOnly = false, remainingOnly = false, requirePayment = false }: {
  value: PaymentStatus;
  onChange: (status: PaymentStatus) => void;
  allowReceiptOnly?: boolean;
  remainingOnly?: boolean;
  requirePayment?: boolean;
}) {
  return <ChoiceCards<PaymentStatus> label="Payment status" value={value} onChange={onChange}
    options={[
      { key: "paid", label: remainingOnly ? "Settle balance" : "Paid in full", description: remainingOnly ? "Receive the remaining balance now" : "The full amount was settled", icon: CheckCircle },
      { key: "part", label: remainingOnly ? "Record part payment" : "Part paid", description: "Some now, the rest later", icon: HandCoins },
      ...(!requirePayment ? [{ key: "unpaid" as const, label: remainingOnly ? "No payment now" : "Not paid yet", description: remainingOnly ? "Keep the current balance" : "The full amount is owed", icon: Clock }] : []),
      ...(allowReceiptOnly ? [{ key: "receipt_only" as const, label: "Receipt only", description: "Bill later", icon: Receipt }] : []),
    ]}
  />;
}
