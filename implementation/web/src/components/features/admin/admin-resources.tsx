"use client";

// Admin → AI & Resources: 30-day AI usage and cost by provider, the busiest
// workspaces, and which system providers (AI, email, storage…) are set up.

import { Cpu, Database, Lightning, Stack } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";

import { KpiCard } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { adminApi, adminKeys, formatBytes, formatMicroUsd, type AdminResources } from "@/lib/admin-ops";

import { LoadError } from "./admin-ui";

type Provider = AdminResources["ai_30d"]["by_provider"][number];
type TopWorkspace = AdminResources["top_workspaces"][number];

/** Flattens GET /system/providers into rows, whatever its exact nesting. */
function providerRows(value: unknown): { group: string; name: string; enabled: boolean | null; detail: string }[] {
  const rows: { group: string; name: string; enabled: boolean | null; detail: string }[] = [];
  const visit = (node: unknown, group: string) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, group);
      return;
    }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const name = record.name ?? record.provider ?? record.key ?? record.channel;
    if (typeof name === "string") {
      const enabled = typeof record.enabled === "boolean" ? record.enabled : typeof record.configured === "boolean" ? record.configured : null;
      const detail = [record.kind, record.model, record.status].filter((part) => typeof part === "string").join(" · ");
      rows.push({ group, name, enabled, detail });
      return;
    }
    for (const [key, child] of Object.entries(record)) visit(child, group ? `${group} / ${key}` : key);
  };
  visit(value, "");
  return rows;
}

export function AdminResourcesPage() {
  const q = useQuery({ queryKey: adminKeys.resources(), queryFn: () => adminApi.resources() });
  const ai = q.data?.ai_30d;
  const cacheRate = ai && ai.total_tokens > 0 ? Math.round((ai.cache_hit_tokens / ai.total_tokens) * 100) : 0;
  const providers = providerRows(q.data?.providers);

  return (
    <Page>
      <PageHeader title="AI & Resources" description="Last 30 days." />
      {q.isError ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard icon={Lightning} label="AI requests" loading={q.isPending} value={(ai?.total_requests ?? 0).toLocaleString()} />
        <KpiCard icon={Stack} label="Tokens" loading={q.isPending} value={(ai?.total_tokens ?? 0).toLocaleString()} hint={`${cacheRate}% served from cache`} />
        <KpiCard icon={Cpu} label="Estimated cost" loading={q.isPending} value={formatMicroUsd(ai?.estimated_cost_micro_usd ?? 0)} tone="brand" />
        <KpiCard icon={Database} label="Providers" loading={q.isPending} value={(ai?.by_provider.length ?? 0).toLocaleString()} hint="Used for AI in 30 days" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <DataView<Provider>
          title="AI by provider"
          selectable={false}
          rows={ai?.by_provider ?? []}
          rowKey={(row) => row.provider}
          isLoading={q.isPending}
          empty={<EmptyState icon={Cpu} title="No AI usage yet" />}
          columns={[
            { key: "provider", label: "Provider", render: (row) => <span className="font-medium capitalize">{row.provider}</span> },
            { key: "requests", label: "Requests", align: "right", render: (row) => row.requests.toLocaleString(), sortValue: (row) => row.requests },
            { key: "tokens", label: "Tokens", align: "right", render: (row) => row.tokens.toLocaleString(), sortValue: (row) => row.tokens },
            { key: "cost", label: "Cost", align: "right", render: (row) => formatMicroUsd(row.cost_micro_usd), sortValue: (row) => row.cost_micro_usd },
          ]}
        />
        <DataView<TopWorkspace>
          title="Busiest workspaces"
          selectable={false}
          rows={q.data?.top_workspaces ?? []}
          rowKey={(row) => row.workspace_id}
          isLoading={q.isPending}
          empty={<EmptyState icon={Database} title="No workspace activity" />}
          columns={[
            { key: "name", label: "Workspace", render: (row) => <span className="truncate font-medium">{row.name} <span className="font-normal text-muted">#{row.workspace_id}</span></span> },
            { key: "kind", label: "Kind", render: (row) => <span className="capitalize">{row.kind}</span> },
            { key: "records", label: "Records", align: "right", render: (row) => row.records_count.toLocaleString(), sortValue: (row) => row.records_count },
            { key: "ai", label: "AI (30d)", align: "right", render: (row) => row.ai_requests_30d.toLocaleString(), sortValue: (row) => row.ai_requests_30d },
            { key: "storage", label: "Storage", align: "right", render: (row) => formatBytes(row.storage_bytes), sortValue: (row) => row.storage_bytes },
          ]}
        />
      </div>

      <section className="mt-6 rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-[15px] font-semibold">System providers</h2>
        {q.isPending ? <p className="mt-3 text-[13.5px] text-muted">Loading…</p> : providers.length === 0 ? (
          <p className="mt-3 text-[13.5px] text-muted">No provider details returned.</p>
        ) : (
          <ul className="mt-3 divide-y divide-separator">
            {providers.map((row, index) => (
              <li key={`${row.group}-${row.name}-${index}`} className="flex flex-wrap items-center gap-3 py-2.5 text-[13.5px]">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{row.name}</span>
                  {row.group ? <span className="ml-2 text-[12px] text-muted capitalize">{row.group.replaceAll("_", " ")}</span> : null}
                  {row.detail ? <span className="block text-[12px] text-muted">{row.detail}</span> : null}
                </span>
                {row.enabled === null ? null : row.enabled ? <StatusPill tone="success" dot>Set up</StatusPill> : <StatusPill>Not set up</StatusPill>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
