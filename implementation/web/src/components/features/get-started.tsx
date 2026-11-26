"use client";

// Get started: one quiet line on the dashboard ("Get started · 2 of 6 done").
// Tap it for a drawer listing the steps for this kind of space; tap a step to
// open its page with the button to press spotlighted. Disappears when done.

import { ArrowRight, CheckCircle, Circle, RocketLaunch } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { FormDrawer } from "@/components/ui/form-drawer";
import { getStartedSteps, type ChecklistFlags } from "@/lib/get-started";
import { financeApi, moneyKeys } from "@/lib/money";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { AuthorizedWorkspace } from "@/types/auth";

export function GetStarted({ workspace }: { workspace: AuthorizedWorkspace }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { query: modules, isOn } = useWorkspaceModules(workspace.id);
  const checklist = useQuery({
    queryKey: [...moneyKeys.workspace(workspace.id), "onboarding-checklist"],
    queryFn: () => financeApi.getOnboardingChecklist(workspace.id),
  });
  if (!checklist.data || modules.isPending) return null;

  const flags = checklist.data as unknown as ChecklistFlags;
  const kind = workspace.kind === "business" ? "business" : "personal";
  const steps = getStartedSteps(kind, modules.data?.business_type, isOn);
  const done = steps.filter((step) => flags[step.done]).length;
  if (steps.length === 0 || done === steps.length) return null;
  const next = steps.find((step) => !flags[step.done]);

  const go = (key: string, href: string) => {
    setOpen(false);
    router.push(`${href}${href.includes("?") ? "&" : "?"}tour=${key}`);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-left transition-colors hover:bg-surface-secondary"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><RocketLaunch size={18} weight="fill" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold">Get started</span>
          <span className="block truncate text-[12.5px] text-muted">{done} of {steps.length} done{next ? ` · Next: ${next.title}` : ""}</span>
        </span>
        <span className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-surface-tertiary sm:block" aria-hidden="true">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
        </span>
        <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3.5 text-[12.5px] font-semibold text-white">
          Continue <ArrowRight size={13} weight="bold" aria-hidden="true" />
        </span>
      </button>

      <FormDrawer isOpen={open} onOpenChange={setOpen} title="Get started" description={`${done} of ${steps.length} done`}>
        <ol className="space-y-2">
          {steps.map((step, index) => {
            const complete = Boolean(flags[step.done]);
            const isNext = step.key === next?.key;
            return (
              <li key={step.key}>
                <button
                  type="button"
                  onClick={() => go(step.key, step.href)}
                  className={`flex w-full cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${
                    isNext ? "border-primary bg-primary-soft/50" : "border-border hover:bg-surface-secondary"
                  }`}
                >
                  {complete
                    ? <CheckCircle size={22} weight="fill" className="mt-0.5 shrink-0 text-success" aria-label="Done" />
                    : <Circle size={22} className={`mt-0.5 shrink-0 ${isNext ? "text-primary" : "text-muted"}`} aria-label={`Step ${index + 1}`} />}
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[14px] font-semibold ${complete ? "text-muted line-through" : ""}`}>{step.title}</span>
                    <span className="block text-[12.5px] text-muted">{step.tip}</span>
                  </span>
                  {isNext ? <span className="mt-0.5 shrink-0 text-[12.5px] font-semibold text-primary">Start</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </FormDrawer>
    </>
  );
}
