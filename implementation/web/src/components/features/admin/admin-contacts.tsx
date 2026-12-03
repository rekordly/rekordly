"use client";

// Admin → Contact Details & Inquiries.
// Tab 1: the public contact details shown on the website (support email,
//        phone, WhatsApp, address, hours, socials).
// Tab 2: messages sent from the website's contact form, with status and notes.

import { AddressBook, EnvelopeSimple, Tray } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { CardSkeleton } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { DetailList, EmptyState, Page, PageHeader, Segmented } from "@/components/ui/page";
import { SettingsPanel } from "@/components/ui/settings";
import { SideSheet } from "@/components/ui/side-sheet";
import { adminApi, adminKeys, unwrapList, type ContactDetails, type ContactInquiry, type InquiryStatus } from "@/lib/admin-ops";

import { errorText, formatDateTime, LoadError, StatusBadge } from "./admin-ui";

const EMPTY_DETAILS: ContactDetails = { support_email: "", sales_email: "", support_phone: "", whatsapp_number: "", office_address: "", business_hours: "", twitter_url: "", instagram_url: "", linkedin_url: "" };

const FIELDS: { key: keyof ContactDetails; label: string; type?: string; placeholder?: string; wide?: boolean; multiline?: boolean }[] = [
  { key: "support_email", label: "Support email", type: "email", placeholder: "hello@rekordly.com" },
  { key: "sales_email", label: "Sales email", type: "email", placeholder: "sales@rekordly.com" },
  { key: "support_phone", label: "Support phone", type: "tel", placeholder: "+234 800 000 0000" },
  { key: "whatsapp_number", label: "WhatsApp number", type: "tel", placeholder: "+234 800 000 0000" },
  { key: "office_address", label: "Office address", wide: true, multiline: true },
  { key: "business_hours", label: "Business hours", wide: true, placeholder: "Mon–Sat, 8am–6pm WAT" },
  { key: "twitter_url", label: "X (Twitter) link", type: "url", placeholder: "https://x.com/rekordly" },
  { key: "instagram_url", label: "Instagram link", type: "url", placeholder: "https://instagram.com/rekordly" },
  { key: "linkedin_url", label: "LinkedIn link", type: "url", placeholder: "https://linkedin.com/company/rekordly" },
];

function DetailsTab() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: adminKeys.contactDetails(), queryFn: () => adminApi.getContactDetails() });
  const [draft, setDraft] = useState<ContactDetails | null>(null);
  const value = draft ?? { ...EMPTY_DETAILS, ...(q.data ?? {}) };
  const dirty = draft !== null;

  const save = useMutation({
    mutationFn: () => adminApi.saveContactDetails(value),
    onSuccess: (saved) => {
      toast.success("Contact details saved. The website shows them within a few minutes.");
      queryClient.setQueryData(adminKeys.contactDetails(), saved ?? value);
      setDraft(null);
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't save the contact details")),
  });

  if (q.isPending) return <CardSkeleton lines={6} />;
  if (q.isError) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;

  return (
    <SettingsPanel icon={AddressBook} title="Public contact details">
      <p className="text-[13.5px] text-muted">Shown on the website footer and the contact page.</p>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={(event) => { event.preventDefault(); save.mutate(); }}
      >
        {FIELDS.map((field) =>
          field.multiline ? (
            <AppTextarea key={field.key} containerClassName="sm:col-span-2" label={field.label} rows={2} value={value[field.key]} onChange={(event) => setDraft({ ...value, [field.key]: event.target.value })} />
          ) : (
            <AppInput key={field.key} containerClassName={field.wide ? "sm:col-span-2" : ""} label={field.label} type={field.type ?? "text"} placeholder={field.placeholder} value={value[field.key]} onChange={(event) => setDraft({ ...value, [field.key]: event.target.value })} />
          ),
        )}
        <div className="flex justify-end gap-2 sm:col-span-2">
          {dirty ? <AppButton variant="secondary" label="Discard" onPress={() => setDraft(null)} /> : null}
          <AppButton type="submit" label="Save details" isDisabled={!dirty} isLoading={save.isPending} />
        </div>
      </form>
    </SettingsPanel>
  );
}

const INQUIRY_FILTERS = [
  { key: "", label: "All" },
  { key: "new", label: "New" },
  { key: "in_progress", label: "In progress" },
  { key: "resolved", label: "Resolved" },
  { key: "spam", label: "Spam" },
] as const;
type InquiryFilter = (typeof INQUIRY_FILTERS)[number]["key"];
const INQUIRY_STATUSES: { key: InquiryStatus; label: string }[] = [
  { key: "new", label: "New" },
  { key: "in_progress", label: "In progress" },
  { key: "resolved", label: "Resolved" },
  { key: "spam", label: "Spam" },
];

