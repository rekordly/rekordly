"use client";

import { Plus, Target } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatTargetValue, targetKeys, targetMetrics, targetsApi, type BusinessTarget } from "@/lib/targets";
import { useFinanceAction } from "../finance/shared";
import { BudgetProgressBar } from "./budget-progress-bar";
import { TargetForm } from "./target-form";

export function TargetsPanel({ workspaceId, currency, canWrite }: {
  workspaceId: number;
  currency: string;
  canWrite: boolean;
}) {
  const [form, setForm] = useState<BusinessTarget | "add" | null>(null);
  const [archive, setArchive] = useState<BusinessTarget | null>(null);
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const targets = useQuery({
    queryKey: targetKeys.list(workspaceId, before),
    queryFn: () => targetsApi.list(workspaceId, before),
    placeholderData: keepPreviousData,
  });
  const action = useFinanceAction(workspaceId, (target: BusinessTarget, key) =>
    targetsApi.archive(workspaceId, target.id, target.version, key), {
    success: "Target archived", keepKeyOnError: true, onDone: () => setArchive(null),
  });
  const next = targets.data?.next_before_id;

  return (
    <section className="grid gap-4">
      {canWrite && <div className="flex justify-end"><AppButton label="Add target" startContent={<Plus />} onPress={() => setForm("add")} /></div>}
      {targets.isPending && <div className="h-40 animate-pulse rounded-2xl bg-surface" aria-label="Loading targets" />}
      {targets.isError && <Alert status="error" description={targets.error.message} />}
      {targets.data?.targets.length === 0 && (
        <EmptyState icon={Target} title="No targets yet" description="Set a goal for sales, profit, customers, or collections." />
      )}
      <div className={`grid gap-4 lg:grid-cols-2 ${targets.isPlaceholderData ? "opacity-60" : ""}`}>
        {targets.data?.targets.map((target) => (
          <article key={target.id} className="min-w-0 space-y-3 rounded-2xl border border-border bg-surface p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words font-semibold">{target.name}</h2>
                <p className="text-sm text-muted">{targetMetrics.find((metric) => metric.key === target.metric)?.label}</p>
              </div>
              {!target.days_left && <StatusPill>Period ended</StatusPill>}
            </div>
            <p className="text-sm text-muted">{formatDate(target.start_date)} – {formatDate(target.end_date)}</p>
            <BudgetProgressBar label={target.name} percent={target.percent} />
            <p className="text-sm font-semibold [overflow-wrap:anywhere]">
              {formatTargetValue(target, target.achieved)} of {formatTargetValue(target, target.amount_minor)}
            </p>
            {target.days_left > 0 && (
              <p className="text-sm text-muted">
                {target.days_left} {target.days_left === 1 ? "day" : "days"} left
                {BigInt(target.needed_per_day) > BigInt(0)
                  ? `, ${formatTargetValue(target, target.needed_per_day)} a day needed`
                  : " · Target reached"}
              </p>
            )}
            {canWrite && <div className="flex flex-wrap justify-end gap-2 border-t border-separator pt-2">
              {target.status === "active" && <AppButton size="sm" variant="ghost" label="Edit target" onPress={() => setForm(target)} />}
              <AppButton size="sm" variant="ghost" label="Archive" onPress={() => setArchive(target)} />
            </div>}
          </article>
        ))}
      </div>
      {(next || cursors.length > 1) && <div className="flex justify-end gap-2">
        <AppButton label="Previous" variant="ghost" isDisabled={cursors.length === 1 || targets.isPlaceholderData} onPress={() => setCursors(cursors.slice(0, -1))} />
        <AppButton label="Next" variant="secondary" isDisabled={!next || targets.isPlaceholderData} onPress={() => { if (next) setCursors([...cursors, next]); }} />
      </div>}
      {form && <TargetForm key={form === "add" ? "add" : form.id} workspaceId={workspaceId} currency={currency}
        staff={targets.data?.staff ?? []} target={form === "add" ? undefined : form} onClose={() => setForm(null)} />}
      {archive && <ConfirmDialog isOpen title="Archive target?" description={archive.name}
        confirmLabel="Archive" isLoading={action.isPending} onConfirm={() => action.mutate(archive)}
        onOpenChange={(open) => { if (!open && !action.isPending) setArchive(null); }} />}
    </section>
  );
}
