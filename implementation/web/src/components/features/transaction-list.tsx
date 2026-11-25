"use client";

import { ArrowDownLeft, ArrowUpRight, ArrowsLeftRight, Eye, Plus, Receipt, Sparkle, Trash, UploadSimple } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";

import { HeaderActions } from "@/components/ui/actions-menu";
import { AppButton } from "@/components/ui/app-button";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataView } from "@/components/ui/data-view";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { moneyApi } from "@/lib/money";
import { useNavigation } from "@/components/layout/use-navigation";
import type { MoneyTransaction } from "@/types/finance";

import { money, StatusBadge, useFinanceAction, useRecords, WorkspaceGate, type WorkspaceInfo } from "./finance/shared";
import { PageStats } from "./finance/page-stats";

const DIRECTION_STYLE = {
  money_in: { icon: ArrowDownLeft, box: "bg-primary-soft text-primary", sign: "+" },
  money_out: { icon: ArrowUpRight, box: "bg-danger-soft text-danger", sign: "−" },
  transfer: { icon: ArrowsLeftRight, box: "bg-secondary-soft text-secondary-soft-foreground", sign: "" },
} as const;

function TransactionsContent({ workspaceId, currency }: WorkspaceInfo) {
  const [voiding, setVoiding] = useState<MoneyTransaction | null>(null);
  const aiOn = useNavigation().addActions.some((action) => action.key === "capture");
  const newRecord = aiOn
    ? <Link href="/capture"><AppButton startContent={<Sparkle weight="fill" />} label="Record with AI" /></Link>
    : <Link href="/transactions/new"><AppButton startContent={<Plus weight="bold" />} label="New record" /></Link>;
  const [direction, setDirection] = useState("all");
  const transactions = useRecords<MoneyTransaction>("transactions", workspaceId, { direction: direction === "all" ? undefined : direction });

  const voidTransaction = useFinanceAction(
    workspaceId,
    (transaction: MoneyTransaction, idempotencyKey: string) =>
      moneyApi.voidTransaction({ workspaceId, idempotencyKey, id: transaction.id, reason: "Corrected from transaction history" }),
    { success: "Record voided", onDone: () => setVoiding(null) },
  );

  const amount = (row: MoneyTransaction) => `${DIRECTION_STYLE[row.direction].sign}${money(row.amount_minor, row)}`;
  const actions = (row: MoneyTransaction) => (
    <AppRowActions
      ariaLabel="Record actions"
      items={[
        {
          key: "view",
          label: "View record",
          icon: <Eye size={16} aria-hidden="true" />,
          href: row.direction === "money_in" ? `/income/${row.id}` : `/expenses/${row.id}`,
          disabled: row.direction === "transfer",
        },
        {
          key: "void",
          label: "Void record",
          icon: <Trash size={16} aria-hidden="true" />,
          danger: true,
          disabled: row.status !== "posted",
          onClick: () => setVoiding(row),
        },
      ]}
    />
  );

  return (
    <Page>
      <PageHeader
        title="Records"
        description="Money that came in, went out, or moved between your accounts."
        actions={<HeaderActions primary={newRecord} items={[
          { key: "expense", label: "Record expense", icon: <ArrowUpRight />, href: "/expenses/new" },
          { key: "income", label: "Record income", icon: <ArrowDownLeft />, href: "/income/new" },
          { key: "transfer", label: "Move money", icon: <ArrowsLeftRight />, href: "/transfers/new" },
          { key: "import", label: "Import from CSV", icon: <UploadSimple />, href: "/transactions/import" },
        ]} />}
      />
      <PageStats kind="records" workspaceId={workspaceId} currency={currency} />

      <DataView<MoneyTransaction>
        selectable={false}
        title="Records"
        rows={transactions.rows}
        rowKey={(row) => row.id}
        isLoading={transactions.isPending}
        isError={transactions.isError}
        server={transactions.controls}
        searchPlaceholder="Search description or name"
        filters={<FilterDropdown label="Type" value={direction} onChange={setDirection} options={[
          { key: "all", label: "All" }, { key: "money_in", label: "Income" },
          { key: "money_out", label: "Expense" }, { key: "transfer", label: "Transfer" },
        ]} />}
        empty={
          <EmptyState
            icon={Receipt}
            title={direction === "all" ? "No transactions yet" : "No records of this type"}
            description={direction === "all" ? "Record your first income, expense, or transfer to start the history." : "Choose another type to see more records."}
            action={direction === "all" ? newRecord : undefined}
          />
        }
        columns={[
          {
            key: "purpose",
            label: "Description",
            render: (row) => {
              const Icon = DIRECTION_STYLE[row.direction].icon;
              return (
                <span className="flex items-center gap-3">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${DIRECTION_STYLE[row.direction].box}`}>
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  {row.direction === "transfer"
                    ? <span className="font-medium text-foreground">{row.purpose || "Record"}</span>
                    : <Link href={`/${row.direction === "money_in" ? "income" : "expenses"}/${row.id}`} className="font-medium text-foreground hover:underline">{row.purpose || "Record"}</Link>}
                </span>
              );
            },
          },
          { key: "party", label: "Customer or supplier", render: (row) => row.counterparty_name || "—" },
          { key: "date", label: "Date", render: (row) => formatDate(row.effective_date) },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.status} /> },
          { key: "amount", label: "Amount", align: "right", render: (row) => <span className="tabular font-semibold">{amount(row)}</span> },
          { key: "actions", label: "", align: "right", render: actions },
        ]}
        renderCard={(row) => {
          const Icon = DIRECTION_STYLE[row.direction].icon;
          return (
            <RecordCard
              icon={<Icon size={18} aria-hidden="true" />}
              iconClassName={DIRECTION_STYLE[row.direction].box}
              reference={row.reference || `#${row.id}`}
              title={row.purpose || "Record"}
              amount={amount(row)}
              status={<StatusBadge status={row.status} />}
              meta={[
                { label: "With", value: row.counterparty_name || "—" },
                { label: "Date", value: formatDate(row.effective_date) },
              ]}
              actions={actions(row)}
            />
          );
        }}
      />

      <ConfirmDialog
        isOpen={voiding !== null}
        onOpenChange={(open) => !open && setVoiding(null)}
        title="Void this record?"
        description="It stays in history as voided. This can't be undone."
        confirmLabel="Void record"
        isLoading={voidTransaction.isPending}
        onConfirm={() => voiding && voidTransaction.mutate(voiding)}
      />
    </Page>
  );
}

export function TransactionList() {
  return (
    <WorkspaceGate>
      {(workspace) => (
        <TransactionsContent key={workspace.workspaceId} {...workspace} />
      )}
    </WorkspaceGate>
  );
}
