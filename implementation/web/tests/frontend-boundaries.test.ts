import assert from "node:assert/strict";
import test from "node:test";
import { keepPreviousInScope } from "../src/lib/query-placeholder.ts";
import { safeWebUrl } from "../src/lib/safe-url.ts";

test("list pagination retains previous rows only for the same workspace and resource", () => {
  const placeholder = keepPreviousInScope(["money", 9, "sales"]);
  const rows = [{ id: 20 }];
  assert.equal(placeholder(rows, { queryKey: ["money", 9, "sales", 2] }), rows);
  assert.equal(placeholder(rows, { queryKey: ["money", 8, "sales", 2] }), undefined);
  assert.equal(placeholder(rows, { queryKey: ["money", 9, "purchases", 2] }), undefined);
});

test("web navigation permits HTTP(S) and rejects executable schemes and embedded credentials", () => {
  assert.equal(safeWebUrl("https://shop.example/orders/42"), "https://shop.example/orders/42");
  assert.equal(safeWebUrl("/orders/42", "https://shop.example"), "https://shop.example/orders/42");
  assert.equal(safeWebUrl("java\nscript:alert(1)", "https://shop.example"), null);
  assert.equal(safeWebUrl("https://username:password@shop.example"), null);
});
