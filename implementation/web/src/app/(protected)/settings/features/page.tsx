"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { WorkspaceFeaturesPanel } from "@/components/features/settings/workspace-features-panel";
import { SettingsPage } from "@/components/ui/settings";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function WorkspaceFeaturesPage() {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);

  return (
    <SettingsPage title="Features" description="Show only what you use. Sales, records and reports are always on.">
      <WorkspaceGate>
        {({ workspaceId }) => (
          <div>
            <WorkspaceFeaturesPanel key={workspaceId} workspaceId={workspaceId} canManage={canManage} />
          </div>
        )}
      </WorkspaceGate>
    </SettingsPage>
  );
}
