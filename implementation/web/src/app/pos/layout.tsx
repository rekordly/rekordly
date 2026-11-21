import { Suspense, type ReactNode } from "react";

import { ProtectedRoute, ShellLoading } from "@/components/auth/route-guards";

// The counter is full screen: no sidebar, its own top bar with an exit back to the app.
export default function PosLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellLoading />}>
      <ProtectedRoute fallback={<ShellLoading />}>{children}</ProtectedRoute>
    </Suspense>
  );
}
