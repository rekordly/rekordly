"use client";

// Admin → Beta Waitlist: everyone who asked for early access from /beta.
// Open an entry to change its status (pending → invited → joined, or
// rejected) and keep notes.

import { ClipboardText } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppTextarea } from "@/components/ui/app-textarea";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { DetailList, EmptyState, Page, PageHeader, Segmented } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { formatDate } from "@/lib/format";
import { adminApi, adminKeys, type BetaEntry, type BetaStatus } from "@/lib/admin-ops";

import { errorText, formatDateTime, LoadError, StatusBadge } from "./admin-ui";

const FILTERS = [
  { key: "", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "invited", label: "Invited" },
  { key: "joined", label: "Joined" },
  { key: "rejected", label: "Rejected" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const STATUSES: { key: BetaStatus; label: string }[] = [
  { key: "pending", label: "Pending" },
  { key: "invited", label: "Invited" },
  { key: "joined", label: "Joined" },
  { key: "rejected", label: "Rejected" },
];

function EntrySheet({ entry, onClose }: { entry: BetaEntry | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<BetaStatus>(entry?.status ?? "pending");
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const save = useMutation({
    mutationFn: () => adminApi.updateBeta(entry!.id, { status, notes }),
    onSuccess: () => {
      toast.success("Waitlist entry updated");
      void queryClient.invalidateQueries({ queryKey: adminKeys.all() });
      onClose();
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't save that entry")),
  });
  if (!entry) return null;
  return (
    <SideSheet
      isOpen
      onClose={onClose}
      title={entry.full_name || entry.email}
      description={`Joined the waitlist ${formatDateTime(entry.created_at)}`}
      onSubmit={(event) => { event.preventDefault(); save.mutate(); }}
      footer={<><AppButton variant="secondary" label="Cancel" onPress={onClose} /><AppButton type="submit" label="Save" isLoading={save.isPending} /></>}
    >
      <div className="space-y-5">
        <DetailList
          items={[
            { label: "Email", value: <a href={`mailto:${entry.email}`} className="text-primary hover:underline">{entry.email}</a> },
            { label: "Phone", value: entry.phone || "—" },
            { label: "Business", value: entry.business_name || "—" },
            { label: "Invited", value: formatDateTime(entry.invited_at) },
          ]}
        />
        {entry.use_case ? (
          <div>
            <p className="text-[12.5px] font-medium text-muted">What they want to use Rekordly for</p>
            <p className="mt-1.5 rounded-lg bg-surface-secondary p-3 text-[14px] whitespace-pre-wrap">{entry.use_case}</p>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-[12.5px] font-medium text-muted">Status</p>
          <Segmented aria-label="Status" options={STATUSES} value={status} onChange={setStatus} size="sm" />
        </div>
        <AppTextarea label="Notes" rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Only admins can see these" />
      </div>
    </SideSheet>
  );
}

export function AdminBetaPage() {
  const [status, setStatus] = useState<FilterKey>("");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [open, setOpen] = useState<BetaEntry | null>(null);
  const list = useQuery({ queryKey: adminKeys.beta(status, q), queryFn: () => adminApi.listBeta({ status, q }) });
  const entries = list.data?.entries ?? [];

  return (
    <Page>
      <PageHeader title="Beta Waitlist" description={list.data ? `${entries.length.toLocaleString()} people` : undefined} />
      {list.isError ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : null}
      <DataView<BetaEntry>
        title="Waitlist"
        selectable={false}
        rows={entries}
        rowKey={(row) => row.id}
        isLoading={list.isPending}
        onRowClick={setOpen}
        searchPlaceholder="Search email, name or business"
        server={{ search, onSearchChange: setSearch, page: 1, hasPrevious: false, hasNext: false, onPrevious: () => undefined, onNext: () => undefined, isChanging: q !== search.trim(), fixedPageSize: true }}
        filters={<FilterDropdown label="Status" options={FILTERS} value={status} onChange={setStatus} />}
        empty={<EmptyState icon={ClipboardText} title="No one on the waitlist yet" description="Sign-ups from the /beta page appear here." />}
        columns={[
          { key: "who", label: "Person", render: (row) => <div className="min-w-0"><p className="truncate font-medium">{row.full_name || row.email}</p>{row.full_name ? <p className="truncate text-[12px] text-muted">{row.email}</p> : null}</div> },
          { key: "biz", label: "Business", render: (row) => row.business_name || <span className="text-muted">—</span> },
          { key: "use", label: "Use case", render: (row) => <span className="line-clamp-1 max-w-[280px] text-muted">{row.use_case || "—"}</span> },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "date", label: "Signed up", render: (row) => formatDate(row.created_at), sortValue: (row) => row.created_at },
        ]}
      />
      <EntrySheet key={open?.id ?? "none"} entry={open} onClose={() => setOpen(null)} />
    </Page>
  );
}
