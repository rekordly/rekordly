"use client";

// Admin → Users & Accounts: search people, see their plan, and disable or
// re-enable an account (a reason is required and saved to the audit log).

import { LockSimple, LockSimpleOpen, ShieldCheck, UsersThree } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { formatDate } from "@/lib/format";
import { adminApi, adminKeys, type AdminUser, type UserStatusFilter } from "@/lib/admin-ops";

import { errorText, LoadError, ReasonSheet, StatusBadge } from "./admin-ui";

const PAGE = 50;
const STATUS_OPTIONS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "disabled", label: "Disabled" },
] as const;

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [status, setStatus] = useState<UserStatusFilter>("all");
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<AdminUser | null>(null);

  const users = useQuery({
    queryKey: adminKeys.users(q, status, offset),
    queryFn: () => adminApi.listUsers({ q, status, limit: PAGE, offset }),
    placeholderData: keepPreviousData,
  });
  const total = users.data?.total ?? 0;

  const toggle = useMutation({
    mutationFn: ({ user, reason }: { user: AdminUser; reason: string }) => (user.disabled_at ? adminApi.enableUser(user.id, reason) : adminApi.disableUser(user.id, reason)),
    onSuccess: (_, { user }) => {
      toast.success(user.disabled_at ? `${user.display_name || "Account"} can sign in again` : `${user.display_name || "Account"} is disabled and signed out everywhere`);
      setTarget(null);
      void queryClient.invalidateQueries({ queryKey: adminKeys.all() });
    },
    onError: (err) => toast.danger(errorText(err, "Couldn't change that account")),
  });

  const disabling = target ? !target.disabled_at : false;

  return (
    <Page>
      <PageHeader title="Users & Accounts" description={users.data ? `${total.toLocaleString()} people` : undefined} />
      {users.isError ? <LoadError error={users.error} onRetry={() => void users.refetch()} /> : null}

      <DataView<AdminUser>
        title="Users"
        selectable={false}
        rows={users.data?.users ?? []}
        rowKey={(row) => row.id}
        isLoading={users.isPending}
        searchPlaceholder="Search name, email or phone"
        filters={<FilterDropdown label="Status" options={STATUS_OPTIONS} value={status} onChange={(value) => { setStatus(value); setOffset(0); }} />}
        server={{
          search,
          onSearchChange: (value) => { setSearch(value); setOffset(0); },
          page: Math.floor(offset / PAGE) + 1,
          hasPrevious: offset > 0,
          hasNext: offset + PAGE < total,
          onPrevious: () => setOffset((value) => Math.max(0, value - PAGE)),
          onNext: () => setOffset((value) => value + PAGE),
          isChanging: users.isPlaceholderData || q !== search.trim(),
        }}
        empty={<EmptyState icon={UsersThree} title="No users found" description="Try another search or status." />}
        columns={[
          {
            key: "name",
            label: "Person",
            render: (row) => (
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate font-medium">
                  {row.display_name || "Unnamed"}
                  {row.is_platform_admin ? <ShieldCheck size={14} className="text-primary" aria-label="Platform admin" /> : null}
                </p>
                <p className="truncate text-[12px] text-muted">{row.email ?? row.whatsapp_phone ?? "No contact"}</p>
              </div>
            ),
          },
          { key: "plan", label: "Plan", render: (row) => (row.plan_code ? <span className="capitalize">{row.plan_code}</span> : <span className="text-muted">Free</span>) },
          { key: "sub", label: "Subscription", render: (row) => <StatusBadge status={row.subscription_status} /> },
          { key: "ws", label: "Spaces", align: "right", render: (row) => row.workspace_count.toLocaleString() },
          { key: "joined", label: "Joined", render: (row) => formatDate(row.created_at) },
          { key: "status", label: "Status", render: (row) => (row.disabled_at ? <StatusPill tone="danger" dot>Disabled</StatusPill> : <StatusPill tone="success" dot>Active</StatusPill>) },
          {
            key: "actions",
            label: "",
            align: "right",
            render: (row) =>
              row.is_platform_admin ? null : row.disabled_at ? (
                <AppButton size="sm" variant="secondary" startContent={<LockSimpleOpen size={14} />} label="Enable" onPress={() => setTarget(row)} />
              ) : (
                <AppButton size="sm" variant="ghost" startContent={<LockSimple size={14} />} label="Disable" onPress={() => setTarget(row)} />
              ),
          },
        ]}
      />

      <ReasonSheet
        key={target?.id ?? "none"}
        isOpen={Boolean(target)}
        onClose={() => setTarget(null)}
        title={disabling ? "Disable account" : "Enable account"}
        description={target ? `${target.display_name || "This person"} · ${target.email ?? target.whatsapp_phone ?? `user #${target.id}`}` : undefined}
        confirmLabel={disabling ? "Disable account" : "Enable account"}
        danger={disabling}
        isPending={toggle.isPending}
        onConfirm={(reason) => target && toggle.mutate({ user: target, reason })}
      >
        <p className="text-[13.5px] text-muted">
          {disabling
            ? "They are signed out of every device straight away and can't sign in until an admin enables the account. Their data is kept."
            : "They will be able to sign in again with their usual method."}
        </p>
        {target?.disabled_reason ? <p className="rounded-lg bg-surface-secondary p-3 text-[13px]">Disabled because: {target.disabled_reason}</p> : null}
      </ReasonSheet>
    </Page>
  );
}
