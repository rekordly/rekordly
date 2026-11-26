"use client";

// /owner-transfers/new: move money between your personal space and a business
// you own. Form standard: two steps (what happened → which accounts) with a
// live summary on the right and the actions in the bottom bar.

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { PaymentMethodAccount } from "@/components/pickers/payment-account-picker";
import { Alert } from "@/components/ui/alert";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AppTextarea } from "@/components/ui/app-textarea";
import { ChoiceCards, RecordFormFlow, SummaryPanel } from "@/components/ui/form-kit";
import { MoneyInput } from "@/components/ui/money-input";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyApi } from "@/lib/money";
import { OWNER_PURPOSES, ownerPurposeInto, ownerPurposeLabel } from "@/lib/owner-transfers";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import type { PosPaymentMethod } from "@/lib/pos";
import { useActiveWorkspace } from "@/stores/workspace-store";

const BACK = { href: "/owner-transfers", label: "Owner transfers" };

export function OwnerTransferForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { workspaces, canViewAll, workspaceId } = useActiveWorkspace();
  const owned = workspaces.filter((workspace) => workspace.is_owner);
  const personal = owned.find((workspace) => workspace.kind === "personal");
  const businesses = owned.filter((workspace) => workspace.kind === "business");
  const anchorId = workspaceId ?? owned[0]?.id ?? 0;
  const [idempotencyKey] = useState(() => `owner-transfer-${crypto.randomUUID()}`);

  const [purpose, setPurpose] = useState(OWNER_PURPOSES[0].key);
  const [businessId, setBusinessId] = useState(businesses[0] ? String(businesses[0].id) : "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [fromMethod, setFromMethod] = useState<PosPaymentMethod>("transfer");
  const [toMethod, setToMethod] = useState<PosPaymentMethod>("transfer");
  const [fromAccount, setFromAccount] = useState("");
  const [toAccount, setToAccount] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const into = ownerPurposeInto(purpose);
  const business = businesses.find((workspace) => String(workspace.id) === businessId);
  const from = into ? personal : business;
  const to = into ? business : personal;
  const currency = from?.base_currency ?? "NGN";
  const spaceName = (workspace?: { kind: string; name: string }) => (workspace ? (workspace.kind === "personal" ? "Personal" : workspace.name) : "—");

  const fromAccounts = useQuery({ queryKey: ["owner-transfer-acc", from?.id], queryFn: () => moneyApi.listAccounts({ workspaceId: from!.id }), enabled: Boolean(from) });
  const toAccounts = useQuery({ queryKey: ["owner-transfer-acc", to?.id], queryFn: () => moneyApi.listAccounts({ workspaceId: to!.id }), enabled: Boolean(to) });

  const submit = useMutation({
    mutationFn: () => personalApi.transferBetweenSpaces(anchorId, {
      from_workspace_id: from!.id,
      to_workspace_id: to!.id,
      from_money_account_id: Number(fromAccount),
      to_money_account_id: Number(toAccount),
      purpose,
      amount,
      currency,
      effective_date: date,
      notes: notes.trim() || undefined,
      reference: reference.trim() || undefined,
    }, idempotencyKey),
    onSuccess: () => {
      toast.success("Money moved. Both spaces are updated.");
      void queryClient.invalidateQueries({ queryKey: personalKeys.ownerTransfers() });
      router.push("/owner-transfers");
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Couldn't move the money"),
  });

  if (!canViewAll || !personal || businesses.length === 0) {
    return (
      <div className="mx-auto max-w-[1120px] pt-2">
        <Alert status="info" description="You need a personal space and a business you own to move money between them." />
      </div>
    );
  }

  const validateFirst = () => {
    const next: Record<string, string> = {};
    if (!amount || Number(amount) <= 0) next.amount = "Enter an amount";
    if (!date) next.date = "Choose a date";
    if (!business) next.business = "Choose a business";
    setErrors(next);
    return Object.keys(next).length === 0;
  };
  const validateSecond = () => {
    const next: Record<string, string> = {};
    if (!fromAccount) next.from = "Choose where it came from";
    if (!toAccount) next.to = "Choose where it went";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  return (
    <RecordFormFlow
      title="Move money"
      back={BACK}
      pending={submit.isPending}
      submitLabel="Move money"
      onSubmit={() => { if (validateSecond()) submit.mutate(); }}
      aside={
        <SummaryPanel
          rows={[
            { label: "What for", value: ownerPurposeLabel(purpose) },
            { label: "From", value: spaceName(from) },
            { label: "To", value: spaceName(to) },
            { label: "Date", value: date ? formatDate(date) : "—" },
          ]}
          total={{ label: "Amount", value: amount ? formatMinorAmount(String(Math.round(Number(amount) * 100)), currency, 2) : "—" }}
          note="Recorded in both spaces at once."
        />
      }
      steps={[
        {
          label: "What happened",
          validate: validateFirst,
          sections: [
            {
              title: "What is it for?",
              fields: (
                <ChoiceCards value={purpose} onChange={(next) => { setPurpose(next); setFromAccount(""); setToAccount(""); }}
                  options={OWNER_PURPOSES.map(({ key, label, description, icon }) => ({ key, label, description, icon }))} />
              ),
            },
            {
              title: "Amount and date",
              fields: (
                <div className="grid gap-4 sm:grid-cols-2">
                  {businesses.length > 1 ? (
                    <div className="sm:col-span-2">
                      <AppSelect label="Business" isRequired selectedKey={businessId || undefined} onSelectionChange={(key) => { setBusinessId(key); setFromAccount(""); setToAccount(""); }}
                        options={businesses.map((workspace) => ({ key: String(workspace.id), label: workspace.name }))} error={errors.business} />
                    </div>
                  ) : null}
                  <MoneyInput label="Amount" isRequired currency={currency} value={amount} onValueChange={setAmount} errorMessage={errors.amount} />
                  <AppInput label="Date" type="date" isRequired value={date} onChange={(event) => setDate(event.target.value)} errorMessage={errors.date} />
                </div>
              ),
            },
          ],
        },
        {
          label: "Accounts",
          validate: validateSecond,
          sections: [
            {
              title: `From ${spaceName(from)}`,
              fields: (
                <div className="grid gap-4 sm:grid-cols-2">
                  <PaymentMethodAccount accounts={fromAccounts.data} currency={currency} method={fromMethod} accountId={fromAccount} label="Paid from" isRequired
                    error={errors.from} onChange={(method, account) => { setFromMethod(method); setFromAccount(account); }} />
                </div>
              ),
            },
            {
              title: `Into ${spaceName(to)}`,
              fields: (
                <div className="grid gap-4 sm:grid-cols-2">
                  <PaymentMethodAccount accounts={toAccounts.data} currency={currency} method={toMethod} accountId={toAccount} label="Received in" isRequired
                    error={errors.to} onChange={(method, account) => { setToMethod(method); setToAccount(account); }} />
                </div>
              ),
            },
            {
              title: "Notes",
              fields: (
                <div className="grid gap-4">
                  <AppInput label="Reference" placeholder="e.g. Bank ref 12345" value={reference} onChange={(event) => setReference(event.target.value)} />
                  <AppTextarea label="Notes" rows={2} placeholder="Anything to remember" value={notes} onChange={(event) => setNotes(event.target.value)} />
                </div>
              ),
            },
          ],
        },
      ]}
    />
  );
}
