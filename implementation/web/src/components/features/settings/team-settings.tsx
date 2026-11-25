"use client";

// Team settings: Members (who can log in, with seats) and Roles & access.
//
// Staff on payroll are free. Only people who can log in use a seat. A role is a
// named set of access; every member has one. Invite someone who already uses
// Rekordly and this business is added to their account as another workspace.

import { CaretRight, Check, Copy, Envelope, IdentificationBadge, Plus, Trash, UserMinus, UserPlus, WhatsappLogo } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { AppSelect } from "@/components/ui/app-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { FormDrawer } from "@/components/ui/form-drawer";
import { StatusPill } from "@/components/ui/page";
import { SettingsCard, SettingsPage, SettingsSection, SettingsTable, UsageMeterRow } from "@/components/ui/settings";
import { getInitials } from "@/components/ui/user-avatar";
import { billingApi, billingKeys } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import { financeApi } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { PERMISSION_GROUPS, accessAreas, accessSummary } from "@/lib/role-permissions";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { WorkspaceInvitationRow, WorkspaceMemberRow, WorkspaceRoleRow } from "@/types/finance";

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
export const teamKey = (workspaceId: number) => ["settings-team", workspaceId] as const;

export function useTeam(workspaceId: number, enabled = true) {
  return useQuery({ queryKey: teamKey(workspaceId), queryFn: () => financeApi.getWorkspaceTeam(workspaceId), enabled });
}

/** Login seats: the plan's staff limit and how many are in use. */
function useSeatMeter(workspaceId: number) {
  const scope = useActiveWorkspace();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });
  const subjectId = subjectQ.data?.subject.id;
  const usageQ = useQuery({ queryKey: billingKeys.usage(subjectId ?? 0), queryFn: () => billingApi.getUsage(subjectId!), enabled: Boolean(subjectId) });
  return usageQ.data?.find((meter) => meter.feature_key === "business.staff.active.max");
}

/** Roles a member can be given (never Owner). */
function assignableRoles(roles: WorkspaceRoleRow[]) {
  return roles.filter((role) => role.code !== "owner");
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-tertiary text-[12px] font-semibold" aria-hidden="true">
      {getInitials(name) || "?"}
    </span>
  );
}

