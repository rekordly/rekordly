"use client";

// Targets: goals for sales, profit, customers or collections, on their own page.
// A table on large screens, compact cards on phones.

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { Archive, CalendarDots, ChartLineUp, CheckCircle, PencilSimple, Plus, Target } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { formatTargetValue, targetKeys, targetMetrics, targetsApi, type BusinessTarget } from "@/lib/targets";

import { useFinanceAction, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";
import { BudgetProgressBar } from "./budget-progress-bar";
import { TargetForm } from "./target-form";

const metricLabel = (target: BusinessTarget) => targetMetrics.find((metric) => metric.key === target.metric)?.label ?? "Target";
const reached = (target: BusinessTarget) => target.percent >= 100;

function TimeLeft({ target }: { target: BusinessTarget }) {
  if (reached(target)) return <StatusPill tone="success">Reached</StatusPill>;
  if (!target.days_left) return <StatusPill>Period ended</StatusPill>;
  return <span className="text-muted">{target.days_left} {target.days_left === 1 ? "day" : "days"} left</span>;
}

function TargetsContent({ workspaceId, currency }: WorkspaceInfo) {
  const canWrite = usePermission("money.create");
  const [form, setForm] = useState<BusinessTarget | "add" | null>(null);
  const [archive, setArchive] = useState<BusinessTarget | null>(null);
  const [cursors, setCursors] = useState([0]);
  const before = cursors.at(-1) ?? 0;
  const targets = useQuery({
    queryKey: targetKeys.list(workspaceId, before),
    queryFn: () => targetsApi.list(workspaceId, before),
    placeholderData: keepPreviousInScope(targetKeys.all(workspaceId)),
  });
  const action = useFinanceAction(workspaceId, (target: BusinessTarget, key) => targetsApi.archive(workspaceId, target.id, target.version, key), {
    success: "Target archived", keepKeyOnError: true, onDone: () => setArchive(null),
  });
  const rows = targets.data?.targets ?? [];
  const next = targets.data?.next_before_id;
  const running = rows.filter((target) => target.status === "active" && target.days_left > 0);
  const average = running.length ? Math.round(running.reduce((sum, target) => sum + Math.min(target.percent, 100), 0) / running.length) : 0;

  const rowActions = (target: BusinessTarget) => canWrite ? (
    <AppRowActions items={[
      { key: "edit", icon: <PencilSimple size={16} />, label: "Edit target", onClick: () => setForm(target), disabled: target.status !== "active" },
      { key: "archive", icon: <Archive size={16} />, label: "Archive", onClick: () => setArchive(target), danger: true },
    ]} />
  ) : null;

  const progressLine = (target: BusinessTarget) => (
    <>
      {formatTargetValue(target, target.achieved)} of {formatTargetValue(target, target.amount_minor)}
    </>
  );

  return (
    <Page>
      <PageHeader
        title="Targets"
        description="Goals for sales, profit, new customers or collections."
        actions={canWrite ? <AppButton startContent={<Plus weight="bold" />} label="Add target" onPress={() => setForm("add")} /> : undefined}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={Target} label="Running targets" value={String(running.length)} loading={targets.isPending} />
        <KpiCard icon={ChartLineUp} label="Average progress" value={`${average}%`} loading={targets.isPending} hint="Across running targets" />
        <KpiCard icon={CheckCircle} label="Reached" value={String(rows.filter(reached).length)} loading={targets.isPending} />
        <KpiCard icon={CalendarDots} label="Ending this week" value={String(running.filter((target) => target.days_left <= 7).length)} loading={targets.isPending} />
      </KpiRow>

      <DataView<BusinessTarget>
        selectable={false}
        title="Targets"
        rows={rows}
        rowKey={(target) => target.id}
        isLoading={targets.isPending}
        isError={targets.isError}
        searchPlaceholder="Search targets"
        getSearchText={(target) => `${target.name} ${metricLabel(target)}`}
        columns={[
          { key: "name", label: "Target", render: (target) => <span className="font-medium">{target.name}</span> },
          { key: "metric", label: "Measures", render: (target) => <span className="text-muted">{metricLabel(target)}</span> },
          { key: "period", label: "Period", render: (target) => <span className="text-muted">{formatDate(target.start_date)} – {formatDate(target.end_date)}</span> },
          { key: "progress", label: "Progress", render: (target) => <div className="min-w-32"><BudgetProgressBar label={target.name} percent={target.percent} /></div> },
          { key: "achieved", label: "Achieved", align: "right", render: (target) => <span className="tabular">{progressLine(target)}</span> },
          { key: "left", label: "Time", render: (target) => <TimeLeft target={target} /> },
          { key: "actions", label: "", align: "right", render: rowActions },
        ]}
        renderCard={(target) => (
          <article className="rounded-2xl border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{target.name}</p>
                <p className="mt-0.5 text-[12px] text-muted">{metricLabel(target)} · {formatDate(target.start_date)} – {formatDate(target.end_date)}</p>
              </div>
              {rowActions(target)}
            </div>
            <div className="mt-3"><BudgetProgressBar label={target.name} percent={target.percent} /></div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="tabular font-semibold [overflow-wrap:anywhere]">{progressLine(target)}</span>
              <TimeLeft target={target} />
            </div>
            {target.days_left > 0 && !reached(target) && BigInt(target.needed_per_day) > BigInt(0) ? (
              <p className="mt-1 text-[12px] text-muted">{formatTargetValue(target, target.needed_per_day)} a day needed</p>
            ) : null}
          </article>
        )}
        empty={<EmptyState icon={Target} title="No targets yet" description="Set a goal for sales, profit, customers or collections." />}
      />

      {(next || cursors.length > 1) && (
        <div className="flex justify-end gap-2">
          <AppButton label="Previous" variant="ghost" isDisabled={cursors.length === 1 || targets.isPlaceholderData} onPress={() => setCursors(cursors.slice(0, -1))} />
          <AppButton label="Next" variant="secondary" isDisabled={!next || targets.isPlaceholderData} onPress={() => { if (next) setCursors([...cursors, next]); }} />
        </div>
      )}

      {form && <TargetForm key={form === "add" ? "add" : form.id} workspaceId={workspaceId} currency={currency}
        staff={targets.data?.staff ?? []} target={form === "add" ? undefined : form} onClose={() => setForm(null)} />}
      {archive && <ConfirmDialog isOpen title="Archive target?" description={archive.name}
        confirmLabel="Archive" isLoading={action.isPending} onConfirm={() => action.mutate(archive)}
        onOpenChange={(open) => { if (!open && !action.isPending) setArchive(null); }} />}
    </Page>
  );
}

export function TargetsPage() {
  return <WorkspaceGate businessOnly>{(workspace) => <TargetsContent key={workspace.workspaceId} {...workspace} />}</WorkspaceGate>;
}
