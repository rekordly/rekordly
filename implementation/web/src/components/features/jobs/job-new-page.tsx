"use client";

import { toast } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { PermissionGuard } from "@/components/auth/can";
import { today, WorkspaceGate } from "@/components/features/finance/shared";
import { ContactPicker, type ContactValue } from "@/components/pickers";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { formatDate } from "@/lib/format";
import { jobsApi, jobsKeys } from "@/lib/jobs";
import { createIdempotencyKey } from "@/lib/utils";

function JobForm({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requestKey = useRef(createIdempotencyKey());
  const [title, setTitle] = useState("");
  const [customer, setCustomer] = useState<ContactValue | null>(null);
  const [startDate, setStartDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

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
        requestKey.current,
      ),
    onSuccess: (detail) => {
      toast.success(`Created ${detail.job.job_number}`);
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      router.push(`/jobs/${detail.job.id}`);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  return (
    <RecordFormFlow
      title="New job"
      back={{ href: "/jobs", label: "Jobs" }}
      aside={<SummaryPanel rows={[
        { label: "Job", value: title.trim() || "—" },
        { label: "Customer", value: customer?.name ?? "—" },
        { label: "Due date", value: dueDate ? formatDate(dueDate) : "—" },
      ]} />}
      pending={createAction.isPending}
      submitLabel="Create job"
      onSubmit={() => {
        if (!title.trim()) return;
        if (startDate && dueDate && dueDate < startDate) {
          toast.danger("The due date must be on or after the start date");
          return;
        }
        createAction.mutate();
      }}
      steps={[
        {
          label: "Job and customer",
          validate: () => {
            if (title.trim()) return true;
            toast.danger("Enter a job title");
            return false;
          },
          fields: <>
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
          </>,
        },
        {
          label: "Schedule and notes",
          fields: <>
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
          </>,
        },
      ]}
    />
  );
}

export function JobNewPage() {
  return (
    <PermissionGuard permission={["invoices.create", "sales.create"]}>
      <WorkspaceGate businessOnly>
        {({ workspaceId }) => <JobForm key={workspaceId} workspaceId={workspaceId} />}
      </WorkspaceGate>
    </PermissionGuard>
  );
}
