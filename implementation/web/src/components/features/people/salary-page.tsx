"use client";

import { HandCoins, Plus } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { KpiCard } from "@/components/ui/cards";
import { KpiRow } from "../finance/dashboard-parts";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyInput } from "@/components/ui/money-input";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { today, useAccountOptions, WorkspaceGate } from "@/components/features/finance/shared";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyKeys } from "@/lib/money";
import { peopleApi, peopleKeys, type SalarySlip } from "@/lib/people";
import { createIdempotencyKey } from "@/lib/utils";

function SalaryContent({ workspaceId, currency }: { workspaceId: number; currency: string }) {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const accounts = useAccountOptions(workspaceId);

  const [drawerOpen, setDrawerOpen] = useState(searchParams.get("new") === "1");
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

  const slipsQuery = useQuery({
    queryKey: peopleKeys.salarySlips(workspaceId),
    queryFn: () => peopleApi.listSalarySlips(workspaceId),
  });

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
        createIdempotencyKey(),
      );
    },
    onSuccess: () => {
      toast.success("Salary slip recorded");
      setDrawerOpen(false);
      setGross("");
      setTax("");
      setPension("");
      setNhf("");
      setOtherDed("");
      setNet("");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: peopleKeys.salarySlips(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const latestSlip = slipsQuery.data?.reduce<SalarySlip | undefined>(
    (latest, slip) => !latest || slip.pay_date > latest.pay_date ? slip : latest,
    undefined,
  );

  return (
    <Page>
      <PageHeader
        title="Salary"
        description="Log your salary slips. Only the net amount you received is added to your bank balance."
        actions={<AppButton startContent={<Plus weight="bold" />} label="Got my salary" onPress={() => setDrawerOpen(true)} />}
      />

      <KpiRow className="lg:grid-cols-2">
        <KpiCard tone="accent" icon={HandCoins} label="Latest take-home pay" loading={slipsQuery.isPending}
          value={latestSlip ? formatMinorAmount(latestSlip.net_minor, latestSlip.currency, latestSlip.currency_exponent) : "—"}
          hint={latestSlip ? formatDate(latestSlip.pay_date) : undefined} />
        <KpiCard icon={HandCoins} label="Slips on record" loading={slipsQuery.isPending}
          value={slipsQuery.data?.length.toString() ?? "—"} />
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
            action={<AppButton startContent={<Plus weight="bold" />} label="Got my salary" onPress={() => setDrawerOpen(true)} />}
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

      <FormDrawer
        isOpen={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Got my salary"
        description="Only your net pay is posted to your account. Gross and deductions are saved for your records."
        submitLabel="Save salary slip"
        isSubmitting={createAction.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          createAction.mutate();
        }}
      >
        <div className="space-y-4">
          <AppInput label="Employer" isRequired autoFocus placeholder="e.g. TechCorp Nigeria" value={employerName} onChange={(e) => setEmployerName(e.target.value)} />
          <AppInput label="Pay date" type="date" isRequired value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-foreground">Paid into account</label>
            <select
              value={accountId || String(accounts.data?.[0]?.id ?? "")}
              onChange={(e) => setAccountId(e.target.value)}
              className="field-shell h-11 w-full rounded-2xl px-3.5 text-[14px] text-foreground"
            >
              {(accounts.data ?? []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency})
                </option>
              ))}
            </select>
          </div>
          <MoneyInput label="Net received (amount that hit your bank)" currency={currency} value={net} onValueChange={setNet} placeholder="Leave blank to compute from gross" />
          <div className="space-y-3 border-t border-border/50 pt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Payslip breakdown (optional)</p>
            <MoneyInput label="Gross pay" currency={currency} value={gross} onValueChange={setGross} placeholder="0.00" />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <MoneyInput label="PAYE tax" currency={currency} value={tax} onValueChange={setTax} placeholder="0.00" />
              <MoneyInput label="Pension" currency={currency} value={pension} onValueChange={setPension} placeholder="0.00" />
              <MoneyInput label="NHF" currency={currency} value={nhf} onValueChange={setNhf} placeholder="0.00" />
              <MoneyInput label="Other deductions" currency={currency} value={otherDed} onValueChange={setOtherDed} placeholder="0.00" />
            </div>
          </div>
          <AppInput label="Note (optional)" placeholder="e.g. November salary" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </FormDrawer>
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
