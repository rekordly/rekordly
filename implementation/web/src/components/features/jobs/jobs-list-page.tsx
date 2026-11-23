"use client";

import { Briefcase, CheckCircle, Plus, WarningCircle } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ContactPicker, type ContactValue } from "@/components/pickers";
import { KpiCard } from "@/components/ui/cards";
import { KpiRow } from "../finance/dashboard-parts";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { RecordCard } from "@/components/ui/record-card";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys, type ServiceJob } from "@/lib/jobs";
import { createIdempotencyKey } from "@/lib/utils";

const STATUS_TABS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All jobs" },
  { key: "open", label: "Open" },
  { key: "in_progress", label: "In progress" },
  { key: "completed", label: "Completed" },
];

function JobsListContent({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("all");
  const [drawerOpen, setDrawerOpen] = useState(false);

  // New job form state
  const [title, setTitle] = useState("");
  const [customer, setCustomer] = useState<ContactValue | null>(null);
  const [startDate, setStartDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  const jobsQuery = useQuery({
    queryKey: jobsKeys.list(workspaceId, statusFilter === "all" ? undefined : statusFilter),
    queryFn: () => jobsApi.list(workspaceId, { status: statusFilter === "all" ? undefined : statusFilter }),
  });

  const createAction = useMutation({
    mutationFn: () =>
      jobsApi.create(
        workspaceId,
        {
          title: title.trim(),
          customer_id: customer ? Number(customer.id) : 0,
          customer_name: customer?.name ?? "",
          status: "open",
          start_date: startDate || undefined,
          due_date: dueDate || undefined,
          notes: notes.trim() || undefined,
        },
        createIdempotencyKey(),
      ),
    onSuccess: (detail) => {
      toast.success(`Created ${detail.job.job_number}`);
      setDrawerOpen(false);
      setTitle("");
      setCustomer(null);
      setDueDate("");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      router.push(`/jobs/${detail.job.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  return (
    <Page>
      <PageHeader
        title="Jobs"
        description="Track client work from quote and deposit through expenses, invoices, and real profit."
        actions={
          <AppButton
            startContent={<Plus weight="bold" />}
            label="New job"
            onPress={() => setDrawerOpen(true)}
          />
        }
      />

      <KpiRow>
        <KpiCard tone="accent" icon={Briefcase} label="Jobs in view" loading={jobsQuery.isPending}
          value={jobsQuery.data?.length.toString() ?? "—"} />
        <KpiCard icon={Briefcase} label="In progress in this view" loading={jobsQuery.isPending}
          value={jobsQuery.data?.filter((job) => job.status === "in_progress").length.toString() ?? "—"} />
        <KpiCard icon={CheckCircle} label="Completed in this view" loading={jobsQuery.isPending}
          value={jobsQuery.data?.filter((job) => job.status === "completed").length.toString() ?? "—"} />
        <KpiCard icon={WarningCircle} label="Past due date" loading={jobsQuery.isPending}
          value={String((jobsQuery.data ?? []).filter((job) => (job.status === "open" || job.status === "in_progress") && job.due_date && job.due_date < today()).length)}
          hint="Open jobs past their due date" />
      </KpiRow>

      <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-border/40 pb-3">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
              statusFilter === tab.key
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted hover:bg-surface-secondary hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <DataView<ServiceJob>
        title="Jobs"
        rows={jobsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={jobsQuery.isPending}
        isError={jobsQuery.isError}
        searchPlaceholder="Search job number, title, or customer"
        getSearchText={(row) => `${row.job_number} ${row.title} ${row.customer_name}`}
        empty={
          <EmptyState
            icon={Briefcase}
            title="No jobs yet"
            description="Create a job to track deposits, expenses, invoices, and profit for a client project."
            action={<AppButton startContent={<Plus weight="bold" />} label="New job" onPress={() => setDrawerOpen(true)} />}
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
        ]}
        renderCard={(row) => (
          <Link href={`/jobs/${row.id}`} className="block">
            <RecordCard
              icon={<Briefcase size={18} aria-hidden="true" />}
              iconClassName="bg-primary-soft text-primary"
              reference={row.job_number}
              title={row.title}
              status={<StatusBadge status={row.status} />}
              amount={row.due_date ? `Due ${formatDate(row.due_date)}` : "No due date"}
              meta={[{ label: "Customer", value: row.customer_name || "—" }]}
            />
          </Link>
        )}
      />

      <FormDrawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="New job"
        description="Start a job to group quotes, customer deposits, expenses, and invoices."
        submitLabel="Create job"
        isSubmitting={createAction.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            toast.danger("Enter a job title");
            return;
          }
          createAction.mutate();
        }}
      >
        <div className="space-y-4">
          <AppInput
            label="Job title"
            isRequired
            autoFocus
            placeholder="e.g. 3-bedroom wiring, Wedding dress tailoring"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <ContactPicker
            workspaceId={workspaceId}
            kind="customers"
            label="Customer"
            value={customer}
            onChange={setCustomer}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppInput label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <AppInput label="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <AppTextarea
            label="Notes"
            placeholder="Scope, site address, or reminders"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
      </FormDrawer>
    </Page>
  );
}

export function JobsListPage() {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <JobsListContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}
    </WorkspaceGate>
  );
}
