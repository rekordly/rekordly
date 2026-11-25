"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { WorkspaceFeaturesPanel } from "@/components/features/settings/workspace-features-panel";
import { Page, PageHeader } from "@/components/ui/page";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function WorkspaceFeaturesPage() {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);

  return (
    <Page>
      <PageHeader title="Workspace features" description="Choose the features available in this workspace." />
      <WorkspaceGate>
        {({ workspaceId }) => (
          <div className="max-w-3xl">
            <WorkspaceFeaturesPanel key={workspaceId} workspaceId={workspaceId} canManage={canManage} />
          </div>
        )}
      </WorkspaceGate>
    </Page>
  );
}
