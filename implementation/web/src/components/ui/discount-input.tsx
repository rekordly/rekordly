"use client";

import { discountInMinor, type DiscountValue } from "@/lib/discount";
import { majorToMinor, minorToMajor } from "@/lib/pos";
import { MoneyInput, type MoneyInputProps } from "./money-input";

export function DiscountInput({ value, onValueChange, baseMinor, currency = "NGN", exponent = 2, ...props }:
  Omit<MoneyInputProps, "value" | "onValueChange" | "startContent"> & {
    value: DiscountValue;
    onValueChange: (value: DiscountValue) => void;
    baseMinor: bigint;
  }) {
  const percent = value.mode === "percent";
  const discount = discountInMinor(value, baseMinor, exponent);
  const toggle = () => {
    const mode = percent ? "fixed" : "percent";
    const points = baseMinor > BigInt(0) ? (discount * BigInt(10_000) + baseMinor / BigInt(2)) / baseMinor : BigInt(0);
    const amount = value.amount ? (percent
      ? minorToMajor(discount, exponent)
      : minorToMajor(points > BigInt(10_000) ? BigInt(10_000) : points, 2)) : "";
    onValueChange({ mode, amount });
  };

  return <MoneyInput
    {...props}
    currency={currency}
    exponent={percent ? 2 : exponent}
    value={value.amount}
    onValueChange={(next) => onValueChange({
      mode: value.mode,
      amount: percent && majorToMinor(next, 2) > BigInt(10_000) ? "100" : next,
    })}
    startContent={<button type="button" onClick={toggle}
      aria-label={percent ? `Switch to a fixed discount in ${currency}` : "Switch to a percentage discount"}
      className="cursor-pointer rounded-md border border-border bg-surface-secondary px-2 py-1 text-xs font-semibold text-foreground hover:bg-surface">
      {percent ? "%" : currency}
    </button>}
  />;
}
