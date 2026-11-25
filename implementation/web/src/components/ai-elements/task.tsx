"use client";

// AI Elements `Task` (shadcn base, built like `Trace`): the work the AI is
// doing, step by step, as it does it. Each task is one collapsible line; its
// steps appear under it as they happen.
//
//   <TaskList>
//     <Task title="Reading the receipt" steps={[{ title: "Found the total", status: "done" }, …]} streaming />
//   </TaskList>
//
// Write the title in the present tense while it runs ("Reading the receipt")
// and in the past tense once it's done ("Read the receipt"). Use Task when the
// steps come from the work itself; if every step is known up front, show a plan.

import { CaretRight, CheckCircle, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import Link from "next/link";
import React, { useState } from "react";

export type TaskStepStatus = "done" | "running" | "error";
export type TaskStatus = "running" | "error" | undefined;

export interface TaskStep {
  title: string;
  status?: TaskStepStatus;
  /** Optional icon instead of the status mark, e.g. a file or search icon. */
  icon?: React.ReactNode;
  /** Makes the step a link, e.g. to the record it read or created. */
  href?: string;
}

/**
 * A step that is still "running" after the reply stopped streaming never
 * finished, so it shows as an error. Done steps have no status (no colour).
 */
export function stepStatus(status: TaskStepStatus | undefined, streaming: boolean): TaskStatus {
  if (!status || status === "done") return undefined;
  return status === "running" && streaming ? "running" : "error";
}

/** The task's status, from its steps: any error → "error", else any running → "running". */
export function taskStatus(steps: TaskStep[], streaming: boolean): TaskStatus {
  const statuses = steps.map((step) => stepStatus(step.status, streaming));
  if (statuses.includes("error")) return "error";
  if (statuses.includes("running")) return "running";
  return undefined;
}

function StatusIcon({ status }: { status: TaskStatus }) {
  if (status === "running") return <CircleNotch size={15} className="animate-spin" />;
  if (status === "error") return <WarningCircle size={15} weight="fill" />;
  return <CheckCircle size={15} weight="fill" />;
}

const tone: Record<NonNullable<TaskStatus> | "done", string> = {
  running: "text-foreground",
  error: "text-danger",
  done: "text-muted",
};

/** A stack of tasks for one reply (the `Trace`). */
export function TaskList({ className = "", ...props }: React.ComponentProps<"div">) {
  return <div className={`flex flex-col gap-1 text-[13px] ${className}`} {...props} />;
}

export interface TaskProps {
  title: string;
  steps: TaskStep[];
  /** True while the reply is still streaming. Unfinished steps turn into errors once it stops. */
  streaming?: boolean;
  /** Override the status worked out from the steps. */
  status?: TaskStatus;
  /** Open on first render. By default a task is open while it runs and closes when done. */
  defaultOpen?: boolean;
}

/** One task: a status line you can open to see its steps. */
export function Task({ title, steps, streaming = false, status: statusProp, defaultOpen }: TaskProps) {
  const status = statusProp ?? taskStatus(steps, streaming);
  // Undefined until the person toggles it, so it follows the status on its own.
  const [userOpen, setUserOpen] = useState<boolean | undefined>(defaultOpen);
  const open = userOpen ?? status === "running";

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className={`group/task flex max-w-full cursor-pointer items-center gap-2 py-0.5 text-left transition-colors hover:text-foreground ${tone[status ?? "done"]}`}
      >
        <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true"><StatusIcon status={status} /></span>
        <span className={`truncate ${status === "running" ? "font-medium" : ""}`}>{title}</span>
        <CaretRight size={11} className={`shrink-0 opacity-0 transition-[transform,opacity] group-hover/task:opacity-100 ${open ? "rotate-90 opacity-100" : ""}`} aria-hidden="true" />
      </button>
      {/* Stays mounted so opening and closing animate. */}
      <div className={`grid transition-[grid-template-rows] duration-200 ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`} inert={!open}>
        <div className="overflow-hidden">
          <ul className="mt-1 mb-1 ml-2 flex flex-col gap-1 border-l-2 border-separator pl-4">
            {steps.map((step, index) => (
              <TaskItem key={`${index}-${step.title}`} step={step} streaming={streaming} />
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** One step under a task. */
export function TaskItem({ step, streaming = false }: { step: TaskStep; streaming?: boolean }) {
  const status = stepStatus(step.status, streaming);
  const body = (
    <>
      {step.icon || status ? (
        <span className="grid size-4 shrink-0 place-items-center [&>svg]:size-[14px]" aria-hidden="true">
          {status === "running" ? <CircleNotch size={14} className="animate-spin" /> : status === "error" ? <WarningCircle size={14} weight="fill" /> : step.icon}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{step.title}</span>
    </>
  );
  const className = `flex items-center gap-2 ${tone[status ?? "done"]}`;
  return (
    <li>
      {step.href ? (
        <Link href={step.href} className={`${className} hover:text-foreground hover:underline`}>{body}</Link>
      ) : (
        <span className={className}>{body}</span>
      )}
    </li>
  );
}
