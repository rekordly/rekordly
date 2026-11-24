"use client";

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { PermissionGuard } from "@/components/auth/can";
import { today, WorkspaceGate } from "@/components/features/finance/shared";
import { ContactPicker, type ContactValue } from "@/components/pickers";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { EntityField, PickerDrawer, RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { formatDate } from "@/lib/format";
import { financeApi, moneyKeys } from "@/lib/money";
import { jobsApi, jobsKeys } from "@/lib/jobs";
import type { Estimate } from "@/types/finance";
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

  const [quote, setQuote] = useState<Estimate | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteSearch, setQuoteSearch] = useState("");
  const quotes = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "quotes-for-job", customer?.id, quoteSearch],
    queryFn: () => financeApi.listEstimates(workspaceId, { status: "accepted", search: quoteSearch, customer_id: customer?.id }),
    enabled: quoteOpen,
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
          estimate_id: quote?.id,
          start_date: startDate || undefined,
          due_date: dueDate || undefined,
          notes: notes.trim() || undefined,
        },
        requestKey.current,
      ),
    onSuccess: (detail) => {
      toast.success(`Created ${detail.job.job_number}`);
      void queryClient.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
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
            if (title.trim() && customer) return true;
            toast.danger(title.trim() ? "Choose a customer" : "Enter a job title");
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
                onChange={(next) => { setCustomer(next); setQuote(null); }}
              />
              <EntityField label="Quotation (optional)" placeholder="Choose a quotation" value={quote?.estimate_number}
                onOpen={() => setQuoteOpen(true)} onClear={quote ? () => setQuote(null) : undefined} />
              <PickerDrawer title="Choose a quotation" isOpen={quoteOpen} onOpenChange={setQuoteOpen}
                searchPlaceholder="Search quotation or customer" onSearchChange={setQuoteSearch} isLoading={quotes.isFetching}
                items={(quotes.data ?? []).filter((record) => !record.job_id).map((record) => ({
                  id: String(record.id), label: record.estimate_number, description: record.customer_name,
                }))}
                onSelect={(item) => {
                  const record = quotes.data?.find((row) => row.id === Number(item.id));
                  if (!record) return;
                  setQuote(record);
                  if (record.customer_id) setCustomer({ id: String(record.customer_id), name: record.customer_name });
                }} />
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
