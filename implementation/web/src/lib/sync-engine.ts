import { API_BASE_URL, apiClient, workspaceHeaders } from "./api.ts";
import { ApiClientError, isRecord } from "./errors.ts";
import type { AuthorizedWorkspace } from "../types/auth.ts";
import type { MoneyAccount } from "../types/finance.ts";
import {
  advanceChangeCursor,
  buildPartitionKey,
  getCachedManifest,
  getChangeCursor,
  getOfflineDB,
  getPartitionMappings,
  insertQueuedCommand,
  listPartitionCommands,
  putCachedManifest,
  putSyncResult,
  removeCachedManifest,
  type IdMappingRecord,
  type OfflineCapabilityManifest,
  type OfflineCommandReference,
  type OfflineQueueLimits,
  type QueuedCommandRecord,
} from "./offline-db.ts";

export interface WorkspaceChange {
  seq: number;
  workspace_id: number;
  entity_type: string;
}

interface WorkspaceChangePage {
  events: unknown[];
  latest_seq: number;
  has_more: boolean;
}

const financialEntities = ["sale", "invoice", "transaction", "payment"];
const financialQueries = /^(sales?|invoices?|transactions?|payments?|money-(activity|records?)|dashboard|summary|recent|accounts|reports?|tax-report|pos-receipt|returnable|wallet|adjustment|finance-stats)(-|$)/;
const inventoryQueries = /^(catalogue|products|pos|inventory|collections|storefront-products)(-|$)/;
const contactQueries = /^(counterparties|contacts|customers?|suppliers?)(-|$)/;

export function workspaceChangeMatchesQuery(
  workspaceId: number, entities: ReadonlySet<string>, key: readonly unknown[],
): boolean {
  const [root, scope, resource] = key;
  if (entities.has("notification") && root === "bp14" && (scope === "notifications" || scope === "notifications-unread")) return true;
  if (scope !== workspaceId || typeof resource !== "string") return false;
  if (root === "money") {
    return ((entities.has("stock") || entities.has("product")) && inventoryQueries.test(resource))
      || (financialEntities.some((entity) => entities.has(entity)) && financialQueries.test(resource))
      || (entities.has("counterparty") && contactQueries.test(resource))
      || (entities.has("storefront_order") && /^storefront-order(s|-|$)/.test(resource))
      || (entities.has("money_draft") && resource === "drafts");
  }
  if (!financialEntities.some((entity) => entities.has(entity))) return false;
  return (root === "ledger" && resource === "report")
    || (root === "personal" && (resource === "dashboard" || resource === "activity"));
}

export function parseWorkspaceChange(value: unknown, workspaceId: number): WorkspaceChange | undefined {
  if (!isRecord(value) || value.workspace_id !== workspaceId || typeof value.entity_type !== "string"
    || typeof value.seq !== "number" || !Number.isSafeInteger(value.seq) || value.seq <= 0) return;
  return { seq: value.seq, workspace_id: workspaceId, entity_type: value.entity_type };
}

