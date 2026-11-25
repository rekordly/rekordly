"use client";

import { Bank, CalendarCheck, Coins, HandCoins, Key, PencilSimple } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@heroui/react";
import Link from "next/link";
import { useState } from "react";
import { usePermission } from "@/components/auth/can";
import { DetailsPanel, DocumentActions, DocumentError, DocumentShell, DocumentSkeleton, DocumentTabs, ItemsTable, SummaryRow } from "@/components/features/finance/document-page";
import { StatusBadge, today, WorkspaceGate } from "@/components/features/finance/shared";
import { InviteMemberDrawer } from "@/components/features/settings/team-settings";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { KpiCard } from "@/components/ui/cards";
import { FormDrawer } from "@/components/ui/form-drawer";
import { minorToMajorInput, majorToMinorBigInt } from "@/lib/documents-editor";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { peopleApi, peopleKeys, type PaySetup, type StaffDetail } from "@/lib/people";
import { PayBreakdownSheet } from "./pay-breakdown-sheet";
import { sumPayItems } from "./pay-items-fields";

function StaffDetailContent({ workspaceId, id }: { workspaceId: number; id: number }) {
  const query = useQuery({
    queryKey: peopleKeys.staffDetail(workspaceId, id),
    queryFn: () => peopleApi.staffDetail(workspaceId, id),
  });

  if (query.isPending) return <DocumentSkeleton />;
  if (query.isError) return <DocumentError back={{ href: "/people/staff", label: "Staff" }} message={query.error.message} />;

  return <StaffProfile key={query.data.staff.id} workspaceId={workspaceId} detail={query.data} />;
}

