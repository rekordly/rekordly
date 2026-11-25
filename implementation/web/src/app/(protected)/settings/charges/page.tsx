"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { ChargePresetsPanel } from "@/components/features/settings/charge-presets-panel";
import { SettingsPage } from "@/components/ui/settings";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function ChargePresetsPage() {
  const scope = useActiveWorkspace();
  const canManage = hasWorkspacePermission(scope, PERMISSIONS.SETTINGS_MANAGE);

  return (
    <SettingsPage title="Charges" description="Bank and transfer fees suggested when you record a payment. Nothing is charged on its own.">
      <WorkspaceGate>
        {({ workspaceId }) => (
          <div>
            <ChargePresetsPanel key={workspaceId} workspaceId={workspaceId} canManage={canManage} />
          </div>
        )}
      </WorkspaceGate>
    </SettingsPage>
  );
}
