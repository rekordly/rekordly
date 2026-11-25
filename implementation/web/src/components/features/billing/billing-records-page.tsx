"use client";

import { AppSelect } from "@/components/ui/app-select";
import { toast } from "@heroui/react";
import { Check, DownloadSimple, FileText, Receipt, ShieldCheck, SquaresFour, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { SettingsPage, SettingsPanel } from "@/components/ui/settings";
import { CardSkeleton } from "@/components/ui/cards";
import { planName } from "@/lib/billing-plans";
import { PLAN_FEATURE_GROUPS, entitlementRowValue } from "@/lib/plan-features";
import { RecordCard } from "@/components/ui/record-card";
import { billingApi, billingKeys } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import { formatMinorAmount } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { BillingDocument, BillingTransaction } from "@/types/billing";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

function BillingTransactionsContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const canViewDocs = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW_DOCUMENTS);
  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewDocs,
  });
  const subjectId = subjectQ.data?.subject.id;
  const txQ = useQuery({
    queryKey: billingKeys.transactions(subjectId ?? 0),
    queryFn: () => billingApi.listTransactions(subjectId!),
    enabled: Boolean(subjectId) && canViewDocs,
  });

  if (!canViewDocs) {
    return (
      <SettingsPage title="Payments">
        <Alert status="error" title="Permission required" description="Staff cannot view billing instruments or receipts by default (billing.view_documents required)." />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Payments">
      <DataView<BillingTransaction>
        selectable={false}
        title="Transactions"
        rows={txQ.data ?? []}
        rowKey={(t) => t.id}
        isLoading={txQ.isPending}
        isError={txQ.isError}
        searchPlaceholder="Search type, reference or status"
        getSearchText={(t) => `${t.tx_type} ${t.provider_ref ?? ""} ${t.status}`}
        columns={[
          { key: "date", label: "Date", render: (t) => formatDate(t.created_at) },
          { key: "type", label: "Type", render: (t) => t.tx_type },
          { key: "ref", label: "Reference", render: (t) => <span className="font-mono text-xs">{t.provider_ref || "—"}</span> },
          { key: "amt", label: "Amount", align: "right", render: (t) => formatMinorAmount(t.amount_minor, t.currency, 2) },
          { key: "status", label: "Status", render: (t) => <StatusPill tone={t.status === "succeeded" ? "success" : "warning"}>{t.status}</StatusPill> },
        ]}
        renderCard={(t) => (
          <RecordCard
            icon={<Receipt size={18} weight="duotone" />}
            reference={formatDate(t.created_at)}
            title={`${t.tx_type} · ${t.provider_ref || "internal"}`}
            amount={formatMinorAmount(t.amount_minor, t.currency, 2)}
            status={<StatusPill tone={t.status === "succeeded" ? "success" : "warning"}>{t.status}</StatusPill>}
          />
        )}
        empty={<EmptyState icon={Receipt} title="No billing transactions" description="No subscription charges have occurred yet." />}
      />
    </SettingsPage>
  );
}

function BillingDocumentsContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const canViewDocs = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW_DOCUMENTS);
  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewDocs,
  });
  const subjectId = subjectQ.data?.subject.id;
  const docsQ = useQuery({
    queryKey: billingKeys.documents(subjectId ?? 0),
    queryFn: () => billingApi.listDocuments(subjectId!),
    enabled: Boolean(subjectId) && canViewDocs,
  });

  if (!canViewDocs) {
    return (
      <SettingsPage title="Receipts">
        <Alert status="error" title="Permission required" description="Staff cannot view billing documents (billing.view_documents required)." />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Receipts">
      <DataView<BillingDocument>
        selectable={false}
        title="Documents"
        rows={docsQ.data ?? []}
        rowKey={(d) => d.id}
        isLoading={docsQ.isPending}
        isError={docsQ.isError}
        searchPlaceholder="Search document number or type"
        getSearchText={(d) => `${d.document_number} ${d.document_type}`}
        columns={[
          { key: "num", label: "Document #", render: (d) => <span className="font-mono text-xs">{d.document_number}</span> },
          { key: "type", label: "Type", render: (d) => d.document_type },
          { key: "period", label: "Service period", render: (d) => d.service_period },
          { key: "total", label: "Total", align: "right", render: (d) => formatMinorAmount(d.total_minor, d.currency, 2) },
          {
            key: "dl",
            label: "",
            align: "right",
            render: (d) => (
              <a href={`/api/v1/billing-documents/${d.id}/download`} target="_blank" rel="noreferrer">
                <AppButton size="sm" variant="ghost" startContent={<DownloadSimple size={14} />} label="Download" />
              </a>
            ),
          },
        ]}
        renderCard={(d) => (
          <RecordCard
            icon={<FileText size={18} weight="duotone" />}
            reference={d.service_period}
            title={d.document_number}
            amount={formatMinorAmount(d.total_minor, d.currency, 2)}
            status={<StatusPill tone="neutral">{d.document_type}</StatusPill>}
          />
        )}
        empty={<EmptyState icon={FileText} title="No billing documents yet" description="Receipts appear after verified subscription payments." />}
      />
    </SettingsPage>
  );
}

function DowngradeImpactContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const queryClient = useQueryClient();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.BILLING_MANAGE_PLAN);
  const [targetPlanId, setTargetPlanId] = useState<string>("");

  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });
  const plansQ = useQuery({
    queryKey: billingKeys.plans(),
    queryFn: () => billingApi.listPlans({ is_addon: false }),
    enabled: canViewBilling,
  });

  const subjectId = subjectQ.data?.subject.id;
  const currentPlanId = subjectQ.data?.subscription.plan_version_id;
  const candidates = (plansQ.data ?? []).filter((plan) =>
    plan.id !== currentPlanId && String(plan.price_minor) === "0" &&
    (plan.plan_code === "free" || plan.subject_type === subjectQ.data?.subject.subject_type),
  );
  const resolvedTarget = candidates.find((plan) => String(plan.id) === targetPlanId)?.id ?? candidates[0]?.id ?? 0;

  const impactQ = useQuery({
    queryKey: ["bp13", "downgrade-impact", subjectId, resolvedTarget],
    queryFn: () => billingApi.getDowngradeImpact(subjectId!, resolvedTarget),
    enabled: Boolean(subjectId && resolvedTarget),
  });

  const changeMut = useMutation({
    mutationFn: () => billingApi.changePlan(subjectId!, { target_plan_version_id: resolvedTarget, accept_downgrade: true }, `dg-${subjectId}-${Date.now()}`),
    onSuccess: (subscription) => {
      const effectiveDate = subscription.paid_through_at;
      toast.success(subscription.plan_version_id !== resolvedTarget && effectiveDate
        ? `Downgrade scheduled for ${new Date(effectiveDate).toLocaleDateString()}.`
        : "Plan updated.");
      void queryClient.invalidateQueries({ queryKey: billingKeys.workspaceSubject(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription(subjectId!) });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Plan change failed"),
  });

  if (!canViewBilling) {
    return (
      <SettingsPage title="Downgrade preview">
        <Alert status="error" title="Permission required" description="You lack billing.view permission." />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage
      title="Downgrade preview"
      actions={
        <Link href="/reports/accounting">
          <AppButton variant="tertiary" label="Export all records" />
        </Link>
      }
    >

      <div className="rounded-xl border border-default-200 bg-content1 p-4 space-y-3">
        <label className="block text-sm space-y-1">
          <span>Target plan version</span>
          <AppSelect aria-label="Plan" selectedKey={String(resolvedTarget)} onSelectionChange={setTargetPlanId}
            options={candidates.map((plan) => ({ key: String(plan.id), label: `${plan.display_name} (v${plan.version}) — ${formatMinorAmount(plan.price_minor, plan.currency, 2)}` }))} className="w-full max-w-sm" />
        </label>

        {subjectQ.isError || plansQ.isError ? (
          <Alert status="error" description="Unable to load downgrade options." />
        ) : subjectQ.isPending || plansQ.isPending ? (
          <p className="text-sm text-default-500">Loading downgrade options…</p>
        ) : !resolvedTarget ? (
          <p className="text-sm text-default-500">No downgrade options are available for your current plan.</p>
        ) : impactQ.isPending ? (
          <p className="text-sm text-default-500">Calculating excess resources and preserved history...</p>
        ) : impactQ.isError ? (
          <Alert status="error" description="Unable to load downgrade impact." />
        ) : impactQ.data ? (
          <div className="space-y-3">
            <Alert status="info" title="Preservation guarantee" description={impactQ.data.preserved_guarantee} />
            {impactQ.data.excess_items.length === 0 ? (
              <Alert status="success" description="All active resources fit within the target plan limits." />
            ) : (
              <div className="space-y-2">
                {impactQ.data.excess_items.map((item) => (
                  <div key={item.resource_type} className="rounded-lg border p-3 text-sm">
                    <div className="flex justify-between font-medium">
                      <span className="font-mono text-xs">{item.resource_type}</span>
                      <span>
                        {item.current_count} active / {item.target_limit} limit ({item.excess_count} excess)
                      </span>
                    </div>
                    <p className="text-xs text-default-500 mt-1">{item.preservation}</p>
                  </div>
                ))}
              </div>
            )}
            {canManage ? (
              <AppButton
                variant="secondary"
                startContent={<WarningCircle size={16} />}
                label="Confirm plan change with preservation"
                isLoading={changeMut.isPending}
                onPress={() => changeMut.mutate()}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </SettingsPage>
  );
}

function EntitlementsMatrixContent({ workspaceId }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const canViewBilling = hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const subjectQ = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId),
    enabled: canViewBilling,
  });
  const subjectId = subjectQ.data?.subject.id;
  const snapQ = useQuery({
    queryKey: billingKeys.subscription(subjectId ?? 0),
    queryFn: () => billingApi.getSubscription(subjectId!),
    enabled: Boolean(subjectId),
  });

  if (!canViewBilling) {
    return (
      <SettingsPage title="Plan features">
        <Alert status="error" title="Permission required" description="Ask the owner for billing access." />
      </SettingsPage>
    );
  }

  const features = snapQ.data?.features;
  const plan = snapQ.data?.plan;
  const groups = PLAN_FEATURE_GROUPS.map((group) => ({ ...group, rows: group.rows.filter((row) => row.always || entitlementRowValue(features, row) !== undefined) }))
    .filter((group) => group.rows.length > 0);
  const [limits, ...rest] = groups;

  return (
    <SettingsPage
      title="Plan features"
      actions={<Link href="/plans"><AppButton size="sm" startContent={<SquaresFour size={15} />} label="Compare plans" /></Link>}
    >
      {snapQ.isError ? <Alert status="error" description="Couldn't load your plan." /> : null}
      {snapQ.isPending ? (
        <><CardSkeleton lines={4} /><CardSkeleton lines={4} /></>
      ) : !features ? (
        <EmptyState icon={ShieldCheck} title="No plan loaded" description="Open a workspace to see its plan." />
      ) : (
        <>
          {limits && limits.title === "Overview" ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {limits.rows.map((row) => {
                const value = entitlementRowValue(features, row);
                return (
                  <div key={row.label} className="rounded-2xl border border-border bg-surface px-4 py-3.5">
                    <p className="text-[12.5px] text-muted">{row.label}</p>
                    <p className="mt-1 text-[20px] font-semibold tabular">
                      {typeof value === "number" ? (value < 0 ? "Unlimited" : row.format ? row.format(value) : value.toLocaleString()) : "—"}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
          {(limits && limits.title === "Overview" ? rest : groups).map((group) => (
            <SettingsPanel key={group.title} title={group.title}>
              <ul className="grid border-t border-separator sm:grid-cols-2 sm:gap-x-8">
                {group.rows.map((row) => {
                  const value = entitlementRowValue(features, row);
                  const on = typeof value === "boolean" ? value : typeof value === "number" ? value !== 0 : false;
                  return (
                    <li key={row.label} className="flex items-center justify-between gap-3 border-b border-separator py-2.5 text-[13.5px]">
                      <span className={on ? "" : "text-muted"}>{row.label}</span>
                      {typeof value === "number" && value !== 0 ? (
                        <span className="font-medium tabular">{value < 0 ? "Unlimited" : row.format ? row.format(value) : value.toLocaleString()}</span>
                      ) : on ? (
                        <span className="grid size-5 place-items-center rounded-full bg-success/15 text-success" aria-label="Included"><Check size={11} weight="bold" /></span>
                      ) : (
                        <Link href="/plans" className="text-[12px] font-semibold text-primary hover:underline">Upgrade</Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </SettingsPanel>
          ))}
          {plan ? <p className="text-[12.5px] text-muted">On {planName(plan)}.</p> : null}
        </>
      )}
    </SettingsPage>
  );
}

export function BillingTransactionsPage() {
  return <WorkspaceGate>{(ws) => <BillingTransactionsContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}

export function BillingDocumentsPage() {
  return <WorkspaceGate>{(ws) => <BillingDocumentsContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}

export function BillingDowngradePage() {
  return <WorkspaceGate>{(ws) => <DowngradeImpactContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}

export function EntitlementsMatrixPage() {
  return <WorkspaceGate>{(ws) => <EntitlementsMatrixContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