function StaffProfile({ workspaceId, detail }: { workspaceId: number; detail: StaffDetail }) {
  const { staff, setups } = detail;
  const client = useQueryClient();
  const canWrite = usePermission("money.create");
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingPay, setEditingPay] = useState(false);
  const [givingAccess, setGivingAccess] = useState(false);
  const canInvite = usePermission("settings.manage");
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
    mutationFn: (next: PaySetup) => peopleApi.saveStaffSetup(workspaceId, staff.id, next),
    onSuccess: () => { toast.success("Pay setup saved"); setEditingPay(false); refresh(); },
    onError: (error: Error) => toast.danger(error.message),
  });

  const payments = detail.payments ?? [];
  const deductionsPerPay = sumPayItems(currentItems, "deduction", exp) + majorToMinorBigInt(paye, exp) + other;
  const lastPaid = payments.find((payment) => payment.status === "paid");
  const openProfile = () => {
    setProfile({ full_name: staff.full_name, role: staff.role, email: staff.email ?? "", phone: staff.phone ?? "",
      pay_type: staff.pay_type, start_date: staff.start_date ?? "", bank_name: staff.bank_name ?? "",
      bank_account_name: staff.bank_account_name ?? "", bank_account_number: "" });
    setEditingProfile(true);
  };
  const openPay = () => {
    setSetup({ base_pay: base, withhold_paye: false, paye: "", items: [], ...current, effective_on: today() });
    setEditingPay(true);
  };
  const cycle = staff.pay_type.charAt(0).toUpperCase() + staff.pay_type.slice(1);

  return (
    <>
      <DocumentShell
        back={{ href: "/people/staff", label: "Staff" }}
        title={staff.full_name}
        subtitle={[staff.role, `${cycle} pay`].filter(Boolean).join(" · ")}
        status={<StatusBadge status={staff.status} />}
        actions={canWrite ? (
          <DocumentActions
            primary={<AppButton startContent={<HandCoins />} label="Edit pay setup" onPress={openPay} />}
            more={[
              { key: "profile", label: "Edit profile", icon: <PencilSimple />, onClick: openProfile },
              canInvite && staff.status === "active" && { key: "access", label: "Give app access", icon: <Key />, onClick: () => setGivingAccess(true) },
            ]}
          />
        ) : undefined}
        kpis={<>
          <KpiCard tone="accent" icon={HandCoins} label="Usual net pay" value={formatMinorAmount(net.toString(), currency, exp)} hint={`Per ${staff.pay_type === "monthly" ? "month" : staff.pay_type === "weekly" ? "week" : "day"}`} />
          <KpiCard icon={Coins} label="Base pay" value={money(base)} />
          <KpiCard icon={Bank} label="Deductions" value={formatMinorAmount(deductionsPerPay.toString(), currency, exp)} hint="Each pay" />
          <KpiCard icon={CalendarCheck} label="Last paid" value={lastPaid ? formatDate(lastPaid.date) : "—"} hint={`${payments.length} pay run${payments.length === 1 ? "" : "s"}`} />
        </>}
        aside={<>
          <DetailsPanel title="Profile">
            <SummaryRow label="Phone">{staff.phone || "—"}</SummaryRow>
            <SummaryRow label="Email">{staff.email || "—"}</SummaryRow>
            <SummaryRow label="Started">{staff.start_date ? formatDate(staff.start_date) : "—"}</SummaryRow>
            <SummaryRow label="Bank">{[staff.bank_name, staff.bank_account_number_masked].filter(Boolean).join(" ") || "—"}</SummaryRow>
          </DetailsPanel>
          <DetailsPanel title="Current pay">
            <SummaryRow label="Base pay">{money(base)}</SummaryRow>
            {currentItems.map((item, index) => (
              <SummaryRow key={index} label={item.name}>{item.kind === "deduction" ? "−" : "+"}{money(item.amount)}</SummaryRow>
            ))}
            {current?.withhold_paye ? <SummaryRow label="PAYE">−{money(paye)}</SummaryRow> : null}
          </DetailsPanel>
        </>}
      >
        <DocumentTabs tabs={[
          {
            key: "payroll",
            label: "Payroll history",
            count: payments.length,
            content: (
              <ItemsTable
                rows={payments}
                rowKey={(row) => row.id}
                empty="No pay runs yet."
                columns={[
                  { key: "run", label: "Pay run", render: (row) => <Link className="font-medium hover:underline" href={`/people/payroll/${row.id}`}>#{row.id}</Link> },
                  { key: "date", label: "Pay date", render: (row) => formatDate(row.date) },
                  { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
                  { key: "net", label: "Net pay", align: "right", render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.net_minor, row.currency, exp)}</span> },
                ]}
                card={(row) => ({ title: <Link href={`/people/payroll/${row.id}`}>Pay run #{row.id}</Link>, sub: formatDate(row.date), amount: formatMinorAmount(row.net_minor, row.currency, exp) })}
              />
            ),
          },
          {
            key: "setups",
            label: "Pay changes",
            count: setups?.length ?? 0,
            content: (
              <ItemsTable
                rows={setups ?? []}
                rowKey={(version) => version.effective_on ?? "current"}
                empty="No pay changes yet."
                columns={[
                  { key: "from", label: "From", render: (version) => <span className="font-medium">{version.effective_on ? formatDate(version.effective_on) : "—"}{(version.effective_on ?? "") > today() ? " · Upcoming" : ""}</span> },
                  { key: "items", label: "Extras", render: (version) => <span className="text-muted">{(version.items ?? []).map((item) => item.name).join(", ") || "—"}</span> },
                  { key: "paye", label: "PAYE", align: "right", render: (version) => (version.withhold_paye ? money(version.paye) : "—") },
                  { key: "base", label: "Base pay", align: "right", render: (version) => <span className="tabular font-semibold">{money(version.base_pay)}</span> },
                ]}
                card={(version) => ({ title: version.effective_on ? formatDate(version.effective_on) : "Current", sub: (version.items ?? []).map((item) => item.name).join(", ") || undefined, amount: money(version.base_pay) })}
              />
            ),
          },
        ]} />
      </DocumentShell>

      <FormDrawer isOpen={editingProfile} onOpenChange={setEditingProfile} title="Edit profile" size="lg"
        submitLabel="Save profile" isSubmitting={profileAction.isPending}
        onSubmit={(event) => { event.preventDefault(); profileAction.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <AppInput label="Full name" isRequired value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} />
          <AppInput label="Role" placeholder="e.g. Sales assistant" value={profile.role} onChange={(e) => setProfile({ ...profile, role: e.target.value })} />
          <AppInput label="Phone" type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
          <AppInput label="Email" type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
          <AppInput label="Start date" type="date" value={profile.start_date} onChange={(e) => setProfile({ ...profile, start_date: e.target.value })} />
          <AppSelect label="Pay cycle" selectedKey={profile.pay_type}
            options={[{ key: "monthly", label: "Monthly" }, { key: "weekly", label: "Weekly" }, { key: "daily", label: "Daily" }]}
            onSelectionChange={(key) => setProfile({ ...profile, pay_type: key as typeof profile.pay_type })} />
          <AppInput label="Bank" value={profile.bank_name} onChange={(e) => setProfile({ ...profile, bank_name: e.target.value })} />
          <AppInput label="Account name" value={profile.bank_account_name} onChange={(e) => setProfile({ ...profile, bank_account_name: e.target.value })} />
          <AppInput label="Account number" placeholder={staff.bank_account_number_masked ? `Keep ${staff.bank_account_number_masked}` : "10 digits"} value={profile.bank_account_number} onChange={(e) => setProfile({ ...profile, bank_account_number: e.target.value })} />
        </div>
      </FormDrawer>

      {editingPay ? (
        <PayBreakdownSheet
          listTitle="Salary breakdown"
          isOpen
          onClose={() => setEditingPay(false)}
          title="Pay setup"
          currency={currency}
          exponent={exp}
          saveLabel="Save pay setup"
          isSaving={payAction.isPending}
          initial={{
            base: setup.base_pay,
            fixed: [
              { key: "paye", label: "PAYE", kind: "deduction", value: setup.withhold_paye ? setup.paye : "" },
              { key: "pension", label: "Pension", kind: "deduction", value: setup.pension ?? "" },
              { key: "nhf", label: "NHF", kind: "deduction", value: setup.nhf ?? "" },
              { key: "other", label: "Other deductions", kind: "deduction", value: setup.other_deductions ?? "" },
            ],
            items: setup.items ?? [],
          }}
          onSave={(pay) => {
            const field = (key: string) => pay.fixed.find((entry) => entry.key === key)?.value ?? "";
            const next: PaySetup = {
              ...setup,
              base_pay: pay.base,
              paye: field("paye"),
              withhold_paye: /[1-9]/.test(field("paye")),
              pension: field("pension"),
              nhf: field("nhf"),
              other_deductions: field("other"),
              items: pay.items,
            };
            setSetup(next);
            payAction.mutate(next);
          }}
        >
          <AppInput label="Starts on" type="date" isRequired value={setup.effective_on} onChange={(e) => updateSetup({ effective_on: e.target.value })} />
        </PayBreakdownSheet>
      ) : null}
      {/* A login for this person. Payroll stays free; the login uses one seat. */}
      <InviteMemberDrawer workspaceId={workspaceId} isOpen={givingAccess} onClose={() => setGivingAccess(false)} defaultEmail={staff.email ?? ""} staffName={staff.full_name.split(" ")[0]} />
    </>
  );
}

export function StaffDetailPage({ id }: { id: number }) {
  return <WorkspaceGate businessOnly>{(workspace) => <StaffDetailContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} id={id} />}</WorkspaceGate>;
}