/** Pick one role: a short list with what each role can do. */
function RoleChoice({ roles, value, onChange }: { roles: WorkspaceRoleRow[]; value: string; onChange: (code: string) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[13px] font-medium">Role</legend>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {roles.map((role) => {
          const selected = role.code === value;
          return (
            <label key={role.id} className={`flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors ${selected ? "bg-primary-soft/60" : "hover:bg-surface-secondary"}`}>
              <input type="radio" name="role" value={role.code} checked={selected} onChange={() => onChange(role.code)} className="mt-1 size-4 shrink-0 accent-[var(--primary)]" />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium">{role.name}</span>
                <span className="block text-[12.5px] text-muted">{role.description || accessAreas(role.permissions) || "No access yet"}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/* ------------------------------- Invite drawer -------------------------------- */

export interface InviteMemberDrawerProps {
  workspaceId: number;
  isOpen: boolean;
  onClose: () => void;
  /** Prefill from a staff record ("Give app access"). */
  defaultEmail?: string;
  staffName?: string;
}

/** Invite someone to log in. Used on Members and on a staff member's page. */
export function InviteMemberDrawer({ workspaceId, isOpen, onClose, defaultEmail = "", staffName }: InviteMemberDrawerProps) {
  const queryClient = useQueryClient();
  const team = useTeam(workspaceId, isOpen);
  const roles = assignableRoles(team.data?.roles ?? []);
  const [email, setEmail] = useState(defaultEmail);
  const [roleCode, setRoleCode] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; roleName: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const role = roleCode ?? roles.find((item) => item.code === "staff")?.code ?? roles[0]?.code ?? "";

  const invite = useMutation({
    mutationFn: () => financeApi.createWorkspaceInvitation(workspaceId, { email: email.trim(), role_code: role }),
    onSuccess: (res) => {
      setCreated({ url: `${window.location.origin}${res.invite_url}`, roleName: res.role_name });
      void queryClient.invalidateQueries({ queryKey: teamKey(workspaceId) });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't create the invite")),
  });

  const close = () => {
    onClose();
    setCreated(null);
    setRoleCode(null);
    setEmail(defaultEmail);
  };
  const message = created ? `You've been invited to join our business on Rekordly as ${created.roleName}: ${created.url}` : "";

  return (
    <FormDrawer
      isOpen={isOpen}
      onOpenChange={(open) => !open && close()}
      title={created ? "Invite ready" : staffName ? `Give ${staffName} app access` : "Invite a member"}
      description={created ? `Send this link to ${email}. It expires in 7 days.` : "They'll use one login seat once they accept."}
      submitLabel={created ? undefined : "Create invite"}
      isSubmitting={invite.isPending}
      onSubmit={created ? undefined : (event) => { event.preventDefault(); if (email.trim() && role) invite.mutate(); }}
    >
      {created ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-secondary p-1.5 pl-3">
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{created.url}</span>
            <AppButton size="sm" variant="secondary" startContent={copied ? <Check size={14} /> : <Copy size={14} />} label={copied ? "Copied" : "Copy"}
              onPress={() => { void navigator.clipboard.writeText(created.url); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-border text-[13px] font-medium transition-colors hover:bg-surface-secondary">
              <WhatsappLogo size={17} weight="fill" className="text-[#25D366]" /> WhatsApp
            </a>
            <a href={`mailto:${email}?subject=${encodeURIComponent("Join our business on Rekordly")}&body=${encodeURIComponent(message)}`}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-border text-[13px] font-medium transition-colors hover:bg-surface-secondary">
              <Envelope size={17} /> Email
            </a>
          </div>
          <AppButton variant="ghost" startContent={<Plus size={14} />} label="Invite someone else" onPress={() => { setCreated(null); setEmail(""); }} />
        </div>
      ) : (
        <div className="space-y-5">
          <AppInput label="Email" type="email" isRequired placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} autoFocus={!defaultEmail} />
          {team.isPending ? <div className="h-40 animate-pulse rounded-xl bg-surface-secondary" /> : <RoleChoice roles={roles} value={role} onChange={setRoleCode} />}
          <p className="text-[12.5px] text-muted">Already on Rekordly? This business is added to their account as another workspace. Their personal records stay private.</p>
        </div>
      )}
    </FormDrawer>
  );
}

/* --------------------------------- Members ----------------------------------- */

function SeatSummary({ workspaceId, members }: { workspaceId: number; members: number }) {
  const scope = useActiveWorkspace();
  const meter = useSeatMeter(workspaceId);
  const canBuy = hasWorkspacePermission(scope, PERMISSIONS.BILLING_MANAGE_PLAN);
  if (!meter) return null;
  const full = meter.limit >= 0 && meter.consumed >= meter.limit;
  return (
    <SettingsSection
      title="Login seats"
      description="Everyone on payroll is free. Only people who can log in use a seat. The owner doesn't count."
      actions={canBuy ? <Link href="/plans"><AppButton size="sm" variant={full ? "primary" : "secondary"} label={full ? "Add seats" : "Change plan"} /></Link> : undefined}
    >
      <SettingsCard>
        <UsageMeterRow label="Seats in use" used={meter.consumed} limit={meter.limit} hint={full ? "All seats are in use. Add seats to invite more people." : `${members} ${members === 1 ? "member" : "members"} in this workspace.`} />
      </SettingsCard>
    </SettingsSection>
  );
}

export function MembersSettings({ workspaceId }: { workspaceId: number }) {
  const queryClient = useQueryClient();
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const team = useTeam(workspaceId, canManage);
  const outletsQuery = useQuery({
    queryKey: ["settings-outlets", workspaceId],
    queryFn: () => financeApi.listOutlets(workspaceId),
    enabled: canManage && scope.mode === "business",
  });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleFor, setRoleFor] = useState<WorkspaceMemberRow | null>(null);
  const [nextRole, setNextRole] = useState<string>("");
  const [removing, setRemoving] = useState<WorkspaceMemberRow | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: teamKey(workspaceId) });
  const roles = team.data?.roles ?? [];
  const outlets = outletsQuery.data ?? [];

  const outletScope = useMutation({
    mutationFn: ({ memberId, outletId }: { memberId: number; outletId: string }) =>
      financeApi.updateMemberOutletScope(workspaceId, memberId, outletId ? [Number(outletId)] : []),
    onSuccess: () => { toast.success("Outlet access updated"); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't update outlet access")),
  });
  const changeRole = useMutation({
    mutationFn: () => {
      const role = roles.find((item) => item.code === nextRole);
      return financeApi.updateMemberRole(workspaceId, roleFor!.id, role!.id);
    },
    onSuccess: () => { toast.success("Role changed"); setRoleFor(null); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't change the role")),
  });
  const remove = useMutation({
    mutationFn: (member: WorkspaceMemberRow) => financeApi.removeWorkspaceMember(workspaceId, member.id),
    onSuccess: () => { toast.success("Member removed. Their seat is free again."); setRemoving(null); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't remove the member")),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => financeApi.revokeWorkspaceInvitation(workspaceId, id),
    onSuccess: () => { toast.success("Invite cancelled"); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't cancel the invite")),
  });

  const members = team.data?.members ?? [];
  const invitations = team.data?.invitations ?? [];

  return (
    <SettingsPage
      title="Members"
      description="People who can log in to this business, and what they can see."
      actions={canManage ? <AppButton startContent={<UserPlus size={16} weight="bold" />} label="Invite member" onPress={() => setInviteOpen(true)} /> : undefined}
    >
      {!canManage ? (
        <Alert status="info" description="Only people who can manage settings can see the team." />
      ) : team.isError ? (
        <Alert status="error" description="Couldn't load the team." />
      ) : (
        <>
          <SeatSummary workspaceId={workspaceId} members={members.length} />

          <SettingsSection title={`Members${team.data ? ` · ${members.length}` : ""}`}>
            <SettingsTable<WorkspaceMemberRow>
              label="Members"
              rows={members}
              rowKey={(member) => member.id}
              isLoading={team.isPending}
              columns={[
                {
                  key: "member",
                  label: "Member",
                  render: (member) => {
                    const name = member.display_name || `User #${member.user_id}`;
                    return (
                      <span className="flex items-center gap-3">
                        <Avatar name={name} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{name}</span>
                          {member.email ? <span className="block truncate text-[12px] text-muted">{member.email}</span> : null}
                        </span>
                      </span>
                    );
                  },
                },
                { key: "role", label: "Role", render: (member) => <StatusPill tone={member.is_owner ? "accent" : "neutral"}>{member.is_owner ? "Owner" : member.role_name}</StatusPill> },
                ...(outlets.length > 0 ? [{
                  key: "outlet",
                  label: "Outlet",
                  hideOnMobile: true,
                  render: (member: WorkspaceMemberRow) => {
                    if (member.is_owner) return <span className="text-muted">All outlets</span>;
                    const scoped = member.outlet_scope?.outlet_ids?.[0] ?? member.outlet_scope?.outlet_id;
                    return (
                      <FilterDropdown label="Outlet" ariaLabel={`Outlet for ${member.display_name ?? member.user_id}`} value={scoped ? String(scoped) : "__all__"}
                        onChange={(key) => outletScope.mutate({ memberId: member.id, outletId: key === "__all__" ? "" : key })}
                        options={[{ key: "__all__", label: "All outlets" }, ...outlets.map((outlet) => ({ key: String(outlet.id), label: outlet.name }))]} />
                    );
                  },
                }] : []),
                { key: "joined", label: "Joined", hideOnMobile: true, render: (member) => <span className="text-muted">{formatDate(member.joined_at)}</span> },
                {
                  key: "actions",
                  label: "",
                  align: "right",
                  render: (member) => member.is_owner ? null : (
                    <AppRowActions ariaLabel={`Actions for ${member.display_name ?? member.user_id}`} items={[
                      { key: "role", label: "Change role", icon: <IdentificationBadge />, onClick: () => { setRoleFor(member); setNextRole(member.role_code); } },
                      { key: "remove", label: "Remove from business", icon: <UserMinus />, danger: true, onClick: () => setRemoving(member) },
                    ]} />
                  ),
                },
              ]}
            />
          </SettingsSection>

          {invitations.length > 0 ? (
            <SettingsSection title="Waiting to accept">
              <SettingsTable<WorkspaceInvitationRow>
                label="Pending invites"
                rows={invitations}
                rowKey={(invitation) => invitation.id}
                columns={[
                  { key: "email", label: "Email", render: (invitation) => <span className="font-medium">{invitation.destination_normalized}</span> },
                  { key: "role", label: "Role", render: (invitation) => <StatusPill tone="neutral">{invitation.role_name}</StatusPill> },
                  { key: "expires", label: "Expires", hideOnMobile: true, render: (invitation) => <span className="text-muted">{formatDate(invitation.expires_at)}</span> },
                  {
                    key: "actions",
                    label: "",
                    align: "right",
                    render: (invitation) => <AppButton size="sm" variant="ghost" startContent={<Trash size={14} />} label="Cancel" isDisabled={revoke.isPending} onPress={() => revoke.mutate(invitation.id)} />,
                  },
                ]}
              />
            </SettingsSection>
          ) : null}
        </>
      )}

      <InviteMemberDrawer workspaceId={workspaceId} isOpen={inviteOpen} onClose={() => setInviteOpen(false)} />

      <FormDrawer
        isOpen={roleFor !== null}
        onOpenChange={(open) => !open && setRoleFor(null)}
        title={`Change ${roleFor?.display_name ?? "member"}'s role`}
        description="They see the new access next time the page loads."
        submitLabel="Change role"
        isSubmitting={changeRole.isPending}
        onSubmit={(event) => { event.preventDefault(); if (nextRole && nextRole !== roleFor?.role_code) changeRole.mutate(); }}
      >
        <RoleChoice roles={assignableRoles(roles)} value={nextRole} onChange={setNextRole} />
      </FormDrawer>

      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.display_name ?? "this member"}?`}
        description="They lose access to this business straight away. Everything they recorded stays. Their payroll record isn't affected."
        confirmLabel="Remove"
        isLoading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </SettingsPage>
  );
}

/* ---------------------------------- Roles ------------------------------------ */

function RoleDrawer({ workspaceId, role, roles, isOpen, onClose }: { workspaceId: number; role: WorkspaceRoleRow | null; roles: WorkspaceRoleRow[]; isOpen: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isNew = role === null;
  const isOwner = role?.code === "owner";
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [picked, setPicked] = useState<string[]>(role?.permissions ?? []);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const done = (message: string) => {
    toast.success(message);
    void queryClient.invalidateQueries({ queryKey: teamKey(workspaceId) });
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      if (isNew) return financeApi.createWorkspaceRole(workspaceId, { name: name.trim(), description: description.trim() || undefined, permissions: picked });
      if (!role.is_system && (name.trim() !== role.name || description.trim() !== (role.description ?? ""))) {
        await financeApi.updateWorkspaceRole(workspaceId, role.id, { name: name.trim(), description: description.trim() });
      }
      return financeApi.updateRolePermissions(workspaceId, role.id, picked);
    },
    onSuccess: () => done(isNew ? "Role created" : "Role saved"),
    onError: (err) => toast.danger(errorText(err, "Couldn't save the role")),
  });
  const remove = useMutation({
    mutationFn: () => financeApi.deleteWorkspaceRole(workspaceId, role!.id),
    onSuccess: () => done("Role deleted"),
    onError: (err) => toast.danger(errorText(err, "Couldn't delete the role")),
  });

  const toggle = (code: string) => setPicked((current) => (current.includes(code) ? current.filter((item) => item !== code) : [...current, code]));
  const toggleGroup = (codes: string[], on: boolean) => setPicked((current) => (on ? [...new Set([...current, ...codes])] : current.filter((item) => !codes.includes(item))));

  return (
    <FormDrawer
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title={isNew ? "New role" : role.name}
      description={isOwner ? "The owner can do everything. This can't be changed." : "Choose what people with this role can see and do."}
      submitLabel={isOwner ? undefined : isNew ? "Create role" : "Save role"}
      isSubmitting={save.isPending}
      onSubmit={isOwner ? undefined : (event) => { event.preventDefault(); if (name.trim()) save.mutate(); }}
    >
      <div className="space-y-6">
        {!isOwner ? (
          <div className="grid gap-4">
            <AppInput label="Role name" isRequired placeholder="e.g. Shop attendant" value={name} onChange={(event) => setName(event.target.value)} isDisabled={role?.is_system} description={role?.is_system ? "Built-in roles keep their name." : undefined} />
            {!role?.is_system ? <AppInput label="What it's for (optional)" placeholder="Sells at the counter and takes payments" value={description} onChange={(event) => setDescription(event.target.value)} /> : null}
            {isNew && roles.length > 0 ? (
              <AppSelect label="Start from" description="Copy the access of an existing role, then adjust." placeholder="Start empty"
                options={roles.filter((item) => item.code !== "owner").map((item) => ({ key: String(item.id), label: item.name }))}
                onSelectionChange={(key) => setPicked(roles.find((item) => String(item.id) === key)?.permissions ?? [])} />
            ) : null}
          </div>
        ) : null}

        <div className="space-y-4">
          {PERMISSION_GROUPS.map((group) => {
            const codes = group.permissions.map((permission) => permission.code);
            const all = isOwner || codes.every((code) => picked.includes(code));
            return (
              <div key={group.key} className="overflow-hidden rounded-xl border border-border">
                <div className="flex items-center justify-between gap-3 bg-surface-secondary/70 px-4 py-2.5">
                  <span className="text-[13px] font-semibold">{group.label}</span>
                  {!isOwner ? (
                    <button type="button" onClick={() => toggleGroup(codes, !all)} className="cursor-pointer text-[12px] font-medium text-primary hover:underline">
                      {all ? "Clear" : "Select all"}
                    </button>
                  ) : null}
                </div>
                <div className="divide-y divide-border">
                  {group.permissions.map((permission) => (
                    <label key={permission.code} className={`flex items-center gap-3 px-4 py-2.5 text-[13.5px] ${isOwner ? "" : "cursor-pointer hover:bg-surface-secondary/50"}`}>
                      <input type="checkbox" checked={isOwner || picked.includes(permission.code)} disabled={isOwner} onChange={() => toggle(permission.code)} className="size-4 shrink-0 accent-[var(--primary)]" />
                      {permission.label}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {!isNew && !role.is_system ? (
          <div className="border-t border-border pt-4">
            <AppButton variant="ghost" startContent={<Trash size={15} />} label="Delete role" isDisabled={(role.member_count ?? 0) > 0} onPress={() => setConfirmDelete(true)} />
            {(role.member_count ?? 0) > 0 ? <p className="mt-1 text-[12px] text-muted">Move its members to another role first.</p> : null}
          </div>
        ) : null}
      </div>
      <ConfirmDialog isOpen={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${role?.name ?? "role"}?`} description="This can't be undone." confirmLabel="Delete" isLoading={remove.isPending} onConfirm={() => remove.mutate()} />
    </FormDrawer>
  );
}

export function RolesSettings({ workspaceId }: { workspaceId: number }) {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const team = useTeam(workspaceId, canManage);
  const [editing, setEditing] = useState<{ role: WorkspaceRoleRow | null; key: number } | null>(null);
  const roles = team.data?.roles ?? [];
  const members = team.data?.members ?? [];
  const countFor = (role: WorkspaceRoleRow) => role.member_count ?? members.filter((member) => member.role_id === role.id).length;

  return (
    <SettingsPage
      title="Roles & access"
      description="A role is a set of access. Give each member one role."
      actions={canManage ? <AppButton startContent={<Plus size={16} weight="bold" />} label="New role" onPress={() => setEditing({ role: null, key: Date.now() })} /> : undefined}
    >
      {!canManage ? (
        <Alert status="info" description="Only people who can manage settings can change roles." />
      ) : team.isError ? (
        <Alert status="error" description="Couldn't load roles." />
      ) : (
        <SettingsTable<WorkspaceRoleRow>
          label="Roles"
          rows={roles}
          rowKey={(role) => role.id}
          isLoading={team.isPending}
          onRowClick={(role) => setEditing({ role: { ...role, member_count: countFor(role) }, key: role.id })}
          columns={[
            {
              key: "role",
              label: "Role",
              render: (role) => (
                <span className="block min-w-0">
                  <span className="flex items-center gap-2 font-medium">{role.name}{role.is_system ? <span className="text-[11px] font-normal text-muted">Built-in</span> : null}</span>
                  <span className="block max-w-[320px] truncate text-[12px] text-muted">{role.description || accessAreas(role.permissions) || "No access yet"}</span>
                </span>
              ),
            },
            { key: "access", label: "Access", render: (role) => <span className="whitespace-nowrap text-muted">{accessSummary(role.code, role.permissions)}</span> },
            { key: "members", label: "Members", hideOnMobile: true, render: (role) => <span className="tabular">{countFor(role)}</span> },
            { key: "open", label: "", align: "right", render: () => <CaretRight size={14} className="ml-auto text-muted" aria-hidden="true" /> },
          ]}
        />
      )}
      {editing ? (
        <RoleDrawer key={editing.key} workspaceId={workspaceId} role={editing.role} roles={roles} isOpen onClose={() => setEditing(null)} />
      ) : null}
    </SettingsPage>
  );
}