/** One credentialed stream for a visible tab. Reconnects always replay the delta first. */
export function watchWorkspaceChanges(
  userId: number,
  workspaceId: number,
  invalidate: (entityTypes: ReadonlySet<string>) => void,
): () => void {
  const partitionKey = buildPartitionKey(userId, workspaceId);
  let cursor: number | undefined;
  let stream: EventSource | undefined;
  let connection: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;

  function disconnect() {
    connection?.abort();
    connection = undefined;
    stream?.close();
    stream = undefined;
    clearTimeout(retry);
    clearTimeout(heartbeat);
    retry = undefined;
  }

  function canConnect() {
    return navigator.onLine && document.visibilityState === "visible";
  }

  function reconnect(error?: unknown) {
    disconnect();
    if (canConnect() && !(error instanceof ApiClientError && [401, 403, 404].includes(error.status ?? 0))) {
      retry = setTimeout(() => { retry = undefined; connect(); }, computeBackoffMs(attempts++));
    }
  }

  function connect() {
    if (!canConnect() || connection || retry) return;
    const controller = new AbortController();
    connection = controller;
    const { signal } = controller;
    const touch = () => {
      if (signal.aborted) return;
      clearTimeout(heartbeat);
      heartbeat = setTimeout(reconnect, 65_000);
    };

    async function apply(values: unknown[]) {
      if (signal.aborted) return;
      const types = new Set<string>();
      let next = cursor ?? 0;
      for (const value of values) {
        const event = parseWorkspaceChange(value, workspaceId);
        if (!event || event.seq <= (cursor ?? 0)) continue;
        types.add(event.entity_type);
        next = Math.max(next, event.seq);
      }
      if (types.size === 0) return;
      invalidate(types);
      cursor = next;
      // Live refresh remains available when the browser denies local storage.
      await advanceChangeCursor(partitionKey, next).catch(() => undefined);
    }

    async function open() {
      const initial = cursor ?? await getChangeCursor(partitionKey).catch(() => 0);
      if (signal.aborted) return;
      cursor = initial;
      while (!signal.aborted) {
        const before: number = cursor ?? 0;
        const page = await apiClient.get<WorkspaceChangePage>(`/api/v1/sync/changes?since_seq=${before}&limit=200`, {
          headers: workspaceHeaders(workspaceId), signal,
        });
        await apply(page.events);
        if (!page.has_more) break;
        if (cursor === before) throw new Error("Sync delta did not advance");
      }
      if (signal.aborted || typeof EventSource === "undefined") return;
      const url = new URL(`${API_BASE_URL}/api/v1/sync/stream`, window.location.origin);
      url.searchParams.set("workspace_id", String(workspaceId));
      url.searchParams.set("since_seq", String(cursor));
      const source = new EventSource(url, { withCredentials: true });
      stream = source;
      let updates = Promise.resolve();
      source.addEventListener("open", touch);
      source.addEventListener("ready", () => { attempts = 0; touch(); });
      source.addEventListener("ping", () => { attempts = 0; touch(); });
      source.addEventListener("change", (message: MessageEvent<string>) => {
        if (signal.aborted) return;
        attempts = 0;
        touch();
        updates = updates.then(() => apply([JSON.parse(message.data)])).catch(() => {
          if (!signal.aborted) reconnect();
        });
      });
      source.addEventListener("error", () => { if (!signal.aborted) reconnect(); });
      touch();
    }

    void open().catch((error: unknown) => { if (!signal.aborted) reconnect(error); });
  }

  const onVisibility = () => { if (canConnect()) connect(); else disconnect(); };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", connect);
  window.addEventListener("offline", disconnect);
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("pageshow", onVisibility);
  connect();
  return () => {
    disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", connect);
    window.removeEventListener("offline", disconnect);
    window.removeEventListener("pagehide", disconnect);
    window.removeEventListener("pageshow", onVisibility);
  };
}

export interface SyncCommandResult {
  client_command_id: string;
  idempotency_key: string;
  command_type: string;
  status:
    | "confirmed"
    | "processing"
    | "needs_review"
    | "failed_permanent"
    | "retry_later"
    | "dependency_blocked"
    | "unsupported_version";
  replayed: boolean;
  conflict_code?: string;
  safe_message?: string;
  conflict_fields?: string[];
  allowed_resolutions?: string[];
  current_snapshot?: unknown;
  server_resource_type?: string;
  server_resource_id?: string;
  server_resource_version?: string;
  local_id_mappings?: Record<string, string>;
  result?: unknown;
  server_time: string;
}

export interface SyncBatchResponse {
  sync_session_id?: string;
  server_time: string;
  results: SyncCommandResult[];
}

export interface SyncSessionResponse {
  sync_session_id: string;
  status: string;
  expires_at: string;
  server_time: string;
  entitlement_revision: string;
  permission_revision: string;
  manifest: OfflineCapabilityManifest;
}

const BACKOFF_SCHEDULE_MS = [5_000, 15_000, 60_000, 300_000, 900_000] as const;