function InquirySheet({ inquiry, onClose }: { inquiry: ContactInquiry | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<InquiryStatus>(inquiry?.status ?? "new");
  const [notes, setNotes] = useState(inquiry?.admin_notes ?? "");
  const save = useMutation({
    mutationFn: () => adminApi.updateInquiry(inquiry!.id, { status, admin_notes: notes }),
    onSuccess: () => {
      toast.success("Inquiry updated");
      void queryClient.invalidateQueries({ queryKey: adminKeys.all() });
      onClose();
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't update that inquiry")),
  });
  if (!inquiry) return null;
  const replyHref = `mailto:${inquiry.email}?subject=${encodeURIComponent(`Re: ${inquiry.subject || "Your message to Rekordly"}`)}`;
  return (
    <SideSheet
      isOpen
      onClose={onClose}
      title={inquiry.subject || "Message"}
      description={`From ${inquiry.full_name} · ${formatDateTime(inquiry.created_at)}`}
      onSubmit={(event) => { event.preventDefault(); save.mutate(); }}
      footer={<><a href={replyHref} className="mr-auto text-[13.5px] font-medium text-primary hover:underline">Reply by email</a><AppButton variant="secondary" label="Cancel" onPress={onClose} /><AppButton type="submit" label="Save" isLoading={save.isPending} /></>}
    >
      <div className="space-y-5">
        <DetailList
          items={[
            { label: "Name", value: inquiry.full_name },
            { label: "Email", value: <a href={`mailto:${inquiry.email}`} className="text-primary hover:underline">{inquiry.email}</a> },
            { label: "Phone", value: inquiry.phone || "—" },
            { label: "Company", value: inquiry.company || "—" },
            { label: "Source", value: inquiry.source || "—" },
          ]}
        />
        <div>
          <p className="text-[12.5px] font-medium text-muted">Message</p>
          <p className="mt-1.5 rounded-lg bg-surface-secondary p-3 text-[14px] leading-relaxed whitespace-pre-wrap">{inquiry.message}</p>
        </div>
        <div>
          <p className="mb-2 text-[12.5px] font-medium text-muted">Status</p>
          <Segmented aria-label="Status" options={INQUIRY_STATUSES} value={status} onChange={setStatus} size="sm" />
        </div>
        <AppTextarea label="Admin notes" rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Only admins can see these" />
      </div>
    </SideSheet>
  );
}

function InquiriesTab() {
  const [status, setStatus] = useState<InquiryFilter>("");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [open, setOpen] = useState<ContactInquiry | null>(null);
  const list = useQuery({ queryKey: adminKeys.inquiries(status, q), queryFn: () => adminApi.listInquiries({ status, q }) });
  const rows = unwrapList<ContactInquiry>(list.data, "inquiries");

  return (
    <>
      {list.isError ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : null}
      <DataView<ContactInquiry>
        title="Inquiries"
        selectable={false}
        rows={rows}
        rowKey={(row) => row.id}
        isLoading={list.isPending}
        onRowClick={setOpen}
        searchPlaceholder="Search name, email or message"
        server={{ search, onSearchChange: setSearch, page: 1, hasPrevious: false, hasNext: false, onPrevious: () => undefined, onNext: () => undefined, isChanging: q !== search.trim(), fixedPageSize: true }}
        filters={<FilterDropdown label="Status" options={INQUIRY_FILTERS} value={status} onChange={setStatus} />}
        empty={<EmptyState icon={Tray} title="No messages" description="Messages from the website's contact form appear here." />}
        columns={[
          { key: "from", label: "From", render: (row) => <div className="min-w-0"><p className="truncate font-medium">{row.full_name}</p><p className="truncate text-[12px] text-muted">{row.email}</p></div> },
          { key: "subject", label: "Message", render: (row) => <div className="min-w-0 max-w-[360px]"><p className="truncate font-medium">{row.subject || "No subject"}</p><p className="line-clamp-1 text-[12px] text-muted">{row.message}</p></div> },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "date", label: "Received", render: (row) => formatDateTime(row.created_at), sortValue: (row) => row.created_at },
        ]}
      />
      <InquirySheet key={open?.id ?? "none"} inquiry={open} onClose={() => setOpen(null)} />
    </>
  );
}

export function AdminContactsPage() {
  const [tab, setTab] = useState<"inquiries" | "details">("inquiries");
  return (
    <Page>
      <PageHeader title="Contact Details & Inquiries" />
      <Segmented
        aria-label="Section"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { key: "inquiries", label: "Inquiries inbox", icon: EnvelopeSimple },
          { key: "details", label: "Public contact details", icon: AddressBook },
        ]}
      />
      {tab === "inquiries" ? <InquiriesTab /> : <DetailsTab />}
    </Page>
  );
}
