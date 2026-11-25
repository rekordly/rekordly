"use client";

// Account settings: Profile, Security and Privacy & data. Each is its own page
// in the Settings menu, made of label-left / control-right rows and tables.

import { DownloadSimple, Envelope, LockKey, Trash } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { sessionQueryKey } from "@/components/providers/session-provider";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { FormDrawer } from "@/components/ui/form-drawer";
import { StatusPill } from "@/components/ui/page";
import { SettingsBody, SettingsCard, SettingsPage, SettingsRow, SettingsSection, SettingsTable } from "@/components/ui/settings";
import { getInitials } from "@/components/ui/user-avatar";
import { apiClient } from "@/lib/api";
import { AUTH_ROUTES } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { bp16Api, bp16Keys } from "@/lib/settings-privacy-support";
import { useAuthStore } from "@/stores/auth-store";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { ContactMethod, OwnershipExport, SecurityEvent } from "@/lib/settings-privacy-support";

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
  const user = useAuthStore((state) => state.user);
  const profileQuery = useQuery({ queryKey: bp16Keys.profile(), queryFn: bp16Api.getProfile });
  const contactsQuery = useQuery({ queryKey: bp16Keys.contacts(), queryFn: bp16Api.listContacts });
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [contactValue, setContactValue] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [pendingContactId, setPendingContactId] = useState<number | null>(null);

  const name = nameDraft ?? profileQuery.data?.display_name ?? "";

  const saveProfile = useMutation({
    mutationFn: () => bp16Api.updateProfile({ expected_version: profileQuery.data?.version ?? 1, display_name: name.trim() }),
    onSuccess: () => {
      toast.success("Profile saved");
      setNameDraft(null);
      void queryClient.invalidateQueries({ queryKey: bp16Keys.profile() });
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
    onError: (err) => toast.danger(errorText(err, "Your profile changed somewhere else. Reload and try again.")),
  });

  const addContact = useMutation({
    mutationFn: () => bp16Api.addContact({ method_type: "email", value: contactValue.trim(), is_login: true, is_recovery: true }),
    onSuccess: (res) => {
      setPendingContactId(res.contact_method.id);
      toast.success("We sent a code to that email");
      void queryClient.invalidateQueries({ queryKey: bp16Keys.contacts() });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't add that email")),
  });

  const verifyContact = useMutation({
    mutationFn: () => bp16Api.verifyContact(pendingContactId!, verifyCode.trim()),
    onSuccess: () => {
      toast.success("Email verified");
      setPendingContactId(null);
      setVerifyCode("");
      setContactValue("");
      setAddOpen(false);
      void queryClient.invalidateQueries({ queryKey: bp16Keys.contacts() });
    },
    onError: (err) => toast.danger(errorText(err, "That code is wrong or has expired")),
  });

  const dirty = nameDraft !== null && nameDraft.trim() !== (profileQuery.data?.display_name ?? "");

  return (
    <SettingsPage title="Profile" description="How you appear to your team, and the emails you sign in with.">
      {profileQuery.isError ? <Alert status="error" description="Couldn't load your profile." /> : null}

      <SettingsSection title="Your details">
        <SettingsCard>
          <SettingsBody className="flex flex-col gap-5 sm:flex-row sm:items-end">
            <span className="grid size-14 shrink-0 place-items-center rounded-full bg-primary-soft text-[18px] font-semibold text-primary" aria-hidden="true">
              {getInitials(name || user?.display_name) || "R"}
            </span>
            <div className="min-w-0 flex-1">
              {profileQuery.isPending ? (
                <div className="h-11 animate-pulse rounded-xl bg-surface-secondary" />
              ) : (
                <AppInput label="Display name" value={name} onChange={(event) => setNameDraft(event.target.value)} />
              )}
            </div>
            <AppButton label="Save" isDisabled={!dirty || !name.trim()} isLoading={saveProfile.isPending} onPress={() => saveProfile.mutate()} />
          </SettingsBody>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Sign-in emails"
        description="You can sign in or recover your account with any verified email."
        actions={<AppButton size="sm" variant="secondary" startContent={<Envelope size={15} />} label="Add email" onPress={() => setAddOpen(true)} />}
      >
        <SettingsTable<ContactMethod>
          label="Sign-in emails"
          rows={contactsQuery.data ?? []}
          rowKey={(contact) => contact.id}
          isLoading={contactsQuery.isPending}
          empty="No sign-in emails yet."
          columns={[
            { key: "value", label: "Email or phone", render: (contact) => <span className="font-medium">{contact.masked_value}</span> },
            { key: "use", label: "Used for", hideOnMobile: true, render: (contact) => <span className="text-muted">{[contact.is_login && "Sign in", contact.is_recovery && "Recovery"].filter(Boolean).join(" · ") || "—"}</span> },
            {
              key: "status",
              label: "Status",
              align: "right",
              render: (contact) => (
                <span className="inline-flex gap-1.5">
                  {contact.is_primary ? <StatusPill tone="accent">Primary</StatusPill> : null}
                  <StatusPill tone={contact.verified_at ? "success" : "warning"}>{contact.verified_at ? "Verified" : "Not verified"}</StatusPill>
                </span>
              ),
            },
          ]}
        />
      </SettingsSection>

      <FormDrawer
        isOpen={addOpen}
        onOpenChange={(open) => { if (!open) { setAddOpen(false); setPendingContactId(null); setVerifyCode(""); } }}
        title={pendingContactId ? "Enter the code" : "Add a sign-in email"}
        description={pendingContactId ? `We sent a 6-digit code to ${contactValue}.` : "It stays inactive until you verify it."}
        submitLabel={pendingContactId ? "Verify" : "Send code"}
        isSubmitting={pendingContactId ? verifyContact.isPending : addContact.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (pendingContactId) verifyContact.mutate();
          else if (contactValue.trim()) addContact.mutate();
        }}
      >
        {pendingContactId ? (
          <AppInput label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={verifyCode} onChange={(event) => setVerifyCode(event.target.value)} autoFocus />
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
    mutationFn: (sessionId: number) => apiClient.delete(`/api/v1/me/sessions/${sessionId}`),
    onSuccess: () => {
      toast.success("Signed out of that device");
      void queryClient.invalidateQueries({ queryKey: ["me-sessions"] });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't sign out that device")),
  });

  const others = (sessionsQuery.data ?? []).filter((session) => !session.current);

  return (
    <SettingsPage title="Security" description="Your password, the devices you're signed in on, and recent activity.">
      <SettingsSection title="Password">
        <SettingsCard>
          <SettingsRow title="Change password" description="We'll email you a secure link to set a new one.">
            <Link href={AUTH_ROUTES.FORGOT_PASSWORD}><AppButton size="sm" variant="secondary" startContent={<LockKey size={15} />} label="Send reset link" /></Link>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Signed-in devices"
        description="Sign out of any device you don't recognise."
        actions={others.length > 1 ? (
          <AppButton size="sm" variant="ghost" label="Sign out all others" isLoading={revoke.isPending}
            onPress={() => others.forEach((session) => revoke.mutate(session.id))} />
        ) : undefined}
      >
        {sessionsQuery.isError ? <Alert status="error" description="Couldn't load your devices." /> : (
          <SettingsTable<SessionRow>
            label="Signed-in devices"
            rows={sessionsQuery.data ?? []}
            rowKey={(session) => session.id}
            isLoading={sessionsQuery.isPending}
            empty="No other devices are signed in."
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
              { key: "signed-in", label: "Signed in", hideOnMobile: true, render: (session) => <span className="text-muted">{dateTime(session.issued_at)}</span> },
              { key: "expires", label: "Expires", hideOnMobile: true, render: (session) => <span className="text-muted">{formatDate(session.expires_at)}</span> },
              {
                key: "action",
                label: "",
                align: "right",
                render: (session) => session.current ? null : (
                  <AppButton size="sm" variant="ghost" label="Sign out" isDisabled={revoke.isPending} onPress={() => revoke.mutate(session.id)} />
                ),
              },
            ]}
          />
        )}
      </SettingsSection>

      <SettingsSection title="Recent activity" description="Sign-ins, email changes, exports and other security events.">
        <SettingsTable<SecurityEvent>
          label="Recent security activity"
          rows={(eventsQuery.data ?? []).slice(0, 10)}
          rowKey={(event) => event.id}
          isLoading={eventsQuery.isPending}
          empty="No security activity yet."
          columns={[
            { key: "event", label: "What happened", render: (event) => <span className="font-medium">{eventLabel(event.event_type)}</span> },
            { key: "device", label: "Device", hideOnMobile: true, render: (event) => <span className="text-muted">{event.device_summary || "—"}</span> },
            { key: "when", label: "When", align: "right", render: (event) => <span className="whitespace-nowrap text-muted">{dateTime(event.created_at)}</span> },
          ]}
        />
      </SettingsSection>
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

  const stepUp = useMutation({
    mutationFn: (purpose: string) => bp16Api.grantRecentAuth(purpose),
    onError: (err) => toast.danger(errorText(err, "Couldn't confirm it's you")),
  });

  const createExport = useMutation({
    mutationFn: async () => {
      await stepUp.mutateAsync("complete_export");
      return bp16Api.createExport("account");
    },
    onSuccess: () => {
      toast.success("Export started. It appears below when it's ready.");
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

  return (
    <SettingsPage title="Privacy & data" description="Download everything you've recorded, or delete your account.">
      <SettingsSection title="Your data">
        <SettingsCard>
          <SettingsRow title="Download all your data" description="A complete export of your records. Cancelling a plan never removes this.">
            <AppButton size="sm" variant="secondary" startContent={<DownloadSimple size={15} />} label="Request export" isLoading={createExport.isPending} onPress={() => createExport.mutate()} />
          </SettingsRow>
          {privacyQuery.data ? (
            <SettingsRow
              title="Who processes your data"
              description={privacyQuery.data.processors.map((processor) => processor.name).join(", ") || "—"}
            />
          ) : null}
          {privacyQuery.data ? <SettingsRow title="Privacy contact" description={`${privacyQuery.data.privacy_contact} · ${privacyQuery.data.support_hours}`} /> : null}
        </SettingsCard>
      </SettingsSection>

      {(exportsQuery.data ?? []).length > 0 ? (
        <SettingsSection title="Exports">
          <SettingsTable<OwnershipExport>
            label="Exports"
            rows={exportsQuery.data ?? []}
            rowKey={(item) => item.id}
            columns={[
              { key: "id", label: "Export", render: (item) => <span className="font-medium">#{item.id} · {item.scope}</span> },
              { key: "as-of", label: "Data up to", hideOnMobile: true, render: (item) => <span className="text-muted">{formatDate(item.as_of_at)}</span> },
              { key: "status", label: "Status", align: "right", render: (item) => <StatusPill tone={item.status === "ready" ? "success" : "warning"}>{item.status}</StatusPill> },
            ]}
          />
        </SettingsSection>
      ) : null}

      <SettingsSection title="Danger zone">
        <SettingsCard>
          <SettingsRow
            tone="danger"
            title={activeWs?.kind === "personal" ? "Delete personal workspace" : "Delete my account"}
            description="You have 60 days to change your mind. Cancelling a plan never deletes anything."
          >
            <AppButton size="sm" variant="danger" startContent={<Trash size={15} />} label="Delete…" onPress={() => { setDeleteOpen(true); previewDel.mutate(); }} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <FormDrawer
        isOpen={deleteOpen}
        onOpenChange={(open) => !open && setDeleteOpen(false)}
        title="Delete your account?"
        description="Everything is kept for 60 days, then removed for good."
        submitLabel="Delete account"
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
          <AppInput label="Why are you leaving? (optional)" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} />
          <AppInput label='Type "DELETE" to confirm' value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} />
        </div>
      </FormDrawer>
    </SettingsPage>
  );
}
