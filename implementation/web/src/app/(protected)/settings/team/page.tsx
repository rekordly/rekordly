"use client";

import { WorkspaceGate } from "@/components/features/finance/shared";
import { MembersSettings } from "@/components/features/settings/team-settings";

export default function TeamMembersRoute() {
  return <WorkspaceGate>{(workspace) => <MembersSettings key={workspace.workspaceId} workspaceId={workspace.workspaceId} />}</WorkspaceGate>;
}
