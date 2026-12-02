import assert from "node:assert/strict";
import { test } from "node:test";

import { apiClient } from "../src/lib/api.ts";
import { ApiClientError } from "../src/lib/errors.ts";
import { buildPartitionKey, isPartitionOwnedByUser, type OfflineCapabilityManifest, type QueuedCommandRecord } from "../src/lib/offline-db.ts";
import {
  buildRedactedSyncDiagnostic,
  buildUnpostedIntentExport,
  checkQueueCapacity,
  canQueueOfflineCommand,
  computeBackoffMs,
  idMappingsFromSyncResult,
  isCashOnlyPosPayload,
  isConnectivityError,
  parseWorkspaceChange,
  resolveOfflineReferences,
  selectReadyOfflineCommands,
  sortCommandsTopologically,
  watchWorkspaceChanges,
  workspaceChangeMatchesQuery,
} from "../src/lib/sync-engine.ts";

function makeCmd(overrides: Partial<QueuedCommandRecord> = {}): QueuedCommandRecord {
  return {
    partition_key: "production:u_10:ws_20:v1",
    client_command_id: "cmd-1",
    idempotency_key: "off_1",
    command_type: "money_draft.create",
    schema_version: 1,
    user_id: 10,
    workspace_id: 20,
    created_at_local: "2026-11-12T10:00:00Z",
    confirmed_at_local: "",
    base_versions: {},
    permission_revision: "perm_abc",
    entitlement_revision: "ent_rev_1",
    dependencies: [],
    payload_hash: "sha256:abc",
    payload_bytes: 256,
    payload: { amount: "5000.00", currency: "NGN", description: "Fuel" },
    state: "queued",
    attempt_count: 0,
    next_attempt_at: null,
    last_safe_error: null,
    ...overrides,
  };
}

test("Blueprint 15: partition keys strictly isolate user and workspace", () => {
  const k1 = buildPartitionKey(10, 20, "production", 1);
  const k2 = buildPartitionKey(11, 20, "production", 1);
  assert.notEqual(k1, k2);
  assert.equal(isPartitionOwnedByUser(k1, 10), true);
  assert.equal(isPartitionOwnedByUser(k1, 11), false);
});

test("Blueprint 15: topological sort orders dependencies and rejects cycles", () => {
  const parent = makeCmd({ client_command_id: "parent", dependencies: [] });
  const child = makeCmd({ client_command_id: "child", dependencies: ["parent"] });

  const sorted = sortCommandsTopologically([child, parent]);
  assert.deepEqual(
    sorted.map((c) => c.client_command_id),
    ["parent", "child"],
  );

  const cycleA = makeCmd({ client_command_id: "a", dependencies: ["b"] });
  const cycleB = makeCmd({ client_command_id: "b", dependencies: ["a"] });
  assert.throws(() => sortCommandsTopologically([cycleA, cycleB]), /DEPENDENCY_CYCLE/);
});

test("Blueprint 15: queue capacity blocks new confirmations without evicting", () => {
  const existing = [makeCmd({ client_command_id: "c1", payload_bytes: 500 })];
  const overItems = checkQueueCapacity(existing, 100, {
    max_active_queue_items: 1,
    max_aggregate_payload_bytes: 10_000,
  });
  assert.equal(overItems.allowed, false);
  if (!overItems.allowed) {
    assert.equal(overItems.code, "OFFLINE_QUEUE_LIMIT_REACHED");
  }

  const overBytes = checkQueueCapacity(existing, 600, {
    max_active_queue_items: 10,
    max_aggregate_payload_bytes: 1000,
  });
  assert.equal(overBytes.allowed, false);
});

test("Blueprint 15: unposted intent export & redacted diagnostics exclude secrets", () => {
  const cmd = makeCmd({
    payload: { amount: "5000.00", token: "secret-tok", otp: "123456", description: "Fuel" },
    conflict_code: "PERIOD_LOCKED",
  });
  const exported = buildUnpostedIntentExport(cmd);
  assert.match(exported, /Unposted local intent — not yet confirmed by Rekordly\./);
  assert.equal(exported.includes("secret-tok"), false);
  assert.equal(exported.includes("123456"), false);

  const diag = buildRedactedSyncDiagnostic({
    userId: 10,
    workspaceId: 20,
    installationId: "inst_1",
    commands: [cmd],
    lastSuccessfulSyncAt: null,
    connectivityState: "offline_confirmed",
  });
  assert.equal(diag.includes("5000.00"), false);
  assert.equal(diag.includes("Fuel"), false);
  assert.match(diag, /PERIOD_LOCKED/);
});

test("Blueprint 15: exponential backoff respects Retry-After and cap", () => {
  assert.equal(computeBackoffMs(0), 5_000);
  assert.equal(computeBackoffMs(1), 15_000);
  assert.equal(computeBackoffMs(10), 900_000);
  assert.equal(computeBackoffMs(0, 42), 42_000);
});

