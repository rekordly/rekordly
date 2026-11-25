import type { ReactNode } from "react";

import { OnboardingRoute } from "@/components/auth/onboarding-route";
import { ProtectedRoute, RouteLoading } from "@/components/auth/route-guards";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Suspense } from "react";

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<RouteLoading />}>
      <ProtectedRoute>
        <OnboardingRoute>
          <main className="min-h-dvh bg-background text-foreground">
            <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
              <span className="inline-flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
                <img src="/logo.png" alt="" className="size-7 object-contain" />
                <span className="font-heading text-xl font-bold tracking-tight">Rekordly</span>
              </span>
              <ThemeToggle />
            </header>
            <div className="mx-auto max-w-5xl px-4 pb-12 sm:px-6">{children}</div>
          </main>
        </OnboardingRoute>
      </ProtectedRoute>
    </Suspense>
  );
}
