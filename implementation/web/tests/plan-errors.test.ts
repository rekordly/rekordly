import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiClientError, isPlanError, parseApiErrorEnvelope, upgradePath } from "../src/lib/errors.ts";

test("plan errors keep their code, message and upgrade link", () => {
  const parsed = parseApiErrorEnvelope(
    { error: { code: "PLAN_FEATURE_LOCKED", message: "Upgrade to use Point of sale.", module: "pos", upgrade_url: "/plans" } },
    402,
  );
  assert.equal(parsed.code, "PLAN_FEATURE_LOCKED");
  assert.equal(parsed.message, "Upgrade to use Point of sale.");
  assert.equal(parsed.module, "pos");
  assert.equal(parsed.upgradeUrl, "/plans");

  const seats = parseApiErrorEnvelope({ error: { code: "SEAT_LIMIT_REACHED", message: "All 3 login seats are in use." } }, 409);
  assert.equal(seats.code, "SEAT_LIMIT_REACHED");
});

test("isPlanError and upgradePath only trust same-site paths", () => {
  const locked = new ApiClientError({ code: "PLAN_LIMIT_REACHED", message: "Limit", status: 409, upgradeUrl: "/plans?from=business" });
  assert.equal(isPlanError(locked), true);
  assert.equal(upgradePath(locked), "/plans?from=business");

  const external = new ApiClientError({ code: "PLAN_LIMIT_REACHED", message: "Limit", upgradeUrl: "https://evil.example/plans" });
  assert.equal(upgradePath(external), "/plans");
  const protocolRelative = new ApiClientError({ code: "PLAN_LIMIT_REACHED", message: "Limit", upgradeUrl: "//evil.example" });
  assert.equal(upgradePath(protocolRelative), "/plans");

  assert.equal(isPlanError(new ApiClientError({ code: "FORBIDDEN", message: "No" })), false);
  assert.equal(isPlanError(new Error("plain")), false);
});
