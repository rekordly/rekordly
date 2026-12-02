import assert from "node:assert/strict";
import test from "node:test";

import { adminRouting, isAdminHost, isAdminPublicPath } from "../src/lib/admin-host.ts";

test("admin host maps paths under /admin", () => {
  assert.deepEqual(adminRouting("admin.rekordly.com", "/"), { kind: "rewrite", path: "/admin" });
  assert.deepEqual(adminRouting("admin.rekordly.com", "/users"), { kind: "rewrite", path: "/admin/users" });
  assert.deepEqual(adminRouting("admin.staging.rekordly.com:443", "/billing"), { kind: "rewrite", path: "/admin/billing" });
  assert.deepEqual(adminRouting("admin.localhost:3000", "/beta"), { kind: "rewrite", path: "/admin/beta" });
});

test("admin host serves its own sign-in page at /login", () => {
  assert.deepEqual(adminRouting("admin.rekordly.com", "/login"), { kind: "rewrite", path: "/admin/login" });
  assert.equal(isAdminPublicPath("/admin/login"), true);
  assert.equal(isAdminPublicPath("/admin"), false);
  assert.equal(isAdminPublicPath("/admin/users"), false);
});

test("admin host leaves API, auth callbacks, assets and /admin alone", () => {
  for (const path of ["/forgot-password", "/api/v1/x", "/_next/static/a.js", "/admin", "/admin/users", "/auth/magic", "/logo.png"]) {
    assert.deepEqual(adminRouting("admin.rekordly.com", path), { kind: "none" }, path);
  }
  assert.deepEqual(adminRouting("admin.rekordly.com", "/administrator"), { kind: "rewrite", path: "/admin/administrator" });
});

test("public production hosts hide /admin", () => {
  for (const host of ["rekordly.com", "www.rekordly.com", "app.rekordly.com", "app.rekordly.app"]) {
    assert.deepEqual(adminRouting(host, "/admin"), { kind: "block" }, host);
    assert.deepEqual(adminRouting(host, "/admin/users"), { kind: "block" }, host);
    assert.deepEqual(adminRouting(host, "/dashboard"), { kind: "none" }, host);
  }
});

test("localhost can open /admin for testing", () => {
  assert.deepEqual(adminRouting("localhost:3000", "/admin"), { kind: "none" });
  assert.deepEqual(adminRouting("127.0.0.1:3000", "/admin/users"), { kind: "none" });
  assert.equal(isAdminHost("ADMIN.Rekordly.com"), true);
  assert.equal(isAdminHost("myadmin.rekordly.com"), false);
});