test("workspace deltas refresh only the affected query families", () => {
  const matches = (entity: string, key: unknown[]) => workspaceChangeMatchesQuery(20, new Set([entity]), key);
  assert.equal(matches("stock", ["money", 20, "pos", "catalogue"]), true);
  assert.equal(matches("product", ["money", 20, "products", "detail", 5]), true);
  assert.equal(matches("sale", ["money", 20, "summary"]), true);
  assert.equal(matches("payment", ["ledger", 20, "report", "profit-and-loss"]), true);
  assert.equal(matches("transaction", ["personal", 20, "activity"]), true);
  assert.equal(matches("invoice", ["money", 21, "invoices"]), false);
  assert.equal(matches("counterparty", ["money", 20, "supplier-detail"]), true);
  assert.equal(matches("storefront_order", ["money", 20, "storefront-orders"]), true);
  assert.equal(matches("storefront_order", ["money", 20, "storefront-settings"]), false);
  assert.equal(matches("notification", ["bp14", "notifications", ""]), true);
  assert.equal(matches("notification", ["bp14", "notifications-unread"]), true);
  assert.equal(matches("notification", ["bp14", "notification-prefs"]), false);
  assert.equal(parseWorkspaceChange({ seq: 7, workspace_id: 21, entity_type: "stock" }, 20), undefined);
  assert.equal(parseWorkspaceChange({ seq: Number.MAX_SAFE_INTEGER + 5, workspace_id: 20, entity_type: "stock" }, 20), undefined);
});

test("offline dependencies wait for mappings and keep server IDs scoped to their partition", () => {
  const product = makeCmd({ client_command_id: "product", command_type: "catalogue.product.create" });
  const customer = makeCmd({ client_command_id: "customer", command_type: "counterparty.create", state: "confirmed" });
  const sale = makeCmd({
    client_command_id: "sale", command_type: "sale.create", dependencies: ["product", "customer"],
    payload: { items: [{ quantity: "1" }] },
    references: [
      { path: ["customer_id"], depends_on_client_command_id: "customer" },
      { path: ["items", 0, "product_id"], depends_on_client_command_id: "product" },
      { path: ["items", 0, "variant_id"], depends_on_client_command_id: "product", resource: "default_variant" },
    ],
  });
  assert.deepEqual(selectReadyOfflineCommands([sale, product, customer]), [product]);
  assert.deepEqual(selectReadyOfflineCommands([sale, { ...product, state: "needs_review" }, customer]), []);
  assert.deepEqual(selectReadyOfflineCommands([sale, { ...product, state: "confirmed" }, customer]), [sale]);
  const common = { status: "confirmed" as const, replayed: false, idempotency_key: "key", server_time: "now" };
  const entries = [
    ...idMappingsFromSyncResult(product, {
      ...common, client_command_id: "product", command_type: product.command_type, server_resource_type: "product",
      local_id_mappings: { product: "42" }, result: { default_variant_id: 51 },
    }),
    ...idMappingsFromSyncResult(customer, {
      ...common, client_command_id: "customer", command_type: customer.command_type, server_resource_id: "82",
    }),
  ];
  const mappings = new Map(entries.map((entry) => [entry.local_id, entry]));
  assert.deepEqual(resolveOfflineReferences(sale, mappings), {
    customer_id: 82, items: [{ quantity: "1", product_id: 42, variant_id: 51 }],
  });
  assert.deepEqual(sale.payload, { items: [{ quantity: "1" }] });
  assert.throws(() => resolveOfflineReferences({ ...sale, partition_key: buildPartitionKey(11, 20) }, mappings), /prerequisite/);
});

test("offline writes follow the server's plan, launch gate, role, expiry, and schema versions", () => {
  const workspace = {
    id: 20, kind: "business", name: "Shop", slug: "shop", base_currency: "NGN", timezone: "Africa/Lagos",
    is_owner: false, role_code: "staff", role_name: "Staff", outlet_scope: {}, permissions: ["sales.create"],
  };
  const manifest: OfflineCapabilityManifest = {
    manifest_version: "1", offline_mode: "queued_commands", plan_offline_mode: "queued_commands", launch_gate_capped: false,
    entitlement_revision: "1", permission_revision: "1", expires_at: "2026-12-01T00:00:00Z", server_time: "2026-11-30T00:00:00Z",
    limits: {
      max_active_queue_items: 10, max_aggregate_payload_bytes: 10_000, max_attachment_staging_bytes: 0,
      max_item_age_hours: 24, max_dependency_depth: 3, max_attempts: 3, max_offline_duration_hours: 24,
    },
    commands: {
      "sale.create": { mode: "queue", schema_versions: [1], max_age_hours: 24, required_permission: "sales.create" },
      "invoice.create": { mode: "queue", schema_versions: [2], max_age_hours: 24, required_permission: "sales.create" },
      "pos.sale.create": { mode: "queue", schema_versions: [1], max_age_hours: 72, required_permission: "sales.create" },
    },
  };
  const now = Date.parse(manifest.server_time);
  assert.equal(canQueueOfflineCommand(manifest, "sale.create", workspace, now), true);
  assert.equal(canQueueOfflineCommand(manifest, "sale.create", { ...workspace, permissions: [] }, now), false);
  assert.equal(canQueueOfflineCommand({ ...manifest, offline_mode: "draft_only" }, "sale.create", workspace, now), false);
  assert.equal(canQueueOfflineCommand(manifest, "sale.create", workspace, Date.parse(manifest.expires_at)), false);
  assert.equal(canQueueOfflineCommand(manifest, "invoice.create", workspace, now), false);
  assert.equal(canQueueOfflineCommand(manifest, "transaction.create", workspace, now), false);
  assert.equal(canQueueOfflineCommand(manifest, "pos.sale.create", workspace, now), true);
  assert.equal(canQueueOfflineCommand(manifest, "pos.sale.create", { ...workspace, permissions: [] }, now), false);
});

