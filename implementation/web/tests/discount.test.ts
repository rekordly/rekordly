import assert from "node:assert/strict";
import { test } from "node:test";
import { discountInMinor } from "../src/lib/discount.ts";

test("percentage discounts use exact minor units, round half up, and cap at 100%", () => {
  assert.equal(discountInMinor({ mode: "percent", amount: "12.50" }, BigInt("10100"), 2), BigInt("1263"));
  assert.equal(discountInMinor({ mode: "percent", amount: "100.01" }, BigInt("9007199254740993"), 2), BigInt("9007199254740993"));
  assert.equal(discountInMinor({ mode: "fixed", amount: "125.50" }, BigInt("50000"), 2), BigInt("12550"));
});
