"use client";

// Account settings: Profile, Security and Privacy & data. Each page is a stack
// of panels (CardFrame). Details are read-only rows with an Edit button that
// opens a FormDrawer; lists use ListItemRow or DataView. No modals.

import { Desktop, DownloadSimple, Envelope, Key, LockKey, PencilSimple, ShieldCheck, Trash, UserCircle, Warning } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { sessionQueryKey } from "@/components/providers/session-provider";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { CardSkeleton } from "@/components/ui/cards";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { ListAddRow, ListItemRow } from "@/components/ui/list-rows";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { ActionRow, FieldList, FieldRow, SettingsPage, SettingsPanel } from "@/components/ui/settings";
import { apiClient } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { bp16Api, bp16Keys } from "@/lib/settings-privacy-support";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { OwnershipExport, SecurityEvent } from "@/lib/settings-privacy-support";

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
/** "contact.verified" → "Contact verified" */
const eventLabel = (type: string) => {
  const text = type.replace(/[._]/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/* ----------------------------------- Profile ----------------------------------- */

export function ProfileSettings() {
  const queryClient = useQueryClient();
  const profileQuery = useQuery({ queryKey: bp16Keys.profile(), queryFn: bp16Api.getProfile });
  const contactsQuery = useQuery({ queryKey: bp16Keys.contacts(), queryFn: bp16Api.listContacts });
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [contactValue, setContactValue] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [pendingContactId, setPendingContactId] = useState<number | null>(null);

  const saveProfile = useMutation({
    mutationFn: () => bp16Api.updateProfile({ expected_version: profileQuery.data?.version ?? 1, display_name: name.trim() }),
    onSuccess: () => {
      toast.success("Saved");
      setEditingName(false);
      void queryClient.invalidateQueries({ queryKey: bp16Keys.profile() });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
    onError: (err) => toast.danger(errorText(err, "Your profile changed somewhere else. Reload and try again.")),
  });

  const addContact = useMutation({
    mutationFn: () => bp16Api.addContact({ method_type: "email", value: contactValue.trim(), is_login: true, is_recovery: true }),
    onSuccess: (res) => {
      setPendingContactId(res.contact_method.id);
      void queryClient.invalidateQueries({ queryKey: bp16Keys.contacts() });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't add that email")),
  });

  const verifyContact = useMutation({
    mutationFn: () => bp16Api.verifyContact(pendingContactId!, verifyCode.trim()),
    onSuccess: () => {
      toast.success("Email verified");
      closeAdd();
      void queryClient.invalidateQueries({ queryKey: bp16Keys.contacts() });
    },
    onError: (err) => toast.danger(errorText(err, "That code is wrong or has expired")),
  });

  function closeAdd() {
    setAddOpen(false);
    setPendingContactId(null);
    setVerifyCode("");
    setContactValue("");
  }

  const profile = profileQuery.data;

  return (
    <SettingsPage title="Profile">
      {profileQuery.isError ? <Alert status="error" description="Couldn't load your profile." /> : null}

      {profileQuery.isPending ? <CardSkeleton lines={3} /> : profile ? (
        <SettingsPanel
          icon={UserCircle}
          title="Your details"
          action={<AppButton size="sm" variant="secondary" startContent={<PencilSimple size={15} />} label="Edit" onPress={() => { setName(profile.display_name); setEditingName(true); }} />}
        >
          <FieldList>
            <FieldRow label="Display name">{profile.display_name}</FieldRow>
            <FieldRow label="Timezone">{profile.timezone}</FieldRow>
            <FieldRow label="Language">{profile.locale}</FieldRow>
          </FieldList>
        </SettingsPanel>
      ) : null}

      <SettingsPanel icon={Envelope} title="Sign-in emails">
        <ul className="-mx-2 space-y-0.5">
          {contactsQuery.isPending ? <li className="px-2 py-3 text-[13px] text-muted">Loading…</li> : null}
          {(contactsQuery.data ?? []).map((contact) => (
            <ListItemRow
              key={contact.id}
              tile={<Envelope size={18} />}
              title={contact.masked_value}
              description={[contact.is_login && "Sign in", contact.is_recovery && "Recovery"].filter(Boolean).join(" · ") || undefined}
              trailing={
                <span className="flex shrink-0 gap-1.5 pr-2">
                  {contact.is_primary ? <StatusPill tone="accent">Primary</StatusPill> : null}
                  <StatusPill tone={contact.verified_at ? "success" : "warning"}>{contact.verified_at ? "Verified" : "Not verified"}</StatusPill>
                </span>
              }
            />
          ))}
        </ul>
        <div className="mt-3"><ListAddRow label="Add an email" onPress={() => setAddOpen(true)} /></div>
      </SettingsPanel>

      <FormDrawer
        isOpen={editingName}
        onOpenChange={(open) => !open && setEditingName(false)}
        title="Edit your details"
        submitLabel="Save"
        isSubmitting={saveProfile.isPending}
        onSubmit={(event) => { event.preventDefault(); if (name.trim()) saveProfile.mutate(); }}
      >
        <AppInput label="Display name" isRequired value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </FormDrawer>

      <FormDrawer
        isOpen={addOpen}
        onOpenChange={(open) => !open && closeAdd()}
        title={pendingContactId ? "Enter the code" : "Add an email"}
        description={pendingContactId ? `We sent a 6-digit code to ${contactValue}.` : undefined}
        submitLabel={pendingContactId ? "Verify" : "Send code"}
        isSubmitting={pendingContactId ? verifyContact.isPending : addContact.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (pendingContactId) verifyContact.mutate();
          else if (contactValue.trim()) addContact.mutate();
        }}
      >
        {pendingContactId ? (
          <AppInput label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6-digit code" value={verifyCode} onChange={(event) => setVerifyCode(event.target.value)} autoFocus />
        ) : (
          <AppInput label="Email" type="email" isRequired placeholder="you@example.com" value={contactValue} onChange={(event) => setContactValue(event.target.value)} autoFocus />
        )}
      </FormDrawer>
    </SettingsPage>
  );
}

/* ----------------------------------- Security ---------------------------------- */

interface SessionRow {
  id: number;
  kind: string;
  device_label?: string;
  issued_at: string;
  expires_at: string;
  current?: boolean;
}

export function SecuritySettings() {
  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ["me-sessions"],
    queryFn: () => apiClient.get<{ sessions: SessionRow[] }>("/api/v1/me/sessions").then((r) => r.sessions ?? []),
  });
  const eventsQuery = useQuery({ queryKey: bp16Keys.securityEvents(), queryFn: bp16Api.listSecurityEvents });

  const revoke = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) await apiClient.delete(`/api/v1/me/sessions/${id}`);
    },
    onSuccess: (_, ids) => {
      toast.success(ids.length > 1 ? "Signed out of other devices" : "Signed out of that device");
      void queryClient.invalidateQueries({ queryKey: ["me-sessions"] });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't sign out that device")),
  });

  const others = (sessionsQuery.data ?? []).filter((session) => !session.current);
  const [resetSent, setResetSent] = useState(false);
  const sendReset = useMutation({
    mutationFn: () => apiClient.post("/api/v1/me/password/reset", {}),
    onSuccess: () => {
      setResetSent(true);
      toast.success("Reset link sent to your email");
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't send the link. Try again later.")),
  });

  return (
    <SettingsPage title="Security">
      <SettingsPanel icon={Key} title="Password">
        <ActionRow title="Change password" description={resetSent ? "Check your email for the link." : undefined}>
          <AppButton size="sm" variant="secondary" startContent={<LockKey size={15} />} label={resetSent ? "Send again" : "Send reset link"}
            isLoading={sendReset.isPending} onPress={() => sendReset.mutate()} />
        </ActionRow>
      </SettingsPanel>

      <DataView<SessionRow>
        title="Signed-in devices"
        heading="Signed-in devices"
        embedded
        selectable={false}
        rows={sessionsQuery.data ?? []}
        rowKey={(session) => session.id}
        isLoading={sessionsQuery.isPending}
        isError={sessionsQuery.isError}
        toolbarActions={others.length > 0 ? (
          <AppButton size="sm" variant="secondary" label="Sign out other devices" isLoading={revoke.isPending} onPress={() => revoke.mutate(others.map((session) => session.id))} />
        ) : undefined}
        empty={<EmptyState icon={Desktop} title="No devices" description="Devices you sign in on show here." />}
        columns={[
          {
            key: "device",
            label: "Device",
            render: (session) => (
              <span className="flex items-center gap-2">
                <span className="font-medium">{session.device_label || "Browser"}</span>
                {session.current ? <StatusPill tone="success">This device</StatusPill> : null}
              </span>
            ),
          },
          { key: "signed-in", label: "Signed in", render: (session) => <span className="text-muted">{dateTime(session.issued_at)}</span> },
          { key: "expires", label: "Expires", render: (session) => <span className="text-muted">{formatDate(session.expires_at)}</span> },
          {
            key: "action",
            label: "",
            align: "right",
            render: (session) => (session.current ? null : <AppButton size="sm" variant="ghost" label="Sign out" isDisabled={revoke.isPending} onPress={() => revoke.mutate([session.id])} />),
          },
        ]}
        renderCard={(session) => (
          <RecordCard
            icon={<Desktop size={18} />}
            reference={`Signed in ${dateTime(session.issued_at)}`}
            title={session.device_label || "Browser"}
            amount={session.current ? "This device" : `Expires ${formatDate(session.expires_at)}`}
            actions={session.current ? undefined : <AppButton size="sm" variant="ghost" label="Sign out" onPress={() => revoke.mutate([session.id])} />}
          />
        )}
      />

      <DataView<SecurityEvent>
        title="Recent activity"
        heading="Recent activity"
        embedded
        selectable={false}
        rows={(eventsQuery.data ?? []).slice(0, 10)}
        rowKey={(event) => event.id}
        isLoading={eventsQuery.isPending}
        isError={eventsQuery.isError}
        empty={<EmptyState icon={ShieldCheck} title="No activity yet" description="Sign-ins and account changes show here." />}
        columns={[
          { key: "event", label: "What happened", render: (event) => <span className="font-medium">{eventLabel(event.event_type)}</span> },
          { key: "device", label: "Device", render: (event) => <span className="text-muted">{event.device_summary || "—"}</span> },
          { key: "when", label: "When", align: "right", render: (event) => <span className="whitespace-nowrap text-muted">{dateTime(event.created_at)}</span> },
        ]}
        renderCard={(event) => (
          <RecordCard icon={<ShieldCheck size={18} />} reference={dateTime(event.created_at)} title={eventLabel(event.event_type)} amount={event.device_summary || "—"} />
        )}
      />
    </SettingsPage>
  );
}

