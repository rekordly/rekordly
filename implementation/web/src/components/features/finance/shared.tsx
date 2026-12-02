"use client";

import { keepPreviousInScope } from "@/lib/query-placeholder";
import { toast } from "@heroui/react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import type { ServerListControls } from "@/components/ui/data-view";
import { StatusPill, type StatusTone } from "@/components/ui/page";
import { capitalise } from "@/lib/format";
import { financeApi, formatMinorAmount, listRecords, moneyApi, moneyKeys, type RecordResource } from "@/lib/money";
import { createIdempotencyKey } from "@/lib/utils";
import { useUIStore } from "@/stores/ui-store";
import { useActiveWorkspace } from "@/stores/workspace-store";
import type { MinorAmount } from "@/types/finance";

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The date a number of days from today, as YYYY-MM-DD. */
export function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface WorkspaceInfo {
  workspaceId: number;
  currency: string;
  isBusiness: boolean;
}

/** Writes need one real workspace; "All spaces" is a read-only owner summary. */
export function WorkspaceGate({
  businessOnly = false,
  children,
}: {
  businessOnly?: boolean;
  children: (workspace: WorkspaceInfo) => ReactNode;
}) {
  const { active, mode, switchSpace } = useActiveWorkspace();

  if (!active) {
    return (
      <Alert
        status="info"
        title="Choose a space first"
        description="Switch to Personal or Business from the sidebar. All spaces is a read-only summary."
      />
    );
  }
  if (businessOnly && mode !== "business") {
    return (
      <div className="space-y-3">
        <Alert status="info" title="This is a business feature" description="Switch to your Business space to use it." />
        <AppButton label="Switch to Business" onPress={() => switchSpace("business")} />
      </div>
    );
  }
  return <>{children({ workspaceId: active.id, currency: active.base_currency, isBusiness: mode === "business" })}</>;
}

/** One workspace's list, searched and paged on the server by cursor. */
export function useRecords<T extends { id: number }>(resource: RecordResource, workspaceId: number, filters: Record<string, string | number | undefined> = {}, enabled = true) {
  const pageSize = useUIStore((state) => state.pageSize);
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setSubmittedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useInfiniteQuery({
    enabled,
    queryKey: [...moneyKeys.workspace(workspaceId), resource, submittedSearch, pageSize, filters],
    queryFn: ({ pageParam }) =>
      listRecords<T>(workspaceId, resource, { ...filters, limit: pageSize, search: submittedSearch || undefined, before_id: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage) => (lastPage.length === pageSize ? lastPage[lastPage.length - 1]?.id : undefined),
    placeholderData: keepPreviousInScope([...moneyKeys.workspace(workspaceId), resource]),
  });

  // A new search or page size starts again at page one.
  const listIdentity = JSON.stringify([workspaceId, resource, submittedSearch, pageSize, filters]);
  const [position, setPosition] = useState({ listIdentity, index: 0 });
  const pageIndex = position.listIdentity === listIdentity ? position.index : 0;
  const pages = query.data?.pages ?? [];
  const goTo = (index: number) => setPosition({ listIdentity, index });

  const onNext = async () => {
    if (pageIndex + 1 < pages.length) {
      goTo(pageIndex + 1);
      return;
    }
    const result = await query.fetchNextPage();
    // A full last page can be followed by nothing; stay put rather than show a blank page.
    if ((result.data?.pages.at(-1)?.length ?? 0) > 0) goTo(pageIndex + 1);
  };

  const controls: ServerListControls = {
    search,
    onSearchChange: setSearch,
    page: pageIndex + 1,
    hasPrevious: pageIndex > 0,
    hasNext: pageIndex + 1 < pages.length || query.hasNextPage,
    onPrevious: () => goTo(pageIndex - 1),
    onNext: () => void onNext(),
    isChanging: query.isFetchingNextPage || query.isPlaceholderData,
  };

  return { ...query, rows: pages[pageIndex] ?? [], controls };
}

/** A workspace write: one idempotency key per attempt, then fresh figures everywhere. */
export function useFinanceAction<TVariables, TResult = unknown>(
  workspaceId: number,
  run: (variables: TVariables, idempotencyKey: string) => Promise<TResult>,
  /** `success` can depend on the result (return null for no toast, e.g. when the action was queued offline). */
  options: { success: string | ((data: TResult) => string | null); onDone?: (data: TResult) => void; keepKeyOnError?: boolean },
) {
  const queryClient = useQueryClient();
  const idempotencyKey = useRef(createIdempotencyKey());
  return useMutation({
    mutationFn: (variables: TVariables) => run(variables, idempotencyKey.current),
    onSuccess: (data) => {
      idempotencyKey.current = createIdempotencyKey();
      const message = typeof options.success === "function" ? options.success(data) : options.success;
      if (message) toast.success(message);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      options.onDone?.(data);
    },
    onError: (error: Error) => {
      if (!options.keepKeyOnError) idempotencyKey.current = createIdempotencyKey();
      toast.danger(error.message);
    },
  });
}

export function useAccountOptions(workspaceId: number) {
  const accounts = useQuery({
    queryKey: moneyKeys.accounts(workspaceId),
    queryFn: () => moneyApi.listAccounts({ workspaceId }),
  });
  const options = (accounts.data ?? []).map((account) => ({
    key: String(account.id),
    label: `${account.name} · ${account.currency}`,
  }));
  return { ...accounts, options };
}

export function useContacts(workspaceId: number, kind: "customers" | "suppliers") {
  return useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "contacts", kind],
    queryFn: () => financeApi.listContacts(workspaceId, kind),
  });
}

