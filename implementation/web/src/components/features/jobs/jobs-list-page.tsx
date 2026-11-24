"use client";

import { Briefcase, ChartLineUp, Eye, FileText, HandCoins, Plus, WarningCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { usePermission } from "@/components/auth/can";
import { KpiCard } from "@/components/ui/cards";
import { KpiRow } from "../finance/dashboard-parts";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { formatMinorAmount } from "@/lib/money";
import { AppButton } from "@/components/ui/app-button";
import { RecordCard } from "@/components/ui/record-card";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { StatusBadge, useRecords, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys, type ServiceJob } from "@/lib/jobs";

const STATUS_OPTIONS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All jobs" },
  { key: "open", label: "Open" },
  { key: "in_progress", label: "In progress" },
  { key: "on_hold", label: "On hold" },
  { key: "cancelled", label: "Cancelled" },
  { key: "completed", label: "Completed" },
];

function JobsListContent({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const router = useRouter();
  const canCreate = usePermission(["invoices.create", "sales.create"]);
  const [statusFilter, setStatusFilter] = useState("all");
  const jobsQuery = useRecords<ServiceJob>("jobs", workspaceId, { status: statusFilter === "all" ? undefined : statusFilter });

  const summary = useQuery({ queryKey: [...jobsKeys.all(workspaceId), "summary"], queryFn: () => jobsApi.summary(workspaceId) });
  const actions = (row: ServiceJob) => <AppRowActions ariaLabel="Job actions" items={[
    { key: "view", label: "View job", icon: <Eye />, href: `/jobs/${row.id}` },
    ...(canCreate ? [
      { key: "cost", label: "Add cost", icon: <Plus />, href: `/jobs/${row.id}?add_cost=1` },
      { key: "invoice", label: "New invoice", icon: <FileText />, href: `/invoices/new?job_id=${row.id}` },
    ] : []),
  ]} />;
  const amount = (minor?: string) => minor === undefined ? "—" : formatMinorAmount(minor, currency,
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2);

  return (
    <Page>
      <PageHeader
        title="Jobs"
        description="Client work from quote to profit."
        actions={canCreate &&
          <AppButton
            startContent={<Plus weight="bold" />}
            label="New job"
            onPress={() => router.push("/jobs/new")}
          />
        }
      />

      <KpiRow>
        <KpiCard tone="accent" icon={Briefcase} label="Open jobs" loading={summary.isPending} value={summary.data?.open_jobs.toString() ?? "—"} />
        <KpiCard icon={ChartLineUp} label="Profit this month" loading={summary.isPending} value={amount(summary.data?.profit_minor)} hint="Completed jobs" />
        <KpiCard icon={HandCoins} label="Deposits held" loading={summary.isPending} value={amount(summary.data?.deposits_minor)} />
        <KpiCard icon={WarningCircle} label="Past due date" loading={summary.isPending} value={summary.data?.past_due.toString() ?? "—"} />
      </KpiRow>

      <DataView<ServiceJob>
        selectable={false}
        title="Jobs"
        rows={jobsQuery.rows}
        server={jobsQuery.controls}
        rowKey={(row) => row.id}
        isLoading={jobsQuery.isPending}
        isError={jobsQuery.isError}
        searchPlaceholder="Search job number, title, or customer"
        filters={<FilterDropdown label="Status" options={STATUS_OPTIONS} value={statusFilter} onChange={setStatusFilter} />}
        empty={
          <EmptyState
            icon={Briefcase}
            title="No jobs yet"
            description="Create a job for your next client."
            action={canCreate && <AppButton startContent={<Plus weight="bold" />} label="New job" onPress={() => router.push("/jobs/new")} />}
          />
        }
        columns={[
          {
            key: "job",
            label: "Job",
            render: (row) => (
              <Link href={`/jobs/${row.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                {row.job_number} · {row.title}
              </Link>
            ),
          },
          { key: "customer", label: "Customer", render: (row) => row.customer_name || "—" },
          { key: "start", label: "Started", render: (row) => (row.start_date ? formatDate(row.start_date) : "—") },
          { key: "due", label: "Due", render: (row) => (row.due_date ? formatDate(row.due_date) : "—") },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "actions", label: "", render: actions },
        ]}
        renderCard={(row) => (
          <RecordCard
              icon={<Briefcase size={18} aria-hidden="true" />}
              iconClassName="bg-primary-soft text-primary"
              reference={row.job_number}
              title={row.title}
              status={<StatusBadge status={row.status} />}
              amount={row.due_date ? `Due ${formatDate(row.due_date)}` : "No due date"}
              meta={[{ label: "Customer", value: row.customer_name || "—" }]}
              onView={() => router.push(`/jobs/${row.id}`)} actions={actions(row)}
            />
        )}
      />

    </Page>
  );
}

export function JobsListPage() {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <JobsListContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}
