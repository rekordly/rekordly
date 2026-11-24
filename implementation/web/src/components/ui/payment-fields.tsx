"use client";

// The payment step, the same on every record that takes money now:
// status (Paid in full / Part paid / Not paid yet) → account → amount paid now.
// Used by sales, purchases, expenses and bills.

import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";

import { AppInput } from "./app-input";
import { FormGrid } from "./form-kit";
import { MoneyInput } from "./money-input";
import { PaymentStatusField, type PaymentStatus } from "./payment-status-field";

export function PaymentFields({
  workspaceId,
  currency,
  exponent = 2,
  status,
  onStatusChange,
  accountId,
  onAccountChange,
  paidAmount = "",
  onPaidAmountChange,
  accountLabel = "Paid from",
  paidPlaceholder = "0.00",
  amountLabel,
  date,
  onDateChange,
  allowReceiptOnly,
  recordingPayment = false,
  errors = {},
}: {
  workspaceId: number;
  currency?: string;
  exponent?: number;
  status?: PaymentStatus;
  onStatusChange?: (status: PaymentStatus) => void;
  accountId: string;
  onAccountChange: (id: string) => void;
  paidAmount?: string;
  onPaidAmountChange?: (value: string) => void;
  /** "Paid into" for money in, "Paid from" for money out. */
  accountLabel?: string;
  /** e.g. "Of ₦12,000". */
  paidPlaceholder?: string;
  amountLabel?: string;
  /** Show a payment date field when the payment can differ from the record date. */
  date?: string;
  onDateChange?: (value: string) => void;
  allowReceiptOnly?: boolean;
  /** The action already records a payment, so status is implicit. */
  recordingPayment?: boolean;
  errors?: { account?: string; paid?: string; date?: string };
}) {
  const paying = recordingPayment || status === "paid" || status === "part";
  return (
    <>
      {!recordingPayment && status && onStatusChange && <PaymentStatusField value={status} onChange={onStatusChange} allowReceiptOnly={allowReceiptOnly} />}
      {paying ? (
        <div className="animate-fade-up">
          <FormGrid>
            {onDateChange ? (
              <AppInput label="Payment date" type="date" isRequired value={date ?? ""} onChange={(event) => onDateChange(event.target.value)} errorMessage={errors.date} />
            ) : null}
            <PaymentAccountPicker
              workspaceId={workspaceId}
              label={accountLabel}
              currency={currency}
              value={accountId}
              onChange={onAccountChange}
              error={errors.account}
              isRequired
            />
            {onPaidAmountChange && (recordingPayment || status === "part") ? (
              <MoneyInput
                label={amountLabel ?? (recordingPayment ? "Amount paid" : "Amount paid now")}
                isRequired
                currency={currency}
                exponent={exponent}
                placeholder={paidPlaceholder}
                value={paidAmount}
                onValueChange={onPaidAmountChange}
                errorMessage={errors.paid}
              />
            ) : null}
          </FormGrid>
        </div>
      ) : null}
    </>
  );
}
