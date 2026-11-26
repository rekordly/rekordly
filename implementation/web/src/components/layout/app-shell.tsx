"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { CommandMenu } from "./command-menu";
import { NetworkBanner } from "./network-banner";
import { QuickRecordDrawer } from "./quick-record-drawer";
import { TourSpotlight } from "./tour-spotlight";
import { Sidebar } from "./sidebar";
import { WorkspaceRouteGuard } from "./workspace-route-guard";
import { MobileBar } from "./topbar";

/** The signed-in frame. Session checks happen in ProtectedRoute before this renders. */
export function AppShell({ children }: { children: ReactNode }) {
  // The AI chat is full screen, like the POS: its chat history takes the sidebar's place.
  const fullScreen = usePathname() === "/capture";
  if (fullScreen) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-background">
        <WorkspaceRouteGuard />
        <NetworkBanner />
        <main className="flex min-h-0 flex-1 flex-col">{children}</main>
        <CommandMenu />
        <QuickRecordDrawer />
      </div>
    );
  }
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <WorkspaceRouteGuard />
      <NetworkBanner />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          <MobileBar />
          <main className="flex flex-1 flex-col px-4 pt-4 pb-10 sm:px-6 lg:px-8 lg:pt-6">{children}</main>
        </div>
      </div>
      <CommandMenu />
      <QuickRecordDrawer />
      <TourSpotlight />
    </div>
  );
}
