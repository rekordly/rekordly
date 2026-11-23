"use client";

import { Bank, Coins, HandCoins, Plus } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { PermissionGuard } from "@/components/auth/can";
import { KpiCard } from "@/components/ui/cards";
import { KpiRow, sumMinor } from "../finance/dashboard-parts";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { DataView } from "@/components/ui/data-view";
import { RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type SalarySlip } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function SalaryContent({ workspaceId }: { workspaceId: number; currency: string }) {
  const router = useRouter();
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
        description="Log your salary slips. Only the net amount you received is added to your bank balance."
        actions={<AppButton startContent={<Plus weight="bold" />} label="Got my salary" onPress={addSalary} />}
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
        title="Salary slips"
        rows={slipsQuery.data ?? []}
        rowKey={(row) => row.id}
        isLoading={slipsQuery.isPending}
        isError={slipsQuery.isError}
        searchPlaceholder="Search employer"
        getSearchText={(row) => `${row.employer_name} ${row.notes ?? ""}`}
        empty={
          <EmptyState
            icon={HandCoins}
            title="No salary slips yet"
            description="Record your monthly pay and keep a clean record of your tax and pension deductions."
            action={<AppButton startContent={<Plus weight="bold" />} label="Got my salary" onPress={addSalary} />}
          />
        }
        columns={[
          { key: "employer", label: "Employer", render: (row) => <span className="font-semibold text-foreground">{row.employer_name}</span> },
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
              { label: "Tax", value: formatMinorAmount(row.tax_minor, row.currency, row.currency_exponent || 2) },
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
      {(workspace) => <SalaryContent key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />}
    </WorkspaceGate>
  );
}

function NewSalarySlip({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const requestKey = useRef(createIdempotencyKey());
  const accounts = useAccountOptions(workspaceId);
  const [employerName, setEmployerName] = useState("");
  const [payDate, setPayDate] = useState(today());
  const [gross, setGross] = useState("");
  const [tax, setTax] = useState("");
  const [pension, setPension] = useState("");
  const [nhf, setNhf] = useState("");
  const [otherDed, setOtherDed] = useState("");
  const [net, setNet] = useState("");
  const [accountId, setAccountId] = useState("");
  const [notes, setNotes] = useState("");

  const createAction = useMutation({
    mutationFn: () => {
      const acc = Number(accountId || accounts.data?.[0]?.id || 0);
      if (!acc) throw new Error("Choose an account");
      if (!net.trim() && !gross.trim()) throw new Error("Enter your net pay or gross pay");
      return peopleApi.createSalarySlip(
        workspaceId,
        {
          employer_name: employerName.trim() || "Employer",
          pay_date: payDate,
          gross: gross.trim() || "0",
          tax: tax.trim() || "0",
          pension: pension.trim() || "0",
          nhf: nhf.trim() || "0",
          other_deductions: otherDed.trim() || "0",
          net: net.trim() || "0",
          currency,
          money_account_id: acc,
          notes: notes.trim() || undefined,
        },
        requestKey.current,
      );
    },
    onSuccess: () => {
      toast.success("Salary slip recorded");
      requestKey.current = createIdempotencyKey();
      router.push("/salary");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.salarySlips(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const money = (value: string) => (value.trim() ? `${currency} ${value.trim()}` : "—");

  return (
    <RecordFormFlow
      title="Got my salary"
      back={{ href: "/salary", label: "Salary" }}
      aside={
        <SummaryPanel
          rows={[
            { label: "Employer", value: employerName.trim() || "—" },
            { label: "Gross pay", value: money(gross) },
          ]}
          total={{ label: "Net received", value: net.trim() ? money(net) : gross.trim() ? "Worked out from gross" : "—" }}
          note="Only your net pay is added to your account. Gross and deductions are kept for your records."
        />
      }
      pending={createAction.isPending}
      submitLabel="Save salary slip"
      onCancel={() => router.push("/salary")}
      onSubmit={() => createAction.mutate()}
      steps={[
        {
          label: "Pay received",
          fields: (
            <>
              <AppInput label="Employer" autoFocus placeholder="e.g. TechCorp Nigeria" value={employerName} onChange={(e) => setEmployerName(e.target.value)} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <AppInput label="Pay date" type="date" isRequired value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                <MoneyInput label="Net received" currency={currency} value={net} onValueChange={setNet} placeholder="Amount that hit your bank" />
              </div>
              <AppSelect
                label="Paid into account"
                isRequired
                options={accounts.options}
                selectedKey={accountId || accounts.options[0]?.key}
                onSelectionChange={setAccountId}
              />
            </>
          ),
        },
        {
          label: "Payslip breakdown (optional)",
          fields: (
            <>
              <MoneyInput label="Gross pay" currency={currency} value={gross} onValueChange={setGross} placeholder="0.00" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MoneyInput label="PAYE tax" currency={currency} value={tax} onValueChange={setTax} placeholder="0.00" />
                <MoneyInput label="Pension" currency={currency} value={pension} onValueChange={setPension} placeholder="0.00" />
                <MoneyInput label="NHF" currency={currency} value={nhf} onValueChange={setNhf} placeholder="0.00" />
                <MoneyInput label="Other deductions" currency={currency} value={otherDed} onValueChange={setOtherDed} placeholder="0.00" />
              </div>
              <AppInput label="Note (optional)" placeholder="e.g. November salary" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </>
          ),
        },
      ]}
    />
  );
}

export function SalaryNewPage() {
  return (
    <WorkspaceGate>
      {(workspace) => (
        <PermissionGuard permission="money.create">
          <NewSalarySlip key={workspace.workspaceId} workspaceId={workspace.workspaceId} currency={workspace.currency} />
        </PermissionGuard>
      )}
    </WorkspaceGate>
  );
}
