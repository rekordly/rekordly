"use client";

// Admin → Queues & Audit Log: failed background work with one-click retry,
// and the read-only log of every admin action.

import { ArrowClockwise, ClockCounterClockwise, Queue } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, Segmented } from "@/components/ui/page";
import { adminApi, adminKeys, unwrapList, type AdminAuditEntry, type FailedQueueItem, type QueueName } from "@/lib/admin-ops";

import { errorText, formatDateTime, LoadError, StatusBadge } from "./admin-ui";

const QUEUES: { key: QueueName; label: string }[] = [
  { key: "failed_jobs", label: "Failed jobs" },
  { key: "outbox_jobs", label: "Outbox" },
  { key: "notification_deliveries", label: "Notifications" },
];

const itemKind = (item: FailedQueueItem) => String(item.job_type ?? item.kind ?? item.event_type ?? item.channel ?? "—");
const itemError = (item: FailedQueueItem) => String(item.last_error ?? item.error ?? "");

function QueuesSection() {
  const queryClient = useQueryClient();
  const [queue, setQueue] = useState<QueueName>("failed_jobs");
  const q = useQuery({ queryKey: adminKeys.failedQueues(), queryFn: () => adminApi.failedQueues(), refetchInterval: 30_000 });
  const retry = useMutation({
    mutationFn: (item: FailedQueueItem) => adminApi.retry(queue, item.id),
    onSuccess: () => {
      toast.success("Queued for retry");
      void queryClient.invalidateQueries({ queryKey: adminKeys.failedQueues() });
      void queryClient.invalidateQueries({ queryKey: adminKeys.audit() });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't retry that item")),
  });
  const counts = Object.fromEntries(QUEUES.map(({ key }) => [key, q.data?.[key]?.length ?? 0])) as Record<QueueName, number>;

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Queue size={18} className="text-primary" />Failed work</h2>
        <Segmented aria-label="Queue" size="sm" value={queue} onChange={setQueue} options={QUEUES.map((item) => ({ ...item, count: counts[item.key] }))} />
      </div>
      {q.isError ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : null}
      <DataView<FailedQueueItem>
        title="Failed items"
        selectable={false}
        rows={q.data?.[queue] ?? []}
        rowKey={(row) => row.id}
        isLoading={q.isPending}
        getSearchText={(row) => `${itemKind(row)} ${itemError(row)}`}
        empty={<EmptyState icon={Queue} title="Nothing failed" description="All background work in this queue went through." />}
        columns={[
          { key: "id", label: "ID", render: (row) => <span className="font-mono text-[12.5px]">#{row.id}</span> },
          { key: "kind", label: "Type", render: (row) => <span className="font-medium">{itemKind(row)}</span> },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={typeof row.status === "string" ? row.status : "failed"} /> },
          { key: "attempts", label: "Tries", align: "right", render: (row) => (typeof row.attempts === "number" ? row.attempts : "—") },
          { key: "error", label: "Last error", render: (row) => <span className="line-clamp-2 max-w-[360px] text-[12.5px] text-danger" title={itemError(row)}>{itemError(row) || "—"}</span> },
          { key: "when", label: "When", render: (row) => formatDateTime(row.updated_at ?? row.created_at) },
          {
            key: "retry",
            label: "",
            align: "right",
            render: (row) => <AppButton size="sm" variant="secondary" startContent={<ArrowClockwise size={14} />} label="Retry" isLoading={retry.isPending && retry.variables?.id === row.id} onPress={() => retry.mutate(row)} />,
          },
        ]}
      />
    </section>
  );
}

function AuditSection() {
  const q = useQuery({ queryKey: adminKeys.audit(), queryFn: () => adminApi.auditLogs(50) });
  const rows = unwrapList<AdminAuditEntry>(q.data, "entries");
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><ClockCounterClockwise size={18} className="text-primary" />Audit log</h2>
      {q.isError ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : null}
      <DataView<AdminAuditEntry>
        title="Admin actions"
        selectable={false}
        rows={rows}
        rowKey={(row) => row.id}
        isLoading={q.isPending}
        getSearchText={(row) => `${row.action} ${row.target_type} ${row.target_id ?? ""} ${row.reason ?? ""}`}
        empty={<EmptyState icon={ClockCounterClockwise} title="No admin actions yet" />}
        columns={[
          { key: "when", label: "When", render: (row) => formatDateTime(row.created_at), sortValue: (row) => row.created_at },
          { key: "actor", label: "Admin", render: (row) => <span className="font-mono text-[12.5px]">user #{row.actor_user_id}</span> },
          { key: "action", label: "Action", render: (row) => <span className="font-medium">{row.action.replaceAll("_", " ")}</span> },
          { key: "target", label: "Target", render: (row) => <span>{row.target_type}{row.target_id != null ? ` #${row.target_id}` : ""}</span> },
          { key: "reason", label: "Reason", render: (row) => <span className="line-clamp-2 max-w-[320px] text-muted">{row.reason || "—"}</span> },
        ]}
      />
    </section>
  );
}

export function AdminOperationsPage() {
  return (
    <Page>
      <PageHeader title="Queues & Audit Log" description="Retry failed background work and review admin actions." />
      <QueuesSection />
      <AuditSection />
    </Page>
  );
}
