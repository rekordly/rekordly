"use client";

// Team settings: Members (who can log in, with seats) and Roles & access.
//
// Roles are made by the business. A new business has none besides the owner:
// the owner creates roles (optionally starting from a template such as
// Cashier), ticks what each can do, then gives every member one role.
// Staff on payroll are free; only people who can log in use a seat.
// Every edit and confirmation is a drawer, never a modal.

import { CaretRight, Check, Copy, Envelope, Eye, IdentificationBadge, Plus, Trash, UserMinus, UserPlus, UsersThree, WhatsappLogo } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { AppSelect } from "@/components/ui/app-select";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { FormDrawer } from "@/components/ui/form-drawer";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { SettingsPage, SettingsPanel, UsageMeterRow } from "@/components/ui/settings";
import { getInitials } from "@/components/ui/user-avatar";
import { billingApi, billingKeys } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import { financeApi } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { PERMISSION_GROUPS, ROLE_TEMPLATES, accessAreas, accessSummary } from "@/lib/role-permissions";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { WorkspaceInvitationRow, WorkspaceMemberRow, WorkspaceRoleRow } from "@/types/finance";

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
export const teamKey = (workspaceId: number) => ["settings-team", workspaceId] as const;

export function useTeam(workspaceId: number, enabled = true) {
  return useQuery({ queryKey: teamKey(workspaceId), queryFn: () => financeApi.getWorkspaceTeam(workspaceId), enabled });
}

/**
 * The roles this business uses: the ones it created, plus any older built-in
 * role that someone still has. Owner is never listed: it isn't assignable.
 */
function businessRoles(roles: WorkspaceRoleRow[], members: WorkspaceMemberRow[], invitations: WorkspaceInvitationRow[]) {
  return roles.filter((role) => role.code !== "owner"
    && (!role.is_system || (role.member_count ?? 0) > 0 || members.some((member) => member.role_id === role.id) || invitations.some((invitation) => invitation.role_code === role.code)));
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

function Avatar({ name }: { name: string }) {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-secondary text-[12px] font-bold" aria-hidden="true">
      {getInitials(name) || "?"}
    </span>
  );
}

