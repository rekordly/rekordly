"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { ChargePresetsPanel } from "@/components/features/settings/charge-presets-panel";
import { Page, PageHeader } from "@/components/ui/page";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function ChargePresetsPage() {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);

  return (
    <Page>
      <PageHeader title="Charges" description="Manage the charges you can apply to transactions." />
      <WorkspaceGate>
        {({ workspaceId }) => (
          <div className="max-w-3xl">
            <ChargePresetsPanel key={workspaceId} workspaceId={workspaceId} canManage={canManage} />
          </div>
        )}
      </WorkspaceGate>
    </Page>
  );
}
