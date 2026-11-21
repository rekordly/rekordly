// Pure maths for charge presets: what they suggest for a payment, and major/minor
// conversions. No imports beyond types, so node --test can load it directly.

import type { ChargeCategoryKey, ChargePreset } from "./charges-taxes";

// ─── Suggested charges ───────────────────────────────────────────────

export interface SuggestedCharge {
  /** Stable while the form is open, for React keys and edits. */
  key: string;
  preset_id?: number;
  label: string;
  category_key: ChargeCategoryKey;
  amount_minor: bigint;
  vat_minor: bigint;
}

const VAT_BPS = BigInt(750);
const TEN_THOUSAND = BigInt(10000);

function presetBaseCharge(preset: ChargePreset, amount: bigint): bigint {
  switch (preset.kind) {
    case "flat":
      return BigInt(preset.flat_minor || "0");
    case "percent": {
      // Round half up to the nearest kobo.
      let charge = (amount * BigInt(preset.percent_bps) + TEN_THOUSAND / BigInt(2)) / TEN_THOUSAND;
      if (preset.cap_minor !== undefined && preset.cap_minor !== null && preset.cap_minor !== "") {
        const cap = BigInt(preset.cap_minor);
        if (charge > cap) charge = cap;
      }
      return charge;
    }
    case "tiered": {
      for (const tier of preset.tiers) {
        if (tier.up_to_minor === undefined || tier.up_to_minor === null || amount <= BigInt(tier.up_to_minor)) {
          return BigInt(tier.amount_minor);
        }
      }
      return BigInt(0);
    }
  }
}

/**
 * The charges the presets suggest for a payment. Nothing here is saved: the
 * form shows them so the user can keep, change or remove each one.
 */
export function suggestCharges(
  presets: readonly ChargePreset[],
  payment: { direction: "money_in" | "money_out" | "transfer"; amountMinor: bigint; accountId?: number; accountType?: string; purpose?: string },
): SuggestedCharge[] {
  if (payment.amountMinor <= BigInt(0)) return [];
  // A transfer is money out of the source account.
  const direction = payment.direction === "transfer" ? "money_out" : payment.direction;
  const purpose = payment.direction === "transfer" ? "transfer" : payment.purpose ?? "";
  const out: SuggestedCharge[] = [];
  for (const preset of presets) {
    if (!preset.is_active) continue;
    if (preset.direction !== "both" && preset.direction !== direction) continue;
    if (payment.amountMinor < BigInt(preset.min_amount_minor || "0")) continue;
    if (preset.account_types.length && (!payment.accountType || !preset.account_types.includes(payment.accountType))) continue;
    if (preset.money_account_ids.length && (!payment.accountId || !preset.money_account_ids.includes(payment.accountId))) continue;
    if (purpose && preset.exempt_purposes.includes(purpose)) continue;
    const base = presetBaseCharge(preset, payment.amountMinor);
    if (base <= BigInt(0)) continue;
    const vat = preset.add_vat ? (base * VAT_BPS + TEN_THOUSAND / BigInt(2)) / TEN_THOUSAND : BigInt(0);
    out.push({
      key: `preset-${preset.id}`,
      preset_id: preset.id,
      label: preset.name,
      category_key: preset.category_key,
      amount_minor: base + vat,
      vat_minor: vat,
    });
  }
  return out;
}

/** Minor units → a plain major string for the API ("1075" → "10.75"). */
export function minorToMajorString(minor: bigint, exponent: number): string {
  const negative = minor < BigInt(0);
  const digits = (negative ? -minor : minor).toString().padStart(exponent + 1, "0");
  const whole = exponent ? digits.slice(0, -exponent) : digits;
  const fraction = exponent ? digits.slice(-exponent) : "";
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** A typed major amount → minor units, or null when it is not a valid amount. */
export function majorStringToMinor(major: string, exponent: number): bigint | null {
  const value = major.replace(/,/g, "").trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > exponent) return null;
  return BigInt(whole + fraction.padEnd(exponent, "0"));
}
