"use client";

import { ArrowDownLeft, ArrowUpRight, ArrowsLeftRight, CalendarBlank, Eye, Paperclip, Plus, Receipt } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { useState } from "react";

import Link from "next/link";
import { useUIStore } from "@/stores/ui-store";
import { HeaderActions } from "@/components/ui/actions-menu";
import { AppInput } from "@/components/ui/app-input";
import { FilterDropdown } from "@/components/ui/filter-dropdown";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { KpiCard, KpiRow } from "@/components/ui/cards";
import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, Page, PageHeader, StatusPill } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import type { PersonalActivityItem } from "@/types/personal-finance";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const ACTIVITY_TABS = [
  { key: "all", label: "All" },
  { key: "income", label: "Income" },
  { key: "expenses", label: "Expenses" },
  { key: "transfers", label: "Transfers" },
  { key: "loans", label: "Loans" },
  { key: "investments", label: "Investments" },
  { key: "assets", label: "Assets" },
  { key: "drafts", label: "Drafts / Needs review" },
] as const;

type ActivityTab = (typeof ACTIVITY_TABS)[number]["key"];

function PersonalActivityContent({ workspaceId }: WorkspaceInfo) {
  const openRecordPicker = useUIStore((state) => state.openRecordPicker);
  const canWrite = usePermission("money.create");
  const [tab, setTab] = useState<ActivityTab>("all");
  const [cursors, setCursors] = useState<Array<{ date: string; id: number } | undefined>>([undefined]);
  const cursor = cursors.at(-1);
  const reset = () => setCursors([undefined]);
  const now = new Date();
  const [fromDate, setFromDate] = useState(format(subDays(now, 30), "yyyy-MM-dd"));
  const [toDate, setToDate] = useState(format(now, "yyyy-MM-dd"));

  const activity = useQuery({
    queryKey: [...personalKeys.activity(workspaceId, tab, fromDate, toDate), cursor?.date ?? "", cursor?.id ?? 0],
    queryFn: () =>
      personalApi.listActivity(workspaceId, {
        tab,
        from_date: fromDate,
        to_date: toDate,
        cursor_date: cursor?.date,
        cursor_id: cursor?.id,
        limit: 25,
      }),
  });

  const isDrafts = tab === "drafts";
  const rows = activity.data?.items ?? [];
  const drafts = activity.data?.drafts ?? [];

  const control = <div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto md:flex-nowrap">
    <FilterDropdown label="Type" options={ACTIVITY_TABS} value={tab} onChange={(value) => { setTab(value as ActivityTab); reset(); }} />
    <div className="flex min-w-0 flex-wrap gap-2">
      <div className="w-36">
        <AppInput type="date" aria-label="From date" size="sm" value={fromDate}
          onChange={(event) => { setFromDate(event.target.value); reset(); }} />
      </div>
      <div className="w-36">
        <AppInput type="date" aria-label="To date" size="sm" value={toDate}
          onChange={(event) => { setToDate(event.target.value); reset(); }} />
      </div>
    </div>
  </div>;
  const recordHref = (record: PersonalActivityItem) => (tab !== "income" && tab !== "expenses") || record.direction === "transfer" ? undefined
    : `/${record.direction === "money_in" ? "income" : "expenses"}/${record.id}`;
  const recordActions = (record: PersonalActivityItem) => {
    const href = recordHref(record);
    return href ? <AppRowActions items={[{ key: "view", icon: <Eye />, label: record.direction === "money_in" ? "View income" : "View expense", href }]} /> : null;
  };
  const count = (direction?: PersonalActivityItem["direction"]) => !activity.data || isDrafts ? "—"
    : String(rows.filter((record) => !direction || record.direction === direction).length);

  return (
    <Page>
      <PageHeader title="Activity" description="Bounded personal ledger activity. Drafts never affect posted balances."
        actions={canWrite && <HeaderActions primary={<AppButton startContent={<Plus />} label="New record" onPress={() => openRecordPicker()} />} />} />
      <KpiRow>
        <KpiCard tone="accent" icon={CalendarBlank} label={isDrafts ? "Drafts on this page" : "Records on this page"} loading={activity.isPending} value={isDrafts && activity.data ? String(drafts.length) : count()} />
        <KpiCard icon={ArrowDownLeft} label="Income records" loading={activity.isPending} value={count("money_in")} />
        <KpiCard icon={ArrowUpRight} label="Expense records" loading={activity.isPending} value={count("money_out")} />
        <KpiCard icon={ArrowsLeftRight} label="Transfers" loading={activity.isPending} value={count("transfer")} />
      </KpiRow>

      {isDrafts ? (
        <DataView
          selectable={false}
          title="Drafts needing review"
          filters={control}
          rows={drafts}
          rowKey={(d) => d.id}
          isLoading={activity.isPending}
          isError={activity.isError}
          searchPlaceholder="Search draft purpose or status"
          getSearchText={(row) => `${row.purpose.replaceAll("_", " ")} ${row.state.replaceAll("_", " ")}`}
          columns={[
            { key: "purpose", label: "Draft", render: (d) => <span className="font-medium capitalize">{d.purpose.replace(/_/g, " ")}</span> },
            { key: "date", label: "Effective date", render: (d) => <span className="text-xs text-muted">{formatDate(d.effective_date)}</span> },
            { key: "amount", label: "Amount", align: "right", render: (d) => <span className="tabular">{formatMinorAmount(d.amount_minor, d.currency, d.currency_exponent)}</span> },
            { key: "state", label: "Status", render: (d) => <StatusPill tone="warning">{d.state.replace(/_/g, " ")}</StatusPill> },
          ]}
          renderCard={(d) => (
            <RecordCard
              icon={<Receipt size={18} weight="duotone" aria-hidden="true" />}
              reference={formatDate(d.effective_date)}
              title={d.purpose.replace(/_/g, " ")}
              amount={formatMinorAmount(d.amount_minor, d.currency, d.currency_exponent)}
              status={<StatusPill tone="warning">{d.state.replace(/_/g, " ")}</StatusPill>}
            />
          )}
          empty={
            <EmptyState
              icon={Receipt}
              title="No drafts needing review"
              description="Saved or AI-assisted drafts appear here before confirmation."
            />
          }
        />
      ) : (
        <>
          <DataView
            selectable={false}
            title="Personal activity"
            filters={control}
            rows={rows}
            rowKey={(r) => r.id}
            isLoading={activity.isPending}
            isError={activity.isError}
            searchPlaceholder="Search activity on this page"
            getSearchText={(row) => `${row.category_name ?? row.purpose.replaceAll("_", " ")} ${row.account_name ?? ""} ${row.destination_account_name ?? ""}`}
            columns={[
              {
                key: "purpose",
                label: "Description",
                render: (r) => (
                  <div className="min-w-0">
                    <p className="font-medium text-foreground capitalize">
                      {recordHref(r) ? <Link href={recordHref(r)!} className="hover:underline">
                        {r.category_name ?? r.purpose.replace(/_/g, " ")}
                      </Link> : r.category_name ?? r.purpose.replace(/_/g, " ")}
                    </p>
                    <p className="text-xs text-muted">
                      {r.account_name ?? "Account"}
                      {r.destination_account_name ? ` -> ${r.destination_account_name}` : ""}
                      {r.counterparty_name ? ` · ${r.counterparty_name}` : ""}
                    </p>
                  </div>
                ),
              },
              { key: "date", label: "Date", render: (r) => <span className="text-xs text-muted">{formatDate(r.effective_date)}</span> },
              {
                key: "amount",
                label: "Amount",
                align: "right",
                render: (r) => (
                  <span className="tabular font-semibold">
                    {formatMinorAmount(r.amount_minor, r.currency, r.currency_exponent)}
                  </span>
                ),
              },
              {
                key: "status",
                label: "Status",
                render: (r) => (
                  <div className="flex items-center gap-1.5">
                    <StatusPill tone={r.status === "posted" ? "success" : "neutral"}>{r.status}</StatusPill>
                    {r.attachment_count > 0 ? <Paperclip size={14} className="text-muted" aria-label="Has attachment" /> : null}
                  </div>
                ),
              },
              { key: "actions", label: "", align: "right", render: recordActions },
            ]}
            renderCard={(r) => (
              <RecordCard
                icon={<Receipt size={18} weight="duotone" aria-hidden="true" />}
                actions={recordActions(r)}
                reference={`${formatDate(r.effective_date)} · ${r.account_name ?? "Account"}`}
                title={r.category_name ?? r.purpose.replace(/_/g, " ")}
                amount={formatMinorAmount(r.amount_minor, r.currency, r.currency_exponent)}
                status={<StatusPill tone={r.status === "posted" ? "success" : "neutral"}>{r.status}</StatusPill>}
              />
            )}
            empty={
              <EmptyState
                icon={Receipt}
                title="No personal activity in this filter"
                description="Change the dates or record something."
              />
            }
          />
          {(cursors.length > 1 || activity.data?.next_cursor) && (
            <div className="flex justify-end gap-2">
              <AppButton size="sm" variant="ghost" label="Previous" isDisabled={cursors.length === 1}
                onPress={() => setCursors((pages) => pages.slice(0, -1))} />
              <AppButton size="sm" variant="secondary" label="Next" isDisabled={!activity.data?.next_cursor || activity.isFetching}
                onPress={() => { if (activity.data?.next_cursor) setCursors((pages) => [...pages, activity.data.next_cursor]); }} />
            </div>
          )}
        </>
      )}
    </Page>
  );
}

export function PersonalActivityPage() {
  return (
    <WorkspaceGate>
      {(info) => <PersonalActivityContent {...info} />}
    </WorkspaceGate>
  );
}