test("only cash POS sales can wait offline", () => {
  assert.equal(isCashOnlyPosPayload({ payments: [{ method: "cash", money_account_id: 1, amount: "500" }] }), true);
  assert.equal(isCashOnlyPosPayload({ payments: [{ method: "cash", amount: "300" }, { method: "transfer", amount: "200" }] }), false);
  assert.equal(isCashOnlyPosPayload({ payments: [{ method: "card", amount: "500" }] }), false);
  assert.equal(isCashOnlyPosPayload({ payments: [] }), false);
  assert.equal(isCashOnlyPosPayload({}), false);
});

test("offline fallback triggers on unreachable server, not on server refusals", () => {
  assert.equal(isConnectivityError(new ApiClientError({ code: "NETWORK_ERROR", message: "offline" })), true);
  assert.equal(isConnectivityError(new ApiClientError({ code: "TIMEOUT_ERROR", message: "slow" })), true);
  assert.equal(isConnectivityError(new ApiClientError({ code: "VALIDATION_ERROR", message: "bad", status: 422 })), false);
  assert.equal(isConnectivityError(new TypeError("Failed to fetch")), true);
  assert.equal(isConnectivityError(new Error("Something else")), false);
});

test("workspace stream catches up across pages, resumes from the cursor and closes when hidden", async (t) => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = Object.assign(new EventTarget(), { location: { origin: "http://localhost" } });
  class Source extends EventTarget {
    static opened: Source[] = [];
    closed = false;
    url: URL;
    options: EventSourceInit;
    constructor(url: URL, options: EventSourceInit) {
      super();
      this.url = url;
      this.options = options;
      Source.opened.push(this);
    }
    close() { this.closed = true; }
    change(seq: number, entity_type: string, workspace_id = 20) {
      this.dispatchEvent(new MessageEvent("change", { data: JSON.stringify({ seq, entity_type, workspace_id }) }));
    }
  }
  const restoreGlobals: Array<() => void> = [];
  for (const [key, value] of Object.entries({ document: doc, navigator: { onLine: true }, window: win, EventSource: Source })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restoreGlobals.push(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  const requests: string[] = [];
  const event = (seq: number, entity_type: string) => ({ seq, workspace_id: 20, entity_type });
  t.mock.method(apiClient, "get", async (path: string) => {
    requests.push(path);
    if (path.includes("since_seq=0")) return { latest_seq: 12, has_more: true, events: [event(12, "product")] };
    if (path.includes("since_seq=12")) return { latest_seq: 14, has_more: false, events: [event(14, "stock")] };
    return { latest_seq: 20, has_more: false, events: [event(20, "storefront_order")] };
  });
  const invalidated: string[] = [];
  const stop = watchWorkspaceChanges(10, 20, (types) => invalidated.push(...types));
  t.after(() => { stop(); restoreGlobals.forEach((restore) => restore()); });
  const settle = async () => { await new Promise<void>((resolve) => setImmediate(resolve)); };
  await settle();
  assert.equal(Source.opened.length, 1);
  assert.equal(Source.opened[0].options.withCredentials, true);
  assert.equal(Source.opened[0].url.searchParams.get("workspace_id"), "20");
  assert.equal(Source.opened[0].url.searchParams.get("since_seq"), "14");
  Source.opened[0].change(14, "stock");
  Source.opened[0].change(15, "invoice", 21);
  Source.opened[0].change(17, "payment");
  await settle();
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(Source.opened[0].closed, true);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(Source.opened.length, 2);
  assert.match(requests[2], /since_seq=17/);
  assert.equal(Source.opened[1].url.searchParams.get("since_seq"), "20");
  assert.deepEqual(invalidated, ["product", "stock", "payment", "storefront_order"]);
  stop();
  assert.equal(Source.opened[1].closed, true);
});
