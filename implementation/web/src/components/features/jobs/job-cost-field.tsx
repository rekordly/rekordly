"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { usePermission } from "@/components/auth/can";
import { PickerDrawer, EntityField } from "@/components/ui/form-kit";
import { jobsApi, jobsKeys, type JobCostLink } from "@/lib/jobs";
import { useWorkspaceModules } from "@/lib/workspace-modules";

export function useJobCost(workspaceId: number, initial: string | null, enabled = true) {
  const [selected, setSelected] = useState(initial?.match(/^\d+$/)?.[0] ?? "");
  const modules = useWorkspaceModules(enabled ? workspaceId : null);
  const canLink = usePermission(["invoices.create", "sales.create"]);
  const visible = enabled && canLink && Boolean(modules.query.data) && modules.isOn("jobs");
  const client = useQueryClient();
  const id = visible ? selected : "";

  function check() {
    if (enabled && selected && canLink && !modules.query.data) throw new Error("Could not verify job availability. Try again.");
  }

  async function finish(kind: JobCostLink["source_type"], recordId: number) {
    if (!id) return undefined;
    try {
      await jobsApi.linkCost(workspaceId, Number(id), { source_type: kind, source_id: recordId });
    } catch (error) {
      throw new Error(`Record saved. Retry Save to link it to the job. ${error instanceof Error ? error.message : ""}`);
    }
    void client.invalidateQueries({ queryKey: jobsKeys.all(workspaceId) });
    return `/jobs/${id}`;
  }
  return { id, check, field: visible ? <JobCostField workspaceId={workspaceId} id={selected} onChange={setSelected} /> : null, finish };
}

function JobCostField({ workspaceId, id, onChange }: { workspaceId: number; id: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [input, setSearch] = useState("");
  const search = useDeferredValue(input.trim());
  const jobs = useQuery({ queryKey: jobsKeys.list(workspaceId, undefined, search), queryFn: () => jobsApi.list(workspaceId, { search }), enabled: open });
  const detail = useQuery({ queryKey: jobsKeys.detail(workspaceId, Number(id)), queryFn: () => jobsApi.get(workspaceId, Number(id)), enabled: Boolean(id) });
  const selected = detail.data?.job;
  return <>
    <EntityField label="For a job" placeholder="Choose a job"
      value={id ? (selected ? `${selected.job_number} · ${selected.title}` : "Selected job") : undefined}
      onOpen={() => setOpen(true)} onClear={id ? () => onChange("") : undefined} />
    <PickerDrawer isOpen={open} onOpenChange={setOpen} title="Choose a job" selectedId={id}
      items={(jobs.data ?? []).map((job) => ({ id: String(job.id), label: `${job.job_number} · ${job.title}`, description: job.customer_name }))}
      searchPlaceholder="Search job or customer" onSearchChange={setSearch} isLoading={jobs.isLoading}
      emptyText={jobs.isError ? "Could not load jobs" : "No matching jobs"}
      onSelect={(item) => { onChange(item.id); setOpen(false); }} />
  </>;
}
