"use client";

import { CalendarBlank, CheckCircle, FileText, HandCoins, PaperPlaneTilt, PencilSimple, Plus, ShareNetwork, XCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TradeDocumentShare } from "./finance-document-share";
import { useRouter } from "next/navigation";
import { usePermission } from "@/components/auth/can";
import { AppButton } from "@/components/ui/app-button";
import { KpiCard } from "@/components/ui/cards";
import { formatDate } from "@/lib/format";
import { jobsApi } from "@/lib/jobs";
import { financeApi, moneyKeys } from "@/lib/money";
import { DetailsPanel, DocumentActions, DocumentError, DocumentItemsCard, DocumentShell, DocumentSkeleton, ItemsTable, SummaryRow, trimQty } from "./document-page";
import { RecordStatus } from "./record-status";
import { money, useFinanceAction, WorkspaceGate } from "./shared";
import { useWorkspaceModules } from "@/lib/workspace-modules";

const back = { href: "/quotes", label: "Quotations" };

function QuoteDetail({ workspaceId, id }: { workspaceId: number; id: number }) {
  const router = useRouter();
  const [sharing, setSharing] = useState(false);
  const canWrite = usePermission(["invoices.create", "sales.create"]);
  const modules = useWorkspaceModules(workspaceId);
  const query = useQuery({
    queryKey: [...moneyKeys.workspace(workspaceId), "quote", id],
    queryFn: () => financeApi.getEstimate(workspaceId, id),
  });
  const setStage = useFinanceAction(workspaceId, (status: string) => financeApi.updateEstimateStatus(workspaceId, id, status), { success: "Quotation updated" });
  const start = useFinanceAction(workspaceId, async (_: void, key) => {
    const job = await jobsApi.startFromEstimate(workspaceId, id, key);
    router.push(`/jobs/${job.job.id}`);
  }, { success: "Job started" });
  if (query.isPending) return <DocumentSkeleton />;
  if (query.isError) return <DocumentError back={back} message={query.error.message} />;
  const { estimate, items } = query.data;
  const status = estimate.display_status || estimate.status;
  return <DocumentShell back={back} title={estimate.estimate_number} subtitle={estimate.customer_name}
    status={<RecordStatus record={estimate} />}
    actions={<DocumentActions
      primary={canWrite && status === "accepted" && modules.query.data && modules.isOn("jobs")
        ? <AppButton label="Start job" startContent={<Plus />} isLoading={start.isPending} onPress={() => start.mutate()} />
        : canWrite && status === "draft" ? <AppButton label="Edit draft" startContent={<PencilSimple />} onPress={() => router.push(`/quotes/${id}/edit`)} /> : undefined}
      more={[
        { key: "share", label: "Share quotation", icon: <ShareNetwork />, onClick: () => setSharing(true) },
        status === "draft" && canWrite && { key: "send", label: "Mark sent", icon: <PaperPlaneTilt />, onClick: () => setStage.mutate("sent") },
        status === "sent" && canWrite && { key: "accept", label: "Mark accepted", icon: <CheckCircle />, onClick: () => setStage.mutate("accepted") },
        Boolean(estimate.job_id) && { key: "job", label: "View job", icon: <FileText />, href: `/jobs/${estimate.job_id}` },
        Boolean(estimate.converted_invoice_id) && { key: "invoice", label: "View invoice", icon: <FileText />, href: `/invoices/${estimate.converted_invoice_id}` },
        status === "sent" && canWrite && { key: "decline", label: "Mark declined", icon: <XCircle />, danger: true, onClick: () => setStage.mutate("declined") },
      ]} />}
    kpis={<>
      <KpiCard tone="accent" icon={HandCoins} label="Quoted total" value={money(estimate.total_amount_minor, estimate)} />
      <KpiCard icon={FileText} label="Items" value={String(items.length)} />
      <KpiCard icon={CalendarBlank} label="Issued" value={formatDate(estimate.issue_date)} />
      <KpiCard icon={CalendarBlank} label="Expires" value={formatDate(estimate.expiry_date)} />
    </>}
    aside={<DetailsPanel><SummaryRow label="Status"><RecordStatus record={estimate} /></SummaryRow>
      {estimate.notes && <SummaryRow label="Notes">{estimate.notes}</SummaryRow>}
      {estimate.terms && <SummaryRow label="Terms">{estimate.terms}</SummaryRow>}
    </DetailsPanel>}>
    <DocumentItemsCard count={items.length} totals={[{ label: "Total", value: money(estimate.total_amount_minor, estimate), strong: true }]}>
      <ItemsTable rows={items} rowKey={(row) => row.id} empty="No items"
        columns={[
          { key: "item", label: "Item", render: (row) => row.description },
          { key: "quantity", label: "Qty", render: (row) => trimQty(row.quantity) },
          { key: "amount", label: "Total", align: "right", render: (row) => money(row.amount_minor, estimate) },
        ]} card={(row) => ({ title: row.description, sub: trimQty(row.quantity), amount: money(row.amount_minor, estimate) })} />
    </DocumentItemsCard>
    {sharing ? <TradeDocumentShare workspaceId={workspaceId} target={{ kind: "estimate", document: estimate }} onClose={() => setSharing(false)} /> : null}
  </DocumentShell>;
}

export function QuoteDetailPage({ id }: { id: number }) {
  return <WorkspaceGate businessOnly>{({ workspaceId }) => <QuoteDetail key={workspaceId} workspaceId={workspaceId} id={id} />}</WorkspaceGate>;
}
