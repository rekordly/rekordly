"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@heroui/react";
import Link from "next/link";
import { useState } from "react";
import { usePermission } from "@/components/auth/can";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { DataView } from "@/components/ui/data-view";
import { FormSection, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { minorToMajorInput, majorToMinorBigInt } from "@/lib/documents-editor";
import { formatMinorAmount } from "@/lib/money";
import { peopleApi, peopleKeys, type PaySetup, type StaffDetail } from "@/lib/people";
import { PAYEField, PayItemsFields, sumPayItems } from "./pay-items-fields";

function StaffDetailContent({ workspaceId, id }: { workspaceId: number; id: number }) {
  const query = useQuery({
    queryKey: peopleKeys.staffDetail(workspaceId, id),
    queryFn: () => peopleApi.staffDetail(workspaceId, id),
  });

  if (query.isPending) return <Page><p role="status">Loading staff details…</p></Page>;
  if (query.isError) return <Page><p role="alert">{query.error.message}</p><Link href="/people/staff">Back to Staff</Link></Page>;

  return <StaffProfile key={query.data.staff.id} workspaceId={workspaceId} detail={query.data} />;
}

function StaffProfile({ workspaceId, detail }: { workspaceId: number; detail: StaffDetail }) {
  const { staff, setups, payments } = detail;
  const client = useQueryClient();
  const canWrite = usePermission("money.create");
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingPay, setEditingPay] = useState(false);
  const [profile, setProfile] = useState({
    full_name: staff.full_name, role: staff.role, email: staff.email ?? "", phone: staff.phone ?? "",
    pay_type: staff.pay_type, start_date: staff.start_date ?? "",
    bank_name: staff.bank_name ?? "", bank_account_name: staff.bank_account_name ?? "", bank_account_number: "",
  });
  const current = setups?.find((setup) => (setup.effective_on ?? "") <= today());
  const base = current?.base_pay ?? minorToMajorInput(staff.base_pay_minor, staff.currency_exponent);
  const [setup, setSetup] = useState<PaySetup>({ base_pay: base, withhold_paye: false, paye: "", items: [], ...current, effective_on: today() });
  const updateSetup = (patch: Partial<PaySetup>) => setSetup((value) => ({ ...value, ...patch }));
  const currency = staff.currency;
  const exp = staff.currency_exponent;
  const money = (value: string) => formatMinorAmount(majorToMinorBigInt(value, exp).toString(), currency, exp);
  const currentItems = current?.items ?? [];
  const paye = current?.withhold_paye ? current.paye : "";
  const other = [current?.pension, current?.nhf, current?.other_deductions].reduce<bigint>((sum, value) => sum + majorToMinorBigInt(value ?? "", exp), BigInt(0));
  const net = majorToMinorBigInt(base, exp) + sumPayItems(currentItems, "earning", exp)
    - sumPayItems(currentItems, "deduction", exp) - majorToMinorBigInt(paye, exp) - other;

  const refresh = () => {
    void client.invalidateQueries({ queryKey: peopleKeys.staffDetail(workspaceId, staff.id) });
    void client.invalidateQueries({ queryKey: peopleKeys.staff(workspaceId) });
  };
  const profileAction = useMutation({
    mutationFn: () => peopleApi.updateStaff(workspaceId, staff.id, profile),
    onSuccess: () => { toast.success("Profile saved"); setEditingProfile(false); refresh(); },
    onError: (error: Error) => toast.danger(error.message),
  });
  const payAction = useMutation({
    mutationFn: () => peopleApi.saveStaffSetup(workspaceId, staff.id, setup),
    onSuccess: () => { toast.success("Pay setup saved"); setEditingPay(false); refresh(); },
    onError: (error: Error) => toast.danger(error.message),
  });

  return (
    <Page>
      <Link className="text-sm text-muted hover:underline" href="/people/staff">← Staff</Link>
      <PageHeader title={staff.full_name} description={staff.role || undefined} />
      <div className="grid items-start gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-5">
          <FormSection title="Staff profile">
            {editingProfile ? <>
              <div className="grid gap-4 sm:grid-cols-2">
                {([
                  ["full_name", "Full name"], ["role", "Role"], ["email", "Email"], ["phone", "Phone"],
                  ["bank_name", "Bank name"], ["bank_account_name", "Account name"], ["bank_account_number", "New account number"],
                ] as const).map(([key, label]) => <AppInput key={key} label={label} value={profile[key]} onChange={(e) => setProfile({ ...profile, [key]: e.target.value })} />)}
                <AppInput label="Start date" type="date" value={profile.start_date} onChange={(e) => setProfile({ ...profile, start_date: e.target.value })} />
                <AppSelect label="Pay cycle" selectedKey={profile.pay_type}
                  options={[{ key: "monthly", label: "Monthly" }, { key: "weekly", label: "Weekly" }, { key: "daily", label: "Daily" }]}
                  onSelectionChange={(key) => setProfile({ ...profile, pay_type: key as typeof profile.pay_type })} />
              </div>
              <div className="flex gap-2"><AppButton label="Save profile" isLoading={profileAction.isPending} onPress={() => profileAction.mutate()} /><AppButton variant="ghost" label="Cancel" onPress={() => setEditingProfile(false)} /></div>
            </> : <>
              <SummaryPanel rows={[
                { label: "Status", value: <StatusBadge status={staff.status} /> },
                { label: "Email", value: staff.email || "—" }, { label: "Phone", value: staff.phone || "—" },
                { label: "Start date", value: staff.start_date || "—" }, { label: "Pay cycle", value: staff.pay_type },
                { label: "Bank account", value: [staff.bank_name, staff.bank_account_number_masked].filter(Boolean).join(" ") || "—" },
              ]} />
              {canWrite && <AppButton variant="secondary" label="Edit staff profile" onPress={() => {
                setProfile({ full_name: staff.full_name, role: staff.role, email: staff.email ?? "", phone: staff.phone ?? "",
                  pay_type: staff.pay_type, start_date: staff.start_date ?? "", bank_name: staff.bank_name ?? "",
                  bank_account_name: staff.bank_account_name ?? "", bank_account_number: "" });
                setEditingProfile(true);
              }} />}
            </>}
          </FormSection>
          <FormSection title="Pay setup">
            {editingPay ? <>
              <div className="grid gap-4 sm:grid-cols-2">
                <MoneyInput label="Base pay" currency={currency} value={setup.base_pay} onValueChange={(base_pay) => updateSetup({ base_pay })} />
                <AppInput label="Effective from" type="date" isRequired value={setup.effective_on} onChange={(e) => updateSetup({ effective_on: e.target.value })} />
              </div>
              <PAYEField currency={currency} enabled={setup.withhold_paye} amount={setup.paye}
                onToggle={(withhold_paye) => updateSetup({ withhold_paye })} onAmountChange={(paye) => updateSetup({ paye })} />
              <PayItemsFields currency={currency} items={setup.items ?? []} onChange={(items) => updateSetup({ items })} />
              <div className="flex gap-2"><AppButton label="Save pay setup" isLoading={payAction.isPending} onPress={() => payAction.mutate()} /><AppButton variant="ghost" label="Cancel" onPress={() => setEditingPay(false)} /></div>
            </> : <>
              <SummaryPanel rows={[{ label: "Base pay", value: money(base) }, ...currentItems.map((item) => ({
                label: item.name, value: `${item.kind === "deduction" ? "−" : "+"}${money(item.amount)}`,
              })), ...(current?.withhold_paye ? [{ label: "PAYE", value: money(paye) }] : [])]} />
              {canWrite && <AppButton variant="secondary" label="Edit pay setup" onPress={() => {
                setSetup({ base_pay: base, withhold_paye: false, paye: "", items: [], ...current, effective_on: today() });
                setEditingPay(true);
              }} />}
            </>}
            {Boolean(setups?.length) && <details>
              <summary className="cursor-pointer text-sm font-medium">Pay setup history</summary>
              <ul className="mt-3 space-y-3 text-sm">{setups.map((version) => <li key={version.effective_on} className="rounded-xl border border-border p-3">
                <p className="font-medium">{version.effective_on}{(version.effective_on ?? "") > today() ? " · Upcoming" : ""}</p>
                <p>Base pay {money(version.base_pay)}</p>
                {version.withhold_paye && <p>PAYE {money(version.paye)}</p>}
                {version.items?.map((item, index) => <p key={index}>{item.name} · {item.kind} · {money(item.amount)}</p>)}
              </li>)}</ul>
            </details>}
          </FormSection>
        </div>
        <div className="lg:sticky lg:top-4">
          <SummaryPanel title="Current pay" rows={[{ label: "Pay cycle", value: staff.pay_type }]}
            total={{ label: "Usual net pay", value: formatMinorAmount(net.toString(), currency, exp) }} />
        </div>
      </div>
      <DataView selectable={false} title="Payroll history" rows={payments ?? []} rowKey={(row) => row.id}
        searchPlaceholder="Search payroll history" getSearchText={(row) => `${row.date} ${row.status} ${row.id}`}
        empty={<EmptyState title="No payroll history yet" description="This staff member’s pay runs will appear here." />}
        columns={[
          { key: "run", label: "Pay run", render: (row) => <Link className="hover:underline" href={`/people/payroll/${row.id}`}>#{row.id}</Link> },
          { key: "date", label: "Pay date", render: (row) => row.date },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "net", label: "Net pay", align: "right", render: (row) => formatMinorAmount(row.net_minor, row.currency, staff.currency_exponent) },
        ]} />
    </Page>
  );
}

export function StaffDetailPage({ id }: { id: number }) {
  return <WorkspaceGate businessOnly>{(workspace) => <StaffDetailContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} id={id} />}</WorkspaceGate>;
}
