"use client";

import { AppSwitch } from "@/components/ui/app-switch";

import { PaymentFields } from "@/components/ui/payment-fields";
import { PaymentAccountPicker } from "@/components/pickers/payment-account-picker";

import { Bank, Coins, GearSix, HandCoins, Plus } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { KpiCard } from "@/components/ui/cards";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { AppSelect } from "@/components/ui/app-select";
import { Alert } from "@/components/ui/alert";
import { AppInput } from "@/components/ui/app-input";
import { DataView } from "@/components/ui/data-view";
import { FormPage, FormSection, FormStepBack, RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { today, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { formatDraftAmount, formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type PayItem, type PaySetup, type SalarySlip } from "@/lib/people";
import { majorToMinorBigInt } from "@/lib/documents-editor";
import { PAYEField, PayItemsFields, sumPayItems } from "./pay-items-fields";
import { createIdempotencyKey } from "@/lib/utils";

function SalaryContent({ workspaceId }: { workspaceId: number; currency: string }) {
  const router = useRouter();
  const canWrite = usePermission("money.create");
  const addSalary = () => router.push("/salary/new");

  const slipsQuery = useQuery({
    queryKey: peopleKeys.salarySlips(workspaceId),
    queryFn: () => peopleApi.listSalarySlips(workspaceId),
  });

  const latestSlip = slipsQuery.data?.reduce<SalarySlip | undefined>(
    (latest, slip) => !latest || slip.pay_date > latest.pay_date ? slip : latest,
    undefined,
  );

  const year = String(new Date().getFullYear());
  const thisYear = (slipsQuery.data ?? []).filter((slip) => slip.pay_date.startsWith(year));
  const slipMoney = (minor: string) => formatMinorAmount(minor, thisYear[0]?.currency ?? "NGN", thisYear[0]?.currency_exponent || 2);

  return (
    <Page>
      <PageHeader
        title="Salary"
        description="Only the take-home pay is added to your balance."
        actions={canWrite && (
          <HeaderActions
            items={[{ key: "setup", label: "Salary setup", icon: <GearSix />, href: "/salary/setup" }]}
            primary={<AppButton startContent={<Plus weight="bold" />} label="Salary received" onPress={addSalary} />}
          />
        )}
      />

      <KpiRow>
        <KpiCard tone="accent" icon={HandCoins} label="Latest take-home pay" loading={slipsQuery.isPending}
          value={latestSlip ? formatMinorAmount(latestSlip.net_minor, latestSlip.currency, latestSlip.currency_exponent) : "—"}
          hint={latestSlip ? formatDate(latestSlip.pay_date) : undefined} />
        <KpiCard icon={HandCoins} label="Slips on record" loading={slipsQuery.isPending}
          value={slipsQuery.data?.length.toString() ?? "—"} />
        <KpiCard icon={Coins} label="Take-home this year" loading={slipsQuery.isPending}
          value={slipMoney(sumMinor(thisYear.map((slip) => slip.net_minor)))} hint={`${thisYear.length} slip${thisYear.length === 1 ? "" : "s"} in ${year}`} />
        <KpiCard icon={Bank} label="Tax paid this year" loading={slipsQuery.isPending}
          value={slipMoney(sumMinor(thisYear.map((slip) => slip.tax_minor)))} hint="PAYE on your slips" />
      </KpiRow>

      <DataView<SalarySlip>
        selectable={false}
        title="Salary slips"
        rows={slipsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={slipsQuery.isPending}
        isError={slipsQuery.isError}
        searchPlaceholder="Search employer"
        getSearchText={(row) => `${row.employer_name} ${row.notes ?? ""} ${row.difference_reason ?? ""}`}
        empty={
          <EmptyState
            icon={HandCoins}
            title="No salary slips yet"
            description="Record your first payslip."
            action={canWrite && <AppButton startContent={<Plus weight="bold" />} label="Salary received" onPress={addSalary} />}
          />
        }
        columns={[
          { key: "employer", label: "Employer", render: (row) => <div>
            <span className="font-semibold text-foreground">{row.employer_name}</span>
            <SlipBreakdown slip={row} />
          </div> },
          { key: "date", label: "Pay date", render: (row) => formatDate(row.pay_date) },
          {
            key: "gross",
            label: "Gross",
            align: "right",
            render: (row) => <span className="tabular">{formatMinorAmount(row.gross_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          {
            key: "tax",
            label: "Tax",
            align: "right",
            render: (row) => <span className="tabular text-muted">{formatMinorAmount(row.tax_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
          {
            key: "net",
            label: "Net received",
            align: "right",
            render: (row) => <span className="tabular font-semibold">{formatMinorAmount(row.net_minor, row.currency, row.currency_exponent || 2)}</span>,
          },
        ]}
        renderCard={(row) => (
          <RecordCard
            icon={<HandCoins size={18} aria-hidden="true" />}
            iconClassName="bg-primary-soft text-primary"
            reference={formatDate(row.pay_date)}
            title={row.employer_name}
            amount={formatMinorAmount(row.net_minor, row.currency, row.currency_exponent || 2)}
            meta={[
              { label: "Gross", value: formatMinorAmount(row.gross_minor, row.currency, row.currency_exponent || 2) },
              { label: "Tax", value: formatMinorAmount(row.tax_minor, row.currency, row.currency_exponent) },
              ...(row.difference_reason ? [{ label: "Pay difference", value: row.difference_reason }] : []),
              ...(row.items ?? []).map((item) => ({ label: item.name, value: `${item.kind === "deduction" ? "−" : "+"}${formatDraftAmount(item.amount, row.currency, row.currency_exponent)}` })),
            ]}
          />
        )}
      />
    </Page>
  );
}

export function SalaryPage() {
  return (
    <WorkspaceGate>
      {(workspace) => workspace.isBusiness ? <PersonalSalaryNotice /> : <SalaryContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}

function SlipBreakdown({ slip }: { slip: SalarySlip }) {
  if (!slip.items?.length && !slip.difference_reason) return null;
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer">Pay breakdown</summary>
      {slip.items?.map((item, index) => <p key={index}>{item.name} · {item.kind === "deduction" ? "−" : "+"}{formatDraftAmount(item.amount, slip.currency, slip.currency_exponent)}</p>)}
      {slip.difference_reason && <p>{slip.difference_reason}</p>}
    </details>
  );
}

function PersonalSalaryNotice() {
  return <Alert status="info" title="Salary belongs to your personal workspace" description="Switch to Personal to manage your salary." />;
}

function SalaryEntry({ workspaceId, currency, setupOnly, saved, employerPicker, employerKeys }: {
  workspaceId: number;
  currency: string;
  setupOnly: boolean;
  saved: PaySetup | null;
  employerPicker: ReactNode;
  employerKeys: string[];
}) {
  const router = useRouter();
  const client = useQueryClient();
  const requestKey = useRef(createIdempotencyKey());
  const [employer, setEmployer] = useState(saved?.employer_name ?? "");
  const [base, setBase] = useState(saved?.base_pay ?? "");
  const [withhold, setWithhold] = useState(saved?.withhold_paye ?? false);
  const [paye, setPaye] = useState(saved?.paye ?? "");
  const [items, setItems] = useState<PayItem[]>(() => {
    const previousDeductions = [
      { name: "Pension", amount: saved?.pension },
      { name: "NHF", amount: saved?.nhf },
      { name: "Other deductions", amount: saved?.other_deductions },
    ];
    return [
      ...(saved?.items ?? []),
      ...previousDeductions.flatMap(({ name, amount }): PayItem[] =>
        amount && /[1-9]/.test(amount) ? [{ name, kind: "deduction", amount }] : [],
      ),
    ];
  });
  const [payDate, setPayDate] = useState(today());
  const [received, setReceived] = useState("");
  const [account, setAccount] = useState(String(saved?.money_account_id ?? ""));
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [match, setMatch] = useState(false);
  const [deposit, setDeposit] = useState("");
  const [saveSetup, setSaveSetup] = useState(false);
  const [adjusting, setAdjusting] = useState(!saved);

  const exp = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const parse = (value: string) => majorToMinorBigInt(value, exp);
  const money = (amount: bigint) => formatMinorAmount(amount.toString(), currency, exp);
  const gross = parse(base) + sumPayItems(items, "earning", exp);
  const deductions = (withhold ? parse(paye) : BigInt(0)) + sumPayItems(items, "deduction", exp);
  const expected = gross - deductions;
  const actual = received ? parse(received) : expected;
  const difference = received !== "" && actual !== expected && gross > BigInt(0);
  const deposits = useQuery({
    queryKey: [...peopleKeys.salarySlips(workspaceId), "deposits", account, payDate, String(actual)],
    queryFn: () => peopleApi.salaryDeposits(workspaceId, Number(account), String(actual), payDate),
    enabled: match && Boolean(account && payDate) && actual > BigInt(0),
  });

  const validatePay = () => {
    if (!employer.trim()) throw new Error("Enter your employer.");
    if (!saved && (setupOnly || saveSetup) && employerKeys.includes(employer.trim().toLowerCase())) {
      throw new Error("Choose this employer’s existing setup to update it.");
    }
    if (withhold && !paye.trim()) throw new Error("Enter the PAYE amount.");
    if (items.length > 53) throw new Error("Use at most 53 pay items.");
    if (items.some((item) => !item.name.trim() || parse(item.amount) <= BigInt(0))) throw new Error("Enter a name and positive amount for each pay item.");
    if (deductions > gross) throw new Error("Deductions cannot exceed gross pay.");
  };

  const save = useMutation({
    mutationFn: async () => {
      validatePay();
      if (!account) throw new Error("Choose the receiving account.");
      if (setupOnly) {
        if (expected <= BigInt(0)) throw new Error("Your usual take-home pay must be greater than zero.");
        return peopleApi.saveSalarySetup(workspaceId, {
          employer_name: employer.trim(), money_account_id: Number(account), base_pay: base,
          withhold_paye: withhold, paye, items,
        });
      }
      if (!payDate || actual <= BigInt(0)) throw new Error("Enter the payment date and a positive amount received.");
      if (difference && !reason.trim()) throw new Error("Enter a reason for the difference.");
      if (match && !deposits.data?.some((row) => String(row.id) === deposit)) throw new Error("Choose the matching deposit.");
      return peopleApi.createSalarySlip(workspaceId, {
        employer_name: employer.trim(), pay_date: payDate, gross: base || "0",
        tax: withhold ? paye : "0", items,
        net: received || undefined, currency, money_account_id: Number(account), notes,
        difference_reason: reason.trim(), save_setup: saveSetup,
        existing_transaction_id: match ? Number(deposit) : undefined,
      }, requestKey.current);
    },
    onSuccess: () => {
      toast.success(setupOnly ? "Salary setup saved" : "Salary received recorded");
      void client.invalidateQueries({ queryKey: peopleKeys.salarySetup(workspaceId) });
      void client.invalidateQueries({ queryKey: peopleKeys.salarySlips(workspaceId) });
      void client.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      router.push("/salary");
    },
    onError: (error: Error) => toast.danger(error.message),
  });

  const breakdown = <>
    <MoneyInput label="Base salary" currency={currency} value={base} onValueChange={setBase} />
    <PAYEField currency={currency} enabled={withhold} amount={paye} onToggle={setWithhold} onAmountChange={setPaye} />
    <PayItemsFields currency={currency} exponent={exp} items={items} onChange={setItems} />
  </>;

  const receivingAccount = <PaymentAccountPicker workspaceId={workspaceId} currency={currency} label="Receiving account"
    value={account} onChange={(value) => { setAccount(value); setDeposit(""); }} isRequired />;

  const payment = <>
    <PaymentFields workspaceId={workspaceId} currency={currency} exponent={exp} recordingPayment
      accountLabel="Receiving account" accountId={account} onAccountChange={(value) => { setAccount(value); setDeposit(""); }}
      date={payDate} onDateChange={(value) => { setPayDate(value); setDeposit(""); }}
      amountLabel="Amount received" paidAmount={received} onPaidAmountChange={(value) => { setReceived(value); setDeposit(""); }}
      paidPlaceholder={expected > BigInt(0) ? money(expected) : "0.00"} />
    {difference && <AppInput label="Reason for the difference" isRequired value={reason}
      onChange={(e) => setReason(e.target.value)} placeholder="e.g. One-off deduction or extra allowance" />}
    <AppSwitch label="Match a deposit already recorded in Rekordly" isSelected={match}
      onChange={(value) => { setMatch(value); setDeposit(""); }} />
    {match && <>
      <AppSelect label="Matching deposit" selectedKey={deposit || undefined}
        options={(deposits.data ?? []).map((row) => ({ key: String(row.id), label: [row.purpose, row.reference, `#${row.id}`].filter(Boolean).join(" · ") }))}
        onSelectionChange={(key) => setDeposit(String(key ?? ""))} />
      {deposits.isError && <p role="alert" className="text-sm text-danger">{deposits.error.message}</p>}
      {!deposits.isFetching && !deposits.isError && !deposits.data?.length && <p className="text-sm text-muted">No unlinked deposit matches this account, date and amount.</p>}
    </>}
    {adjusting && <>
      <AppInput label="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <AppSwitch label="Save this employer’s setup for future paydays" isSelected={saveSetup} onChange={setSaveSetup} />
    </>}
  </>;

  const summary = <SummaryPanel rows={[
    { label: "Employer", value: employer || "—" }, { label: "Gross pay", value: money(gross) },
    { label: "Deductions", value: money(deductions) }, ...(difference ? [{ label: "Expected take-home", value: money(expected) }] : []),
  ]} total={{ label: setupOnly ? "Usual take-home" : "Net received", value: money(setupOnly ? expected : actual) }} />;

  if (!setupOnly && !adjusting) return (
    <FormPage title="Salary received" back={{ href: "/salary", label: "Salary" }} aside={summary}
      actions={<><AppButton variant="ghost" label="Edit pay breakdown" onPress={() => setAdjusting(true)} />
        <AppButton label="Record salary" isLoading={save.isPending} onPress={() => save.mutate()} /></>}>
      <FormSection title="Employer">{employerPicker}</FormSection>
      <FormSection title="Confirm this payday">{payment}</FormSection>
    </FormPage>
  );

  return (
    <RecordFormFlow title={setupOnly ? "Salary setup" : "Salary received"} back={{ href: "/salary", label: "Salary" }}
      aside={summary} submitLabel={setupOnly ? "Save salary setup" : "Record salary"} pending={save.isPending} onSubmit={() => save.mutate()}
      steps={[
        { label: "Employer", validate: () => {
          if (employer.trim()) return true;
          toast.danger("Enter your employer.");
          return false;
        }, fields: <>
          {employerPicker}
          {!saved && <AppInput label="Employer name" isRequired value={employer} onChange={(e) => setEmployer(e.target.value)} />}
        </> },
        { label: "Pay breakdown", fields: breakdown, validate: () => {
          try { validatePay(); return true; } catch (error) { toast.danger((error as Error).message); return false; }
        } },
        { label: setupOnly ? "Receiving account" : "Payment", fields: setupOnly ? receivingAccount : payment },
      ]} />
  );
}

function SalaryEntryLoader({ workspaceId, currency, setupOnly }: { workspaceId: number; currency: string; setupOnly: boolean }) {
  const [choice, setChoice] = useState<string | undefined>();
  const query = useQuery({
    queryKey: peopleKeys.salarySetup(workspaceId),
    queryFn: ({ signal }) => peopleApi.listSalarySetups(workspaceId, signal),
  });
  if (query.isPending) return <p className="py-12 text-center text-sm text-muted" role="status">Loading salary setups…</p>;
  if (query.isError) return <Alert status="error" title="Could not load salary setups" description={query.error.message} />;

  const profiles = query.data;
  const newKey = "new";
  const selected = choice ?? (profiles.length === 0 ? newKey : profiles.length === 1 ? `employer:${profiles[0].key}` : undefined);
  const saved = profiles.find(({ key }) => `employer:${key}` === selected)?.setup ?? null;
  const employerPicker = profiles.length > 0 && <AppSelect
    label="Employer"
    placeholder="Choose an employer"
    isRequired
    selectedKey={selected}
    options={[
      ...profiles.map(({ key, setup }) => ({ key: `employer:${key}`, label: setup.employer_name ?? key })),
      { key: newKey, label: setupOnly ? "Add an employer" : "Other employer" },
    ]}
    onSelectionChange={(key) => setChoice(key == null ? undefined : String(key))}
  />;

  if (!selected) return <FormPage title={setupOnly ? "Salary setup" : "Salary received"} back={{ href: "/salary", label: "Salary" }}
    actions={<FormStepBack href="/salary" />}>
    <FormSection title="Choose an employer">{employerPicker}</FormSection>
  </FormPage>;

  return <SalaryEntry key={selected} workspaceId={workspaceId} currency={currency} saved={saved} setupOnly={setupOnly}
    employerPicker={employerPicker} employerKeys={profiles.map(({ key }) => key)} />;
}

export function SalaryNewPage({ setupOnly = false }: { setupOnly?: boolean }) {
  return (
    <WorkspaceGate>
      {(workspace) => workspace.isBusiness ? <PersonalSalaryNotice /> : (
        <PermissionGuard permission="money.create">
          <SalaryEntryLoader key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} setupOnly={setupOnly} />
        </PermissionGuard>
      )}
    </WorkspaceGate>
  );
}
