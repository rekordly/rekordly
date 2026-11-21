import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { majorStringToMinor, minorToMajorString, suggestCharges } from "../src/lib/charge-math.ts";
import type { ChargePreset } from "../src/lib/charges-taxes.ts";

const base: Omit<ChargePreset, "id" | "name" | "kind"> = {
  preset_key: "",
  direction: "money_out",
  flat_minor: "0",
  percent_bps: 0,
  tiers: [],
  min_amount_minor: "0",
  add_vat: false,
  account_types: [],
  money_account_ids: [],
  exempt_purposes: [],
  category_key: "bank_charges",
  is_active: true,
  position: 0,
};

const transferFee: ChargePreset = {
  ...base,
  id: 1,
  name: "Transfer fee",
  kind: "tiered",
  add_vat: true,
  account_types: ["bank", "mobile_wallet"],
  tiers: [
    { up_to_minor: "500000", amount_minor: "1000" },
    { up_to_minor: "5000000", amount_minor: "2500" },
    { amount_minor: "5000" },
  ],
};

const stampDuty: ChargePreset = {
  ...base,
  id: 2,
  name: "Stamp duty on transfers",
  kind: "flat",
  flat_minor: "5000",
  min_amount_minor: "1000000",
  account_types: ["bank", "mobile_wallet"],
  exempt_purposes: ["salary_payment", "transfer"],
  category_key: "stamp_duty",
};

const cardFee: ChargePreset = {
  ...base,
  id: 3,
  name: "Card fee",
  kind: "percent",
  direction: "money_in",
  percent_bps: 150,
  cap_minor: "200000",
  category_key: "processing_fees",
};

describe("suggestCharges", () => {
  it("suggests the transfer band with VAT and stamp duty from ₦10,000", () => {
    const charges = suggestCharges([transferFee, stampDuty], { direction: "money_out", amountMinor: BigInt(1000000), accountType: "bank" });
    assert.equal(charges.length, 2);
    // ₦25 + 7.5% VAT (₦1.875 → ₦1.88)
    assert.equal(charges[0].amount_minor, BigInt(2688));
    assert.equal(charges[0].vat_minor, BigInt(188));
    assert.equal(charges[1].amount_minor, BigInt(5000));
    assert.equal(charges[1].category_key, "stamp_duty");
  });

  it("skips stamp duty below ₦10,000 and on cash accounts", () => {
    assert.equal(suggestCharges([stampDuty], { direction: "money_out", amountMinor: BigInt(999999), accountType: "bank" }).length, 0);
    assert.equal(suggestCharges([stampDuty], { direction: "money_out", amountMinor: BigInt(2000000), accountType: "cash" }).length, 0);
  });

  it("skips exempt purposes and treats transfers as exempt from stamp duty", () => {
    assert.equal(suggestCharges([stampDuty], { direction: "money_out", amountMinor: BigInt(2000000), accountType: "bank", purpose: "salary_payment" }).length, 0);
    assert.equal(suggestCharges([stampDuty], { direction: "transfer", amountMinor: BigInt(2000000), accountType: "bank" }).length, 0);
  });

  it("caps percentage charges and only applies them in their direction", () => {
    const small = suggestCharges([cardFee], { direction: "money_in", amountMinor: BigInt(1000000) });
    assert.equal(small[0].amount_minor, BigInt(15000));
    const big = suggestCharges([cardFee], { direction: "money_in", amountMinor: BigInt(100000000) });
    assert.equal(big[0].amount_minor, BigInt(200000));
    assert.equal(suggestCharges([cardFee], { direction: "money_out", amountMinor: BigInt(1000000) }).length, 0);
  });

  it("ignores switched-off presets and empty amounts", () => {
    assert.equal(suggestCharges([{ ...stampDuty, is_active: false }], { direction: "money_out", amountMinor: BigInt(2000000), accountType: "bank" }).length, 0);
    assert.equal(suggestCharges([transferFee], { direction: "money_out", amountMinor: BigInt(0), accountType: "bank" }).length, 0);
  });
});

describe("amount conversions", () => {
  it("converts between major strings and minor units", () => {
    assert.equal(minorToMajorString(BigInt(1075), 2), "10.75");
    assert.equal(minorToMajorString(BigInt(5), 2), "0.05");
    assert.equal(majorStringToMinor("10,000.5", 2), BigInt(1000050));
    assert.equal(majorStringToMinor("1.234", 2), null);
    assert.equal(majorStringToMinor("abc", 2), null);
  });
});
