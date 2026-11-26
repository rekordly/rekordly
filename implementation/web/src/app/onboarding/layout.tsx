import { CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { Suspense, type ReactNode } from "react";

import { OnboardingRoute } from "@/components/auth/onboarding-route";
import { ProtectedRoute, RouteLoading } from "@/components/auth/route-guards";
import { ThemeToggle } from "@/components/ui/theme-toggle";

const POINTS = [
  "Tell us what you keep track of",
  "We switch on only what you need",
  "Pick a plan. Change it any time",
];

// Same frame as sign-in: the green brand panel on the left (large screens),
// the step on the right. The panel explains setup instead of the product.
export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<RouteLoading />}>
      <ProtectedRoute>
        <OnboardingRoute>
          <div className="relative flex min-h-dvh w-full flex-col overflow-x-hidden bg-background text-foreground md:h-dvh md:flex-row md:overflow-hidden">
            <aside aria-label="Setting up Rekordly" className="hidden flex-col justify-between bg-brand-panel p-12 text-brand-panel-foreground md:flex md:h-dvh md:w-[44%] md:shrink-0">
              <div className="flex items-center gap-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
                <img src="/logo.png" alt="" className="size-8 rounded-lg" />
                <span className="font-heading text-lg font-bold tracking-tight">Rekordly</span>
              </div>
              <div className="max-w-md">
                <h1 className="text-[28px] leading-[1.2] font-semibold tracking-[-0.02em]">Let&apos;s set up Rekordly for you.</h1>
                <ul className="mt-6 space-y-3.5">
                  {POINTS.map((point) => (
                    <li key={point} className="flex items-center gap-3 text-[15px]">
                      <CheckCircle size={20} weight="fill" className="shrink-0 text-brand-panel-accent" aria-hidden="true" />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-xs opacity-70">Takes about a minute.</p>
            </aside>

            <div className="flex min-h-dvh w-full flex-col overflow-x-hidden md:h-dvh md:min-h-0 md:flex-1 md:overflow-y-auto">
              <header className="flex items-center gap-2 px-5 py-5 md:hidden">
                {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
                <img src="/logo.png" alt="" className="size-7 object-contain" />
                <span className="font-heading text-xl font-bold tracking-tight">Rekordly</span>
              </header>
              <div className="flex flex-1 flex-col justify-center px-4 pb-10 sm:px-8 md:px-12">{children}</div>
            </div>
            <div className="fixed right-5 bottom-5 z-20 sm:right-7 sm:bottom-7">
              <ThemeToggle />
            </div>
          </div>
        </OnboardingRoute>
      </ProtectedRoute>
    </Suspense>
  );
}