export function useCategoryOptions(workspaceId: number, direction: string) {
  const categories = useQuery({
    queryKey: moneyKeys.categories(workspaceId, direction),
    queryFn: () => moneyApi.listCategories({ workspaceId, direction }),
  });
  return (categories.data ?? []).map((category) => ({ key: String(category.id), label: category.name }));
}

const STATUS_TONES: Readonly<Record<string, StatusTone>> = {
  paid: "success",
  posted: "success",
  approved: "success",
  accepted: "success",
  received: "success",
  fully_received: "success",
  closed: "success",
  completed: "success",
  active: "success",
  fulfilled: "success",
  fully_returned: "brand",
  returned: "brand",
  finalized: "accent",
  refund_pending: "warning",
  refund_later: "warning",
  partially_fulfilled: "warning",
  part_returned: "warning",
  acknowledged: "accent",
  converted: "accent",
  issued: "brand",
  sent: "brand",
  unpaid: "brand",
  open: "brand",
  submitted: "warning",
  pending: "warning",
  partially_paid: "warning",
  part_paid: "warning",
  part_refunded: "warning",
  refunded: "accent",
  void: "danger",
  on_hold: "warning",
  partially_received: "warning",
  partially_cancelled: "warning",
  reversed: "warning",
  draft: "neutral",
  expired: "neutral",
  voided: "danger",
  declined: "danger",
  rejected: "danger",
  disputed: "danger",
  cancelled: "danger",
  overdue: "danger",
};

export function StatusBadge({ status }: { status: string }) {
  return <StatusPill tone={STATUS_TONES[status] ?? "neutral"}>{capitalise(status.replace(/_/g, " "))}</StatusPill>;
}

const PRODUCT_KIND_META = {
  service: { label: "Service", tone: "brand" },
  non_stock: { label: "Non-stock", tone: "warning" },
  stock_tracked: { label: "Stock-tracked", tone: "success" },
} as const;

/** Reusable type pill for catalogue summaries, styled alongside status badges. */
export function TypeBadge({ type }: { type: string }) {
  const meta = PRODUCT_KIND_META[type as keyof typeof PRODUCT_KIND_META] ?? { label: capitalise(type.replace(/_/g, " ")), tone: "neutral" as const };
  return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
}

export function money(amount: MinorAmount, record: { currency: string; currency_exponent: number }): string {
  return formatMinorAmount(amount, record.currency, record.currency_exponent);
}
