"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { RolesSettings } from "@/components/features/settings/team-settings";

export default function RolesRoute() {
  return <WorkspaceGate>{(workspace) => <RolesSettings key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}</WorkspaceGate>;
}
