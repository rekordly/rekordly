"use client";

import { AppSelect } from "@/components/ui/app-select";
import {
  Lifebuoy,
  WarningCircle,
} from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { EmptyState, SectionHeader, StatusPill } from "@/components/ui/page";
import { bp16Api, bp16Keys } from "@/lib/settings-privacy-support";
import { useActiveWorkspace } from "@/stores/workspace-store";

export function SupportWorkspacePanel() {
  const scope = useActiveWorkspace();
  const activeWs = scope.active;
  const queryClient = useQueryClient();
  const casesQuery = useQuery({ queryKey: bp16Keys.supportCases(), queryFn: bp16Api.listSupportCases });

  const [category, setCategory] = useState("general_question");
  const [severity, setSeverity] = useState("SEV-3");
  const [summary, setSummary] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [diagnosticConsent, setDiagnosticConsent] = useState(true);

  const submitCase = useMutation({
    mutationFn: () =>
      bp16Api.createSupportCase({
        workspace_id: activeWs?.id,
        category,
        severity,
        summary,
        affected_module: "general",
        reference_id: referenceId,
        diagnostic_consent: diagnosticConsent,
        preferred_channel: "in_app",
      }),
    onSuccess: () => {
      setSummary("");
      setReferenceId("");
      toast.success("Support case created");
      void queryClient.invalidateQueries({ queryKey: bp16Keys.supportCases() });
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to submit support case"),
  });

  return (
    <div className="space-y-6">
      <Alert
        status="info"
        title="Security Notice — Support Hours: Mon–Fri 09:00–17:00 Africa/Lagos (WAT)"
        description="Rekordly support NEVER asks for OTPs, passwords, private keys, or full card numbers. No silent impersonation exists."
      />
      <DashboardCard>
        <SectionHeader
          title="Open Support Request"
          description={activeWs ? `Authorized workspace: ${activeWs.name} (${activeWs.kind})` : "Account-level support"}
        />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <AppSelect aria-label="Category" selectedKey={category} onSelectionChange={setCategory}
            options={[{ key: "general_question", label: "General question" }, { key: "posting_issue", label: "Accounting / posting issue" }, { key: "export_deletion", label: "Export or deletion" }, { key: "security_incident", label: "Security incident" }]} />
          <AppSelect aria-label="Severity" selectedKey={severity} onSelectionChange={setSeverity}
            options={[{ key: "SEV-3", label: "SEV-3 (Minor / question)" }, { key: "SEV-2", label: "SEV-2 (Workflow blocked)" }, { key: "SEV-1", label: "SEV-1 (Major failure)" }, { key: "SEV-0", label: "SEV-0 (Security / data integrity)" }]} />
          <input
            type="text"
            placeholder="Safe reference / error ID (optional)"
            value={referenceId}
            onChange={(e) => setReferenceId(e.target.value)}
            className="rounded-xl border border-default bg-background px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={diagnosticConsent} onChange={(e) => setDiagnosticConsent(e.target.checked)} />
            Attach metadata-only diagnostic bundle (no amounts or secrets)
          </label>
        </div>
        <textarea
          rows={3}
          placeholder="Describe the issue without passwords, OTPs, or card numbers..."
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="mt-3 w-full rounded-xl border border-default bg-background px-3 py-2 text-sm"
        />
        <div className="mt-3">
          <AppButton label="Submit support request" startContent={<Lifebuoy />} isLoading={submitCase.isPending} onPress={() => submitCase.mutate()} />
        </div>
      </DashboardCard>

      <DashboardCard>
        <SectionHeader title="Your Support Cases" description="Support cases are separate from product review queues." />
        {casesQuery.isPending ? <div className="mt-4 h-20 animate-pulse rounded-xl bg-default" /> : null}
        {!casesQuery.isPending && (casesQuery.data ?? []).length === 0 ? (
          <EmptyState icon={WarningCircle} title="No support cases" description="Submitted support cases and status updates appear here." />
        ) : null}
        <ul className="mt-3 divide-y divide-default">
          {(casesQuery.data ?? []).map((c) => (
            <li key={c.id} className="flex items-center justify-between py-2.5 text-sm">
              <div>
                <p className="font-medium text-foreground">
                  #{c.id} · {c.category} ({c.severity})
                </p>
                <p className="text-xs text-muted">{c.summary}</p>
              </div>
              <StatusPill tone="neutral">{c.status}</StatusPill>
            </li>
          ))}
        </ul>
      </DashboardCard>
    </div>
  );
}
