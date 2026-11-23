import { majorToMinor } from "./pos.ts";

export interface DiscountValue {
  mode: "fixed" | "percent";
  amount: string;
}

export const EMPTY_DISCOUNT: DiscountValue = { mode: "fixed", amount: "" };

export function discountInMinor(discount: DiscountValue, baseMinor: bigint, exponent: number): bigint {
  if (discount.mode === "fixed") return majorToMinor(discount.amount, exponent);
  const points = majorToMinor(discount.amount, 2);
  const max = BigInt(10_000);
  return (baseMinor * (points < max ? points : max) + BigInt(5_000)) / max;
}