/** Pick one role: a short list showing what each role covers. */
function RoleChoice({ roles, value, onChange }: { roles: WorkspaceRoleRow[]; value: string; onChange: (code: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-medium">Role</legend>
      <div className="space-y-2">
        {roles.map((role) => {
          const selected = role.code === value;
          return (
            <label key={role.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors ${selected ? "border-primary bg-primary-soft/50" : "border-border hover:bg-surface-secondary"}`}>
              <input type="radio" name="role" value={role.code} checked={selected} onChange={() => onChange(role.code)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold">{role.name}</span>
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
  const roles = businessRoles(team.data?.roles ?? [], team.data?.members ?? [], team.data?.invitations ?? []);
  const [email, setEmail] = useState(defaultEmail);
  const [roleCode, setRoleCode] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; roleName: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const role = roleCode ?? roles[0]?.code ?? "";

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
  const noRoles = !team.isPending && roles.length === 0;

  return (
    <FormDrawer
      isOpen={isOpen}
      onOpenChange={(open) => !open && close()}
      title={created ? "Invite ready" : staffName ? `Give ${staffName} app access` : "Invite a member"}
      description={created ? `Send this link to ${email}. It expires in 7 days.` : undefined}
      submitLabel={created || noRoles ? undefined : "Create invite"}
      isSubmitting={invite.isPending}
      onSubmit={created || noRoles ? undefined : (event) => { event.preventDefault(); if (email.trim() && role) invite.mutate(); }}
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
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border text-[13px] font-semibold transition-colors hover:bg-surface-secondary">
              <WhatsappLogo size={18} weight="fill" className="text-[#25D366]" /> WhatsApp
            </a>
            <a href={`mailto:${email}?subject=${encodeURIComponent("Join our business on Rekordly")}&body=${encodeURIComponent(message)}`}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border text-[13px] font-semibold transition-colors hover:bg-surface-secondary">
              <Envelope size={18} /> Email
            </a>
          </div>
          <AppButton variant="ghost" startContent={<Plus size={14} />} label="Invite someone else" onPress={() => { setCreated(null); setEmail(""); }} />
        </div>
      ) : noRoles ? (
        <EmptyState icon={IdentificationBadge} title="Create a role first" description="Every member needs a role that says what they can do."
          action={<Link href="/settings/roles" onClick={close}><AppButton startContent={<Plus size={15} />} label="Create a role" /></Link>} />
      ) : (
        <div className="space-y-5">
          <AppInput label="Email" type="email" isRequired placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} autoFocus={!defaultEmail} />
          {team.isPending ? <div className="h-40 animate-pulse rounded-xl bg-surface-secondary" /> : <RoleChoice roles={roles} value={role} onChange={setRoleCode} />}
          <p className="text-[12.5px] text-muted">Already on Rekordly? This business is added to their account. Their own records stay private.</p>
        </div>
      )}
    </FormDrawer>
  );
}

/* --------------------------------- Members ----------------------------------- */

export function MembersSettings({ workspaceId }: { workspaceId: number }) {
  const queryClient = useQueryClient();
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const canBuy = hasWorkspacePermission(scope, PERMISSIONS.BILLING_MANAGE_PLAN);
  const team = useTeam(workspaceId, canManage);
  const seats = useSeatMeter(workspaceId);
  const outletsQuery = useQuery({
    queryKey: ["settings-outlets", workspaceId],
    queryFn: () => financeApi.listOutlets(workspaceId),
    enabled: canManage && scope.mode === "business",
  });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleFor, setRoleFor] = useState<WorkspaceMemberRow | null>(null);
  const [nextRole, setNextRole] = useState("");
  const [removing, setRemoving] = useState<WorkspaceMemberRow | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: teamKey(workspaceId) });
  const members = team.data?.members ?? [];
  const invitations = team.data?.invitations ?? [];
  const roles = businessRoles(team.data?.roles ?? [], members, invitations);
  const outlets = outletsQuery.data ?? [];

  const outletScope = useMutation({
    mutationFn: ({ memberId, outletId }: { memberId: number; outletId: string }) =>
      financeApi.updateMemberOutletScope(workspaceId, memberId, outletId ? [Number(outletId)] : []),
    onSuccess: () => { toast.success("Outlet access updated"); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't update outlet access")),
  });
  const changeRole = useMutation({
    mutationFn: () => financeApi.updateMemberRole(workspaceId, roleFor!.id, roles.find((role) => role.code === nextRole)!.id),
    onSuccess: () => { toast.success("Role changed"); setRoleFor(null); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't change the role")),
  });
  const remove = useMutation({
    mutationFn: (member: WorkspaceMemberRow) => financeApi.removeWorkspaceMember(workspaceId, member.id),
    onSuccess: () => { toast.success("Removed. Their seat is free again."); setRemoving(null); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't remove the member")),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => financeApi.revokeWorkspaceInvitation(workspaceId, id),
    onSuccess: () => { toast.success("Invite cancelled"); void refresh(); },
    onError: (err) => toast.danger(errorText(err, "Couldn't cancel the invite")),
  });

  const seatsFull = Boolean(seats && seats.limit >= 0 && seats.consumed >= seats.limit);
  const nameOf = (member: WorkspaceMemberRow) => member.display_name || `User #${member.user_id}`;
  const rowActions = (member: WorkspaceMemberRow) => member.is_owner ? null : (
    <AppRowActions ariaLabel={`Actions for ${nameOf(member)}`} items={[
      { key: "role", label: "Change role", icon: <IdentificationBadge />, onClick: () => { setRoleFor(member); setNextRole(member.role_code); } },
      { key: "remove", label: "Remove", icon: <UserMinus />, danger: true, onClick: () => setRemoving(member) },
    ]} />
  );

  return (
    <SettingsPage
      title="Members"
      description="People who can log in to this business."
      actions={canManage ? <AppButton startContent={<UserPlus size={16} weight="bold" />} label="Invite member" onPress={() => setInviteOpen(true)} /> : undefined}
    >
      {!canManage ? (
        <Alert status="info" description="Only people who can manage settings can see the team." />
      ) : (
        <>
          {seats ? (
            <SettingsPanel
              icon={UsersThree}
              title="Login seats"
              action={canBuy ? <Link href="/plans"><AppButton size="sm" variant={seatsFull ? "primary" : "secondary"} label={seatsFull ? "Add seats" : "Change plan"} /></Link> : undefined}
            >
              <UsageMeterRow label="Seats in use" used={seats.consumed} limit={seats.limit}
                hint={seatsFull ? "All seats are in use." : "Staff on payroll are free. Only people who log in use a seat."} />
            </SettingsPanel>
          ) : null}

          <DataView<WorkspaceMemberRow>
            title="Members"
            heading={`Members${team.data ? ` · ${members.length}` : ""}`}
            embedded
            selectable={false}
            rows={members}
            rowKey={(member) => member.id}
            isLoading={team.isPending}
            isError={team.isError}
            searchPlaceholder="Search members"
            getSearchText={(member) => `${nameOf(member)} ${member.email ?? ""} ${member.role_name}`}
            empty={<EmptyState icon={UsersThree} title="Only you so far" description="Invite someone to work with you." />}
            columns={[
              {
                key: "member",
                label: "Member",
                render: (member) => (
                  <span className="flex items-center gap-3">
                    <Avatar name={nameOf(member)} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{nameOf(member)}</span>
                      {member.email ? <span className="block truncate text-[12px] text-muted">{member.email}</span> : null}
                    </span>
                  </span>
                ),
              },
              { key: "role", label: "Role", render: (member) => <StatusPill tone={member.is_owner ? "accent" : "neutral"}>{member.is_owner ? "Owner" : member.role_name}</StatusPill> },
              ...(outlets.length > 0 ? [{
                key: "outlet",
                label: "Outlet",
                render: (member: WorkspaceMemberRow) => {
                  if (member.is_owner) return <span className="text-muted">All outlets</span>;
                  const scoped = member.outlet_scope?.outlet_ids?.[0] ?? member.outlet_scope?.outlet_id;
                  return (
                    <FilterDropdown label="Outlet" ariaLabel={`Outlet for ${nameOf(member)}`} value={scoped ? String(scoped) : "__all__"}
                      onChange={(key) => outletScope.mutate({ memberId: member.id, outletId: key === "__all__" ? "" : key })}
                      options={[{ key: "__all__", label: "All" }, ...outlets.map((outlet) => ({ key: String(outlet.id), label: outlet.name }))]} />
                  );
                },
              }] : []),
              { key: "joined", label: "Joined", render: (member) => <span className="text-muted">{formatDate(member.joined_at)}</span> },
              { key: "actions", label: "", align: "right", render: rowActions },
            ]}
            renderCard={(member) => (
              <RecordCard icon={<Avatar name={nameOf(member)} />} reference={member.email ?? `Joined ${formatDate(member.joined_at)}`} title={nameOf(member)}
                amount={member.is_owner ? "Owner" : member.role_name} actions={rowActions(member)} />
            )}
          />

          {invitations.length > 0 ? (
            <DataView<WorkspaceInvitationRow>
              title="Waiting to accept"
              heading="Waiting to accept"
              embedded
              selectable={false}
              rows={invitations}
              rowKey={(invitation) => invitation.id}
              empty={null}
              columns={[
                { key: "email", label: "Email", render: (invitation) => <span className="font-semibold">{invitation.destination_normalized}</span> },
                { key: "role", label: "Role", render: (invitation) => <StatusPill tone="neutral">{invitation.role_name}</StatusPill> },
                { key: "expires", label: "Expires", render: (invitation) => <span className="text-muted">{formatDate(invitation.expires_at)}</span> },
                { key: "actions", label: "", align: "right", render: (invitation) => <AppButton size="sm" variant="ghost" startContent={<Trash size={14} />} label="Cancel" isDisabled={revoke.isPending} onPress={() => revoke.mutate(invitation.id)} /> },
              ]}
              renderCard={(invitation) => (
                <RecordCard icon={<Envelope size={18} />} reference={`Expires ${formatDate(invitation.expires_at)}`} title={invitation.destination_normalized} amount={invitation.role_name}
                  actions={<AppButton size="sm" variant="ghost" label="Cancel" onPress={() => revoke.mutate(invitation.id)} />} />
              )}
            />
          ) : null}
        </>
      )}

      <InviteMemberDrawer workspaceId={workspaceId} isOpen={inviteOpen} onClose={() => setInviteOpen(false)} />

      <FormDrawer
        isOpen={roleFor !== null}
        onOpenChange={(open) => !open && setRoleFor(null)}
        title={`Change ${roleFor ? nameOf(roleFor) : "member"}'s role`}
        submitLabel="Change role"
        isSubmitting={changeRole.isPending}
        onSubmit={(event) => { event.preventDefault(); if (nextRole && nextRole !== roleFor?.role_code) changeRole.mutate(); }}
      >
        <RoleChoice roles={roles} value={nextRole} onChange={setNextRole} />
      </FormDrawer>

      <FormDrawer
        isOpen={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing ? nameOf(removing) : "member"}?`}
        submitLabel="Remove"
        isSubmitting={remove.isPending}
        onSubmit={(event) => { event.preventDefault(); if (removing) remove.mutate(removing); }}
      >
        <Alert status="warning" description="They lose access straight away. Everything they recorded stays, and their payroll record isn't touched." />
      </FormDrawer>
    </SettingsPage>
  );
}

/* ---------------------------------- Roles ------------------------------------ */

function RoleDrawer({ workspaceId, role, roles, onClose }: { workspaceId: number; role: WorkspaceRoleRow | null; roles: WorkspaceRoleRow[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isNew = role === null;
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [picked, setPicked] = useState<string[]>(role?.permissions ?? []);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const members = role?.member_count ?? 0;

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
  const startFrom = (key: string) => {
    const template = ROLE_TEMPLATES.find((item) => `tpl:${item.key}` === key);
    if (template) {
      setPicked(template.permissions);
      if (!name.trim()) setName(template.name);
      if (!description.trim()) setDescription(template.description);
      return;
    }
    setPicked(roles.find((item) => `role:${item.id}` === key)?.permissions ?? []);
  };

  if (confirmingDelete && role) {
    return (
      <FormDrawer isOpen onOpenChange={(open) => !open && setConfirmingDelete(false)} title={`Delete ${role.name}?`} submitLabel="Delete role"
        isSubmitting={remove.isPending} onSubmit={(event) => { event.preventDefault(); remove.mutate(); }}>
        <Alert status="warning" description="This can't be undone." />
      </FormDrawer>
    );
  }

  return (
    <FormDrawer
      isOpen
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title={isNew ? "New role" : role.name}
      submitLabel={isNew ? "Create role" : "Save"}
      isSubmitting={save.isPending}
      onSubmit={(event) => { event.preventDefault(); if (name.trim()) save.mutate(); }}
    >
      <div className="space-y-6">
        <div className="space-y-4">
          {isNew ? (
            <AppSelect label="Start from" placeholder="Nothing ticked"
              options={[
                ...ROLE_TEMPLATES.map((template) => ({ key: `tpl:${template.key}`, label: `${template.name} (template)` })),
                ...roles.map((item) => ({ key: `role:${item.id}`, label: `Copy ${item.name}` })),
              ]}
              onSelectionChange={startFrom} />
          ) : null}
          <AppInput label="Role name" isRequired placeholder="e.g. Shop attendant" value={name} onChange={(event) => setName(event.target.value)} isDisabled={role?.is_system} />
          {!role?.is_system ? <AppInput label="What it's for" placeholder="e.g. Sells at the counter and takes payments" value={description} onChange={(event) => setDescription(event.target.value)} /> : null}
        </div>

        <div className="space-y-3">
          <p className="text-[13px] font-medium">What they can do</p>
          {PERMISSION_GROUPS.map((group) => {
            const codes = group.permissions.map((permission) => permission.code);
            const all = codes.every((code) => picked.includes(code));
            return (
              <div key={group.key} className="overflow-hidden rounded-xl border border-border">
                <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-secondary px-4 py-2.5">
                  <span className="text-[13px] font-semibold">{group.label}</span>
                  <button type="button" onClick={() => toggleGroup(codes, !all)} className="cursor-pointer text-[12px] font-semibold text-primary hover:underline">
                    {all ? "Clear" : "Select all"}
                  </button>
                </div>
                <div className="divide-y divide-separator">
                  {group.permissions.map((permission) => (
                    <label key={permission.code} className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-[13.5px] hover:bg-surface-secondary/60">
                      <input type="checkbox" checked={picked.includes(permission.code)} onChange={() => toggle(permission.code)} className="size-4 shrink-0 accent-[var(--primary)]" />
                      {permission.label}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {!isNew && !role.is_system ? (
          <div className="border-t border-separator pt-4">
            <AppButton variant="ghost" startContent={<Trash size={15} />} label="Delete role" isDisabled={members > 0} onPress={() => setConfirmingDelete(true)} />
            {members > 0 ? <p className="mt-1 text-[12px] text-muted">Give its {members} {members === 1 ? "member" : "members"} another role first.</p> : null}
          </div>
        ) : null}
      </div>
    </FormDrawer>
  );
}

export function RolesSettings({ workspaceId }: { workspaceId: number }) {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);
  const team = useTeam(workspaceId, canManage);
  const [editing, setEditing] = useState<{ role: WorkspaceRoleRow | null; key: number } | null>(null);
  const members = team.data?.members ?? [];
  const roles = businessRoles(team.data?.roles ?? [], members, team.data?.invitations ?? []);
  const countFor = (role: WorkspaceRoleRow) => role.member_count ?? members.filter((member) => member.role_id === role.id).length;
  const open = (role: WorkspaceRoleRow | null) => setEditing({ role: role ? { ...role, member_count: countFor(role) } : null, key: role?.id ?? Date.now() });

  return (
    <SettingsPage
      title="Roles & access"
      description="Create a role for each kind of job, then give each member one."
      actions={canManage ? <AppButton startContent={<Plus size={16} weight="bold" />} label="New role" onPress={() => open(null)} /> : undefined}
    >
      {!canManage ? (
        <Alert status="info" description="Only people who can manage settings can change roles." />
      ) : (
        <DataView<WorkspaceRoleRow>
          title="Roles"
          heading="Roles"
          embedded
          selectable={false}
          rows={roles}
          rowKey={(role) => role.id}
          isLoading={team.isPending}
          isError={team.isError}
          onRowClick={(role) => open(role)}
          empty={
            <EmptyState icon={IdentificationBadge} title="No roles yet" description="Start from a template like Cashier or Accountant, or tick your own."
              action={<AppButton startContent={<Plus size={15} />} label="New role" onPress={() => open(null)} />} />
          }
          columns={[
            {
              key: "role",
              label: "Role",
              render: (role) => (
                <span className="block min-w-0">
                  <span className="block font-semibold">{role.name}</span>
                  <span className="block max-w-[340px] truncate text-[12px] text-muted">{role.description || accessAreas(role.permissions) || "No access yet"}</span>
                </span>
              ),
            },
            { key: "access", label: "Access", render: (role) => <span className="whitespace-nowrap">{accessSummary(role.code, role.permissions)}</span> },
            { key: "members", label: "Members", align: "right", render: (role) => <span className="tabular">{countFor(role)}</span> },
            {
              key: "open",
              label: "",
              align: "right",
              render: (role) => (
                <AppRowActions ariaLabel={`Actions for ${role.name}`} items={[{ key: "view", label: "View role", icon: <Eye />, onClick: () => open(role) }]} />
              ),
            },
          ]}
          renderCard={(role) => (
            <RecordCard icon={<IdentificationBadge size={18} />} reference={`${countFor(role)} ${countFor(role) === 1 ? "member" : "members"}`} title={role.name}
              amount={accessSummary(role.code, role.permissions)} onView={() => open(role)} />
          )}
        />
      )}
      <p className="flex items-center gap-1.5 text-[12.5px] text-muted"><CaretRight size={12} aria-hidden="true" />The owner always has full access and isn&apos;t listed here.</p>
      {editing ? <RoleDrawer key={editing.key} workspaceId={workspaceId} role={editing.role} roles={roles} onClose={() => setEditing(null)} /> : null}
    </SettingsPage>
  );
}
