"use client";

import { Plus, UserMinus, UsersFour } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { formatMinorAmount } from "@/lib/money";
import { peopleApi, peopleKeys, type StaffMember } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function StaffContent({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [leaving, setLeaving] = useState<StaffMember | null>(null);

  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("");
  const [phone, setPhone] = useState("");
  const [payType, setPayType] = useState<"monthly" | "weekly" | "daily">("monthly");
  const [basePay, setBasePay] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [startDate, setStartDate] = useState(today());

  const staffQuery = useQuery({
    queryKey: peopleKeys.staff(workspaceId),
    queryFn: () => peopleApi.listStaff(workspaceId),
  });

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
        createIdempotencyKey(),
      ),
    onSuccess: () => {
      toast.success("Staff member added");
      setDrawerOpen(false);
      setFullName("");
      setRole("");
      setPhone("");
      setBasePay("");
      setBankName("");
      setBankAccountNumber("");
      setBankAccountName("");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.staff(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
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

  return (
    <Page>
      <PageHeader
        title="Staff"
        description="Your team, their base pay, and bank details for running payroll."
        actions={<AppButton startContent={<Plus weight="bold" />} label="Add staff" onPress={() => setDrawerOpen(true)} />}
      />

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
            action={<AppButton startContent={<Plus weight="bold" />} label="Add staff" onPress={() => setDrawerOpen(true)} />}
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

      <FormDrawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Add staff member"
        description="Save their base pay so monthly or weekly payroll takes seconds."
        submitLabel="Add staff"
        isSubmitting={createAction.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          if (!fullName.trim()) return toast.danger("Enter the person's name");
          createAction.mutate();
        }}
      >
        <div className="space-y-4">
          <AppInput label="Full name" isRequired autoFocus placeholder="e.g. Ada Okafor" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <AppInput label="Role" placeholder="e.g. Sales assistant, Tailor" value={role} onChange={(e) => setRole(e.target.value)} />
            <AppInput label="Phone" type="tel" placeholder="Optional" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-foreground">Pay cycle</label>
              <select
                value={payType}
                onChange={(e) => setPayType(e.target.value as "monthly" | "weekly" | "daily")}
                className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
              >
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
              </select>
            </div>
            <MoneyInput label="Base pay" currency={currency} value={basePay} onValueChange={setBasePay} placeholder="0.00" />
          </div>
          <AppInput label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <div className="space-y-3 border-t border-border/50 pt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Bank details (optional)</p>
            <AppInput label="Bank name" placeholder="e.g. GTBank, OPay" value={bankName} onChange={(e) => setBankName(e.target.value)} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <AppInput label="Account number" placeholder="10 digits" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
              <AppInput label="Account name" placeholder="Name on account" value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} />
            </div>
          </div>
        </div>
      </FormDrawer>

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
      {(workspace) => <StaffContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}
