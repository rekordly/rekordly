"use client";

import { Bank, HandCoins, Plus, UserMinus, UsersFour } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { PermissionGuard, usePermission } from "@/components/auth/can";
import { KpiCard } from "@/components/ui/cards";
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { formatMinorAmount } from "@/lib/money";
import { peopleApi, peopleKeys, type StaffMember } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function StaffContent({ workspaceId }: { workspaceId: number }) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState<StaffMember | null>(null);

  const staffQuery = useQuery({
    queryKey: peopleKeys.staff(workspaceId),
    queryFn: () => peopleApi.listStaff(workspaceId),
  });

  const leaveAction = useMutation({
    mutationFn: (staffId: number) => peopleApi.markStaffLeft(workspaceId, staffId, today()),
    onSuccess: () => {
      toast.success("Marked as left");
      setLeaving(null);
      void queryClient.invalidateQueries({ queryKey: peopleKeys.staff(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const rowActions = (row: StaffMember) => (
    <AppRowActions
      ariaLabel="Staff actions"
      items={[
        {
          key: "leave",
          label: "Mark as left",
          icon: <UserMinus size={16} />,
          danger: true,
          disabled: row.status === "left",
          onClick: () => setLeaving(row),
        },
      ]}
    />
  );

  const activeStaff = (staffQuery.data ?? []).filter((row) => row.status === "active");

  return (
    <Page>
      <PageHeader
        title="Staff"
        description="Your team, their base pay, and bank details for running payroll."
        actions={canWrite && <AppButton startContent={<Plus weight="bold" />} label="Add staff" onPress={() => router.push("/people/staff/new")} />}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={UsersFour} label="Active staff" loading={staffQuery.isPending}
          value={staffQuery.data?.filter((row) => row.status === "active").length.toString() ?? "—"} />
        <KpiCard icon={UsersFour} label="Staff on record" loading={staffQuery.isPending}
          value={staffQuery.data?.length.toString() ?? "—"} />
        <KpiCard icon={HandCoins} label="Monthly base pay" loading={staffQuery.isPending}
          value={formatMinorAmount(sumMinor(activeStaff.filter((row) => row.pay_type === "monthly").map((row) => row.base_pay_minor)), activeStaff[0]?.currency ?? "NGN", activeStaff[0]?.currency_exponent || 2)}
          hint="Active monthly staff" />
        <KpiCard icon={Bank} label="Missing bank details" loading={staffQuery.isPending}
          value={String(activeStaff.filter((row) => !row.bank_account_number_masked).length)}
          hint="Add them before payday" />
      </KpiRow>

      <DataView<StaffMember>
        title="Staff"
        rows={staffQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={staffQuery.isPending}
        isError={staffQuery.isError}
        searchPlaceholder="Search name or role"
        getSearchText={(row) => `${row.full_name} ${row.role} ${row.phone ?? ""}`}
        empty={
          <EmptyState
            icon={UsersFour}
            title="No staff added yet"
            description="Add your staff once and Rekordly pre-fills every pay run for you."
            action={canWrite ? <AppButton startContent={<Plus weight="bold" />} label="Add staff" onPress={() => router.push("/people/staff/new")} /> : undefined}
          />
        }
        columns={[
          { key: "name", label: "Name", render: (row) => <span className="font-semibold text-foreground">{row.full_name}</span> },
          { key: "role", label: "Role", render: (row) => row.role || "—" },
          { key: "pay_type", label: "Pay cycle", render: (row) => <span className="capitalize">{row.pay_type}</span> },
          {
            key: "base_pay",
            label: "Base pay",
            align: "right",
            render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.base_pay_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          {
            key: "bank",
            label: "Bank",
            render: (row) => (row.bank_name ? `${row.bank_name} ${row.bank_account_number_masked ?? ""}` : "—"),
          },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "actions", label: "", align: "right", render: rowActions },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<UsersFour size={18} aria-hidden="true" />}
            iconClassName="bg-primary-soft text-primary"
            reference={row.role || row.pay_type}
            title={row.full_name}
            amount={formatMinorAmount(row.base_pay_minor, row.currency, row.currency_exponent || 2)}
            status={<StatusBadge status={row.status} />}
            meta={[
              { label: "Cycle", value: row.pay_type },
              { label: "Bank", value: row.bank_name ? `${row.bank_name} ${row.bank_account_number_masked ?? ""}` : "Not set" },
            ]}
            actions={rowActions(row)}
          />
        )}
      />



      <ConfirmDialog
        isOpen={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title="Mark staff member as left?"
        description={leaving ? `${leaving.full_name} will stay in past pay runs but won't appear in new ones.` : ""}
        confirmLabel="Mark as left"
        isLoading={leaveAction.isPending}
        onConfirm={() => leaving && leaveAction.mutate(leaving.id)}
      />
    </Page>
  );
}

export function StaffPage() {
  return (
    <WorkspaceGate businessOnly>
      {(workspace) => <StaffContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}
    </WorkspaceGate>
  );
}

function NewRecord({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requestKey = useRef(createIdempotencyKey());
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("");
  const [phone, setPhone] = useState("");
  const [payType, setPayType] = useState<"monthly" | "weekly" | "daily">("monthly");
  const [basePay, setBasePay] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [startDate, setStartDate] = useState(today());

  const createAction = useMutation({
    mutationFn: () =>
      peopleApi.createStaff(
        workspaceId,
        {
          full_name: fullName.trim(),
          role: role.trim(),
          phone: phone.trim() || undefined,
          pay_type: payType,
          base_pay: basePay.trim() || "0",
          currency,
          bank_name: bankName.trim() || undefined,
          bank_account_number: bankAccountNumber.trim() || undefined,
          bank_account_name: bankAccountName.trim() || undefined,
          start_date: startDate || undefined,
        },
        requestKey.current,
      ),
    onSuccess: () => {
      toast.success("Staff member added");
      router.push("/people/staff");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.staff(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  return (
    <RecordFormFlow title="Add staff member" back={{ href: "/people/staff", label: "Staff" }}
      aside={<SummaryPanel rows={[{ label: "Staff member", value: fullName || "—" }]}
        total={{ label: "Base pay", value: basePay ? `${currency} ${basePay}` : "—" }} />}
      pending={createAction.isPending} submitLabel="Add staff" onCancel={() => router.push("/people/staff")}
      onSubmit={() => createAction.mutate()}
      steps={[
        { label: "Staff details", validate: () => {
          if (fullName.trim()) return true;
          toast.danger("Enter the person's name");
          return false;
        }, fields: <>
          <AppInput label="Full name" isRequired autoFocus placeholder="e.g. Ada Okafor" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppInput label="Role" placeholder="e.g. Sales assistant, Tailor" value={role} onChange={(e) => setRole(e.target.value)} />
            <AppInput label="Phone" type="tel" placeholder="Optional" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </> },
        { label: "Pay and bank details", fields: <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <AppSelect
              label="Pay cycle"
              options={[
                { key: "monthly", label: "Monthly" },
                { key: "weekly", label: "Weekly" },
                { key: "daily", label: "Daily" },
              ]}
              selectedKey={payType}
              onSelectionChange={(key) => setPayType(key as "monthly" | "weekly" | "daily")}
            />
            <MoneyInput label="Base pay" currency={currency} value={basePay} onValueChange={setBasePay} placeholder="0.00" />
          </div>
          <AppInput label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <div className="space-y-3 border-t border-border/50 pt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Bank details (optional)</p>
            <AppInput label="Bank name" placeholder="e.g. GTBank, OPay" value={bankName} onChange={(e) => setBankName(e.target.value)} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AppInput label="Account number" placeholder="10 digits" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
              <AppInput label="Account name" placeholder="Name on account" value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} />
            </div>
          </div>
        </> },
      ]}
    />
  );
}

export function StaffNewPage() {
  return <WorkspaceGate businessOnly>{(workspace) => (
    <PermissionGuard permission="money.create"><NewRecord key={workspace.workspaceId} {...workspace} /></PermissionGuard>
  )}</WorkspaceGate>;
}