export function computeBackoffMs(attemptCount: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    return Math.min(retryAfterSeconds * 1000, 900_000);
  }
  const idx = Math.min(Math.max(attemptCount, 0), BACKOFF_SCHEDULE_MS.length - 1);
  return BACKOFF_SCHEDULE_MS[idx];
}

export function sortCommandsTopologically(commands: readonly QueuedCommandRecord[]): QueuedCommandRecord[] {
  const byId = new Map<string, QueuedCommandRecord>();
  for (const cmd of commands) {
    byId.set(cmd.client_command_id, cmd);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const ordered: QueuedCommandRecord[] = [];

  function visit(id: string) {
    const s = state.get(id) ?? 0;
    if (s === 2) return;
    if (s === 1) {
      throw new Error("DEPENDENCY_CYCLE");
    }
    const item = byId.get(id);
    if (!item) return;
    state.set(id, 1);
    for (const dep of item.dependencies) {
      if (byId.has(dep)) {
        visit(dep);
      }
    }
    state.set(id, 2);
    ordered.push(item);
  }

  for (const cmd of commands) {
    visit(cmd.client_command_id);
  }
  return ordered;
}

export function checkQueueCapacity(
  existing: readonly QueuedCommandRecord[],
  newPayloadBytes: number,
  limits: Pick<OfflineQueueLimits, "max_active_queue_items" | "max_aggregate_payload_bytes">,
): { allowed: true } | { allowed: false; code: "OFFLINE_QUEUE_LIMIT_REACHED"; reason: string } {
  const active = existing.filter((c) => c.state !== "confirmed" && c.state !== "cancelled");
  if (active.length >= limits.max_active_queue_items) {
    return {
      allowed: false,
      code: "OFFLINE_QUEUE_LIMIT_REACHED",
      reason: `Queue limit reached (${limits.max_active_queue_items} active items). Save as a local draft or sync online first.`,
    };
  }
  const totalBytes = active.reduce((sum, c) => sum + c.payload_bytes, 0) + newPayloadBytes;
  if (totalBytes > limits.max_aggregate_payload_bytes) {
    return {
      allowed: false,
      code: "OFFLINE_QUEUE_LIMIT_REACHED",
      reason: "Offline queue byte capacity reached. Save as a local draft or sync existing items online.",
    };
  }
  return { allowed: true };
}

const offlineCommands = [
  "money_draft.create", "money_entry.confirm", "notification.mark_read", "transaction.create",
  "catalogue.product.create", "counterparty.create", "sale.create", "pos.sale.create", "invoice.create",
] as const;
export type OfflineCommandType = (typeof offlineCommands)[number];
const schemaVersion = 1;

export function canQueueOfflineCommand(
  manifest: OfflineCapabilityManifest, command: OfflineCommandType, workspace: AuthorizedWorkspace, now = Date.now(),
): boolean {
  const expiresAt = Date.parse(manifest.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now || manifest.offline_mode === "none" || manifest.offline_mode === "read_only") return false;
  const policy = manifest.commands[command];
  if (!policy?.schema_versions.includes(schemaVersion)) return false;
  if (!policy.required_permission || workspace.is_owner || workspace.permissions?.includes("*")
    || workspace.permissions?.includes(policy.required_permission)) {
    return command === "money_draft.create"
      ? policy.mode === "draft_only" || policy.mode === "queue"
      : policy.mode === "queue" && (command === "notification.mark_read" || manifest.offline_mode === "queued_commands");
  }
  return false;
}

function referenceSlot(payload: Record<string, unknown>, path: OfflineCommandReference["path"]) {
  let target: unknown = payload;
  for (const segment of path.slice(0, -1)) {
    target = Array.isArray(target) && typeof segment === "number" ? target[segment]
      : isRecord(target) && typeof segment === "string" && Object.hasOwn(target, segment) ? target[segment]
        : undefined;
  }
  const field = path.at(-1);
  if (Array.isArray(target) || !isRecord(target) || typeof field !== "string" || !/^[a-z][a-z0-9_]*_id$/.test(field)) {
    throw new Error("Invalid offline reference path.");
  }
  return { target, field };
}

export function resolveOfflineReferences(
  command: QueuedCommandRecord, mappings: ReadonlyMap<string, IdMappingRecord>,
): Record<string, unknown> {
  const payload = structuredClone(command.payload);
  for (const reference of command.references ?? []) {
    const key = reference.resource === "default_variant" ? `${reference.depends_on_client_command_id}:default_variant` : reference.depends_on_client_command_id;
    const mapping = mappings.get(key);
    const id = Number(mapping?.server_resource_id);
    if (!mapping || mapping.partition_key !== command.partition_key || !Number.isSafeInteger(id) || id < 1) {
      throw new Error("The prerequisite server record is unavailable.");
    }
    const { target, field } = referenceSlot(payload, reference.path);
    target[field] = id;
  }
  return payload;
}

async function hashPayload(payload: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return `sha256:${Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function enqueueOfflineCommand({
  userId, workspace, command, payload, dependencies = [], references = [], baseVersions = {},
  cashAccount, supersedes,
}: {
  userId: number;
  workspace: AuthorizedWorkspace;
  command: OfflineCommandType;
  payload: Record<string, unknown>;
  dependencies?: string[];
  references?: OfflineCommandReference[];
  baseVersions?: Record<string, string>;
  cashAccount?: Pick<MoneyAccount, "id" | "account_type" | "is_active">;
  supersedes?: string;
}): Promise<QueuedCommandRecord> {
  const workspaceId = workspace.id;
  workspaceHeaders(workspaceId);
  if (!Number.isSafeInteger(userId) || userId <= 0 || !offlineCommands.includes(command)) throw new Error("Offline action unavailable.");
  const partitionKey = buildPartitionKey(userId, workspaceId);
  const cached = await getCachedManifest(partitionKey);
  const manifest = cached?.manifest;
  if (!manifest || !canQueueOfflineCommand(manifest, command, workspace)
    || Date.now() - Date.parse(cached.cached_at) >= manifest.limits.max_offline_duration_hours * 3_600_000) {
    throw new Error("This action requires an internet connection with your current workspace access.");
  }
  if (command === "sale.create") {
    const legs = payload.payment_legs;
    if (cashAccount?.account_type !== "cash" || !cashAccount.is_active || !Array.isArray(legs) || !legs.length
      || legs.some((leg) => !isRecord(leg) || leg.money_account_id !== cashAccount.id)) {
      throw new Error("Only cash sales can be saved offline. Connect to verify card or transfer payments.");
    }
  }
  if (command === "pos.sale.create" && !isCashOnlyPosPayload(payload)) {
    throw new Error("Only cash sales can be saved offline. Connect to verify card or transfer payments.");
  }
  for (const reference of references) referenceSlot(payload, reference.path);
  const serialized = JSON.stringify(payload);
  const id = crypto.randomUUID();
  const record: QueuedCommandRecord = {
    partition_key: partitionKey, user_id: userId, workspace_id: workspaceId,
    client_command_id: id, idempotency_key: `off_${id}`, supersedes_client_command_id: supersedes,
    command_type: command, schema_version: schemaVersion, payload: JSON.parse(serialized),
    payload_bytes: new TextEncoder().encode(serialized).byteLength, payload_hash: await hashPayload(serialized),
    dependencies: [...new Set([...dependencies, ...references.map((reference) => reference.depends_on_client_command_id)])],
    references: structuredClone(references), base_versions: { ...baseVersions },
    permission_revision: manifest.permission_revision, entitlement_revision: manifest.entitlement_revision,
    created_at_local: new Date().toISOString(), confirmed_at_local: "",
    state: "queued", attempt_count: 0, next_attempt_at: null, last_safe_error: null,
  };
  await insertQueuedCommand(record, (existing) => {
    const capacity = checkQueueCapacity(existing, record.payload_bytes, manifest.limits);
    if (!capacity.allowed) throw new Error(capacity.reason);
    const byId = new Map(existing.map((item) => [item.client_command_id, item]));
    if (supersedes && byId.get(supersedes)?.state !== "needs_review") throw new Error("This command cannot be resubmitted.");
    function checkDependency(clientId: string, depth: number) {
      const previous = byId.get(clientId);
      if (!previous || previous.state === "cancelled" || depth > manifest!.limits.max_dependency_depth) {
        throw new Error("An offline prerequisite is unavailable or the dependency limit was reached.");
      }
      for (const dependency of previous.dependencies) checkDependency(dependency, depth + 1);
    }
    for (const dependency of record.dependencies) checkDependency(dependency, 1);
  });
  if (typeof window !== "undefined") window.dispatchEvent(new Event("rekordly:offline-queued"));
  return record;
}

/** A POS sale can wait offline only when every payment is cash (card and transfer need verifying online). */
export function isCashOnlyPosPayload(payload: Record<string, unknown>): boolean {
  const payments = payload.payments;
  return Array.isArray(payments) && payments.length > 0
    && payments.every((payment) => isRecord(payment) && payment.method === "cash");
}

/** True when a request failed because the server could not be reached (not because it said no). */
export function isConnectivityError(error: unknown): boolean {
  if (error instanceof ApiClientError) return error.code === "NETWORK_ERROR" || error.code === "TIMEOUT_ERROR";
  return error instanceof TypeError && /fetch|network/i.test(error.message);
}

export function buildUnpostedIntentExport(cmd: QueuedCommandRecord): string {
  const payloadCopy = { ...cmd.payload };
  delete payloadCopy.token;
  delete payloadCopy.session_token;
  delete payloadCopy.otp;

  return JSON.stringify(
    {
      notice: "Unposted local intent — not yet confirmed by Rekordly.",
      client_command_id: cmd.client_command_id,
      command_type: cmd.command_type,
      schema_version: cmd.schema_version,
      state: cmd.state,
      created_at_local: cmd.created_at_local,
      payload: payloadCopy,
    },
    null,
    2,
  );
}

export function buildRedactedSyncDiagnostic(params: {
  userId: number;
  workspaceId: number;
  installationId: string;
  commands: readonly QueuedCommandRecord[];
  lastSuccessfulSyncAt: string | null;
  connectivityState: string;
}): string {
  const counts: Record<string, number> = {};
  for (const c of params.commands) {
    counts[c.state] = (counts[c.state] ?? 0) + 1;
  }
  return JSON.stringify(
    {
      app_schema_version: 1,
      installation_id: params.installationId,
      user_id: params.userId,
      workspace_id: params.workspaceId,
      connectivity_state: params.connectivityState,
      last_successful_sync_at: params.lastSuccessfulSyncAt,
      queue_counts: counts,
      commands: params.commands.map((c) => ({
        client_command_id: c.client_command_id,
        command_type: c.command_type,
        schema_version: c.schema_version,
        state: c.state,
        attempt_count: c.attempt_count,
        conflict_code: c.conflict_code ?? null,
        created_at_local: c.created_at_local,
      })),
    },
    null,
    2,
  );
}

export function getOrCreateInstallationId(): string {
  if (typeof window === "undefined") return "server-render";
  const key = "rekordly.installation_id";
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const created = `inst_${crypto.randomUUID()}`;
  window.localStorage.setItem(key, created);
  return created;
}

async function acquireLeaderLease(installationId: string, tabId: string, ttlMs = 60_000): Promise<boolean> {
  const db = await getOfflineDB();
  const now = Date.now();
  const tx = db.transaction("leader_leases", "readwrite");
  const current = await tx.store.get(installationId);
  if (current && current.tab_id !== tabId && current.expires_at > now) {
    await tx.done;
    return false;
  }
  await tx.store.put({
    installation_id: installationId,
    tab_id: tabId,
    expires_at: now + ttlMs,
    updated_at: now,
  });
  await tx.done;
  return true;
}

async function releaseLeaderLease(key: string, tabId: string) {
  const db = await getOfflineDB();
  const tx = db.transaction("leader_leases", "readwrite");
  if ((await tx.store.get(key))?.tab_id === tabId) await tx.store.delete(key);
  await tx.done;
}

export const offlineCommandsQueryKey = (userId: number, workspaceId: number) =>
  ["offline-sync-commands", userId, workspaceId] as const;

export const syncApi = {
  getCapabilities(workspaceId: number, signal?: AbortSignal) {
    return apiClient.get<OfflineCapabilityManifest>("/api/v1/offline/capabilities", {
      headers: workspaceHeaders(workspaceId),
      signal,
    });
  },
  createSession(workspaceId: number, installationId: string, manifestVersion: string, signal?: AbortSignal) {
    return apiClient.post<
      {
        installation_id: string;
        client_app_version: string;
        client_schema_version: number;
        manifest_version: string;
        client_timezone: string;
      },
      SyncSessionResponse
    >(
      "/api/v1/sync/sessions",
      {
        installation_id: installationId,
        client_app_version: "2.0.0",
        client_schema_version: 1,
        manifest_version: manifestVersion,
        client_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      },
      { headers: workspaceHeaders(workspaceId), signal },
    );
  },
  submitBatch(workspaceId: number, installationId: string, syncSessionId: string, commands: QueuedCommandRecord[], signal?: AbortSignal) {
    return apiClient.post<unknown, SyncBatchResponse>(
      "/api/v1/sync/commands:batch",
      {
        installation_id: installationId,
        sync_session_id: syncSessionId,
        commands: commands.map((c) => ({
          client_command_id: c.client_command_id,
          idempotency_key: c.idempotency_key,
          supersedes_client_command_id: c.supersedes_client_command_id,
          command_type: c.command_type,
          schema_version: c.schema_version,
          payload_hash: c.payload_hash,
          base_versions: c.base_versions,
          dependencies: c.dependencies,
          created_at_local: c.created_at_local,
          payload: c.payload,
        })),
      },
      { headers: workspaceHeaders(workspaceId), signal },
    );
  },
};

export function selectReadyOfflineCommands(commands: QueuedCommandRecord[], now = Date.now()): QueuedCommandRecord[] {
  const confirmed = new Set(commands.filter((command) => command.state === "confirmed").map((command) => command.client_command_id));
  const selected = new Set<string>();
  return sortCommandsTopologically(commands).filter((command) => {
    if (command.state !== "queued" && command.state !== "syncing" && command.state !== "dependency_blocked") return false;
    if (command.next_attempt_at && Date.parse(command.next_attempt_at) > now) return false;
    if (!command.dependencies.every((id) => confirmed.has(id) || selected.has(id))) return false;
    if (command.references?.some((reference) => !confirmed.has(reference.depends_on_client_command_id))) return false;
    selected.add(command.client_command_id);
    return true;
  }).slice(0, 25);
}

export function idMappingsFromSyncResult(cmd: QueuedCommandRecord, result: SyncCommandResult): IdMappingRecord[] {
  if (result.status !== "confirmed") return [];
  const resource = result.server_resource_type ?? cmd.command_type.split(".")[0];
  const values = { ...result.local_id_mappings };
  if (result.server_resource_id) values[cmd.client_command_id] ??= result.server_resource_id;
  if (cmd.command_type === "catalogue.product.create" && isRecord(result.result)
    && typeof result.result.default_variant_id === "number" && Number.isSafeInteger(result.result.default_variant_id)
    && result.result.default_variant_id > 0) {
    values[`${cmd.client_command_id}:default_variant`] = String(result.result.default_variant_id);
  }
  return Object.entries(values).map(([localId, serverId]) => ({
    key: `${cmd.partition_key}:${localId}`,
    partition_key: cmd.partition_key,
    local_id: localId,
    server_resource_type: localId.endsWith(":default_variant") ? "variant" : resource,
    server_resource_id: serverId,
    mapped_at: result.server_time,
  }));
}

export async function runSingleLeaderSync(userId: number, workspaceId: number, signal?: AbortSignal): Promise<QueuedCommandRecord[]> {
  const partitionKey = buildPartitionKey(userId, workspaceId);
  const installationId = getOrCreateInstallationId();
  const leaseKey = `${installationId}:${partitionKey}`;
  const tabId = crypto.randomUUID();
  if (signal?.aborted || !(await acquireLeaderLease(leaseKey, tabId))) return listPartitionCommands(partitionKey);
  try {
    if (signal?.aborted) return listPartitionCommands(partitionKey);
    const manifest = await syncApi.getCapabilities(workspaceId, signal).catch(async (error: unknown) => {
      if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0)) await removeCachedManifest(partitionKey);
      throw error;
    });
    await putCachedManifest(partitionKey, manifest);
    let session: SyncSessionResponse | undefined;
    while (!signal?.aborted) {
      const all = await listPartitionCommands(partitionKey);
      const ready = selectReadyOfflineCommands(all);
      if (ready.length === 0 || signal?.aborted || !(await acquireLeaderLease(leaseKey, tabId))) return all;
      const mappings = new Map((await getPartitionMappings(partitionKey)).map((mapping) => [mapping.local_id, mapping]));
      const transport: QueuedCommandRecord[] = [];
      for (const cmd of ready) {
        if (!cmd.references?.length) {
          transport.push(cmd);
          continue;
        }
        try {
          const payload = resolveOfflineReferences(cmd, mappings);
          transport.push({ ...cmd, payload, payload_hash: await hashPayload(JSON.stringify(payload)) });
        } catch {
          await putSyncResult({ ...cmd, state: "needs_review", last_safe_error: "A prerequisite synced without the required record ID." }, []);
        }
      }
      if (!transport.length) continue;
      if (signal?.aborted) break;
      session ??= await syncApi.createSession(workspaceId, installationId, manifest.manifest_version, signal);
      if (signal?.aborted) break;
      const batch = await syncApi.submitBatch(workspaceId, installationId, session.sync_session_id, transport, signal);
      const results = new Map(batch.results.map((result) => [result.client_command_id, result]));
      for (const cmd of ready) {
        if (!transport.some((item) => item.client_command_id === cmd.client_command_id)) continue;
        const result = results.get(cmd.client_command_id);
        const status = result?.status ?? "retry_later";
        const attempts = cmd.attempt_count + 1;
        const retrying = ["retry_later", "processing", "dependency_blocked"].includes(status);
        const exhausted = retrying && attempts >= manifest.limits.max_attempts;
        const state = exhausted ? "needs_review" : status === "retry_later" ? "queued" : status === "processing" ? "syncing" : status;
        await putSyncResult({
          ...cmd,
          state, attempt_count: attempts,
          next_attempt_at: retrying && !exhausted ? new Date(Date.now() + computeBackoffMs(cmd.attempt_count)).toISOString() : null,
          last_safe_error: result?.safe_message ?? (exhausted ? "Sync could not confirm this record. Review it before resubmitting." : null),
          conflict_code: result?.conflict_code, conflict_fields: result?.conflict_fields,
          allowed_resolutions: result?.allowed_resolutions, current_snapshot: result?.current_snapshot,
          server_resource_type: result?.server_resource_type, server_resource_id: result?.server_resource_id,
          confirmed_at_local: status === "confirmed" ? new Date().toISOString() : cmd.confirmed_at_local,
        }, result ? idMappingsFromSyncResult(cmd, result) : []);
      }
    }
    return listPartitionCommands(partitionKey);
  } finally {
    await releaseLeaderLease(leaseKey, tabId);
  }
}

export async function getManifestOrCached(userId: number, workspaceId: number, signal?: AbortSignal): Promise<OfflineCapabilityManifest | null> {
  const partitionKey = buildPartitionKey(userId, workspaceId);
  try {
    const manifest = await syncApi.getCapabilities(workspaceId, signal);
    await putCachedManifest(partitionKey, manifest);
    return manifest;
  } catch (error) {
    if (signal?.aborted) return null;
    if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0)) {
      await removeCachedManifest(partitionKey);
      return null;
    }
    const cached = await getCachedManifest(partitionKey);
    return cached?.manifest ?? null;
  }
}
