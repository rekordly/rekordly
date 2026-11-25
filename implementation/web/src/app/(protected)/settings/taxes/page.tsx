"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { TaxesPanel } from "@/components/features/settings/taxes-panel";
import { Page, PageHeader } from "@/components/ui/page";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function TaxesPage() {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);

  return (
    <Page>
      <PageHeader title="Taxes" description="Manage tax settings for this business." />
      <WorkspaceGate businessOnly>
        {({ workspaceId }) => (
          <div className="max-w-3xl">
            <TaxesPanel key={workspaceId} workspaceId={workspaceId} canManage={canManage} />
          </div>
        )}
      </WorkspaceGate>
    </Page>
  );
}