/* -------------------------------- Privacy & data ------------------------------- */

export function PrivacySettings() {
  const queryClient = useQueryClient();
  const scope = useActiveWorkspace();
  const activeWs = scope.active;
  const privacyQuery = useQuery({ queryKey: bp16Keys.privacy(), queryFn: bp16Api.getPrivacyDashboard });
  const exportsQuery = useQuery({ queryKey: bp16Keys.exports(), queryFn: bp16Api.listExports });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteReason, setDeleteReason] = useState("");

  const stepUp = useMutation({ mutationFn: (purpose: string) => bp16Api.grantRecentAuth(purpose) });

  const createExport = useMutation({
    mutationFn: async () => {
      await stepUp.mutateAsync("complete_export");
      return bp16Api.createExport("account");
    },
    onSuccess: () => {
      toast.success("Export started. It shows below when it's ready.");
      void queryClient.invalidateQueries({ queryKey: bp16Keys.exports() });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't start the export")),
  });

  const previewDel = useMutation({ mutationFn: () => bp16Api.previewDeletion("account") });

  const requestDel = useMutation({
    mutationFn: async () => {
      await stepUp.mutateAsync("deletion_request");
      return bp16Api.requestDeletion({
        scope: activeWs?.kind === "personal" ? "personal_workspace" : "account",
        workspace_id: activeWs?.kind === "personal" ? activeWs.id : undefined,
        reason: deleteReason,
        confirm_text: deleteConfirmText,
      });
    },
    onSuccess: (dc) => {
      setDeleteOpen(false);
      toast.success(`Deletion scheduled. You can undo it until ${formatDate(dc.grace_deadline_at)}.`);
    },
    onError: (err) => toast.danger(errorText(err, "Deletion is blocked")),
  });

  const exports = exportsQuery.data ?? [];

  return (
    <SettingsPage title="Privacy & data">
      <SettingsPanel icon={DownloadSimple} title="Your data">
        <ActionRow title="Download all your data">
          <AppButton size="sm" variant="secondary" startContent={<DownloadSimple size={15} />} label="Request export" isLoading={createExport.isPending} onPress={() => createExport.mutate()} />
        </ActionRow>
        {privacyQuery.data ? (
          <div className="mt-3.5 border-t border-separator">
            <FieldList>
              <FieldRow label="Privacy contact">{privacyQuery.data.privacy_contact}</FieldRow>
              <FieldRow label="Support hours">{privacyQuery.data.support_hours}</FieldRow>
              <FieldRow label="Who processes it">{privacyQuery.data.processors.map((processor) => processor.name).join(", ")}</FieldRow>
            </FieldList>
          </div>
        ) : null}
      </SettingsPanel>

      {exports.length > 0 ? (
        <DataView<OwnershipExport>
          title="Exports"
          heading="Exports"
          embedded
          selectable={false}
          rows={exports}
          rowKey={(item) => item.id}
          isLoading={exportsQuery.isPending}
          isError={exportsQuery.isError}
          empty={<EmptyState icon={DownloadSimple} title="No exports yet" description="Request one above." />}
          columns={[
            { key: "id", label: "Export", render: (item) => <span className="font-medium">#{item.id} · {item.scope}</span> },
            { key: "as-of", label: "Data up to", render: (item) => <span className="text-muted">{formatDate(item.as_of_at)}</span> },
            { key: "expires", label: "Available until", render: (item) => <span className="text-muted">{formatDate(item.expires_at)}</span> },
            { key: "status", label: "Status", align: "right", render: (item) => <StatusPill tone={item.status === "ready" ? "success" : "warning"}>{item.status}</StatusPill> },
          ]}
          renderCard={(item) => (
            <RecordCard icon={<DownloadSimple size={18} />} reference={`Data up to ${formatDate(item.as_of_at)}`} title={`Export #${item.id}`}
              amount={item.scope} status={<StatusPill tone={item.status === "ready" ? "success" : "warning"}>{item.status}</StatusPill>} />
          )}
        />
      ) : null}

      <SettingsPanel icon={Warning} title="Delete">
        <ActionRow
          tone="danger"
          title={activeWs?.kind === "personal" ? "Delete personal workspace" : "Delete my account"}
          description="You can undo it for 60 days."
        >
          <AppButton size="sm" variant="danger" startContent={<Trash size={15} />} label="Delete" onPress={() => { setDeleteOpen(true); previewDel.mutate(); }} />
        </ActionRow>
      </SettingsPanel>

      <FormDrawer
        isOpen={deleteOpen}
        onOpenChange={(open) => !open && setDeleteOpen(false)}
        title="Delete your account?"
        submitLabel="Delete"
        isSubmitting={requestDel.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (deleteConfirmText === "DELETE") requestDel.mutate();
        }}
      >
        <div className="space-y-4">
          {previewDel.isPending ? <div className="h-16 animate-pulse rounded-xl bg-surface-secondary" /> : null}
          {previewDel.data ? (
            <Alert
              status={previewDel.data.eligible ? "warning" : "error"}
              title={previewDel.data.eligible ? `You can undo this for ${previewDel.data.grace_days} days` : "Sort these out first"}
              description={previewDel.data.blockers?.join(" ") || `It would be removed on ${formatDate(previewDel.data.proposed_deadline_utc)}.`}
            />
          ) : null}
          <AppInput label="Reason (optional)" placeholder="e.g. I don't need it any more" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} />
          <AppInput label="Confirm" placeholder='Type "DELETE"' value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} />
        </div>
      </FormDrawer>
    </SettingsPage>
  );
}
