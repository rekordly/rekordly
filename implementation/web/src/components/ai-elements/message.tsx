"use client";

import { Sparkle, User } from "@phosphor-icons/react";
import React from "react";

export interface MessageProps {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
  children?: React.ReactNode;
}

/**
 * Shadcn AI Elements `Message` primitive adapted to Rekordly semantic tokens.
 * User turns use a soft primary-green tint; assistant turns sit on crisp Rekordly surfaces.
 */
export function Message({ role, content, timestamp, children }: MessageProps) {
  const isUser = role === "user";

  return (
    <div className={`flex w-full gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
      {!isUser ? (
        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <Sparkle size={16} weight="duotone" />
        </div>
      ) : null}

      <div className={`flex min-w-0 flex-col gap-2.5 ${isUser ? "max-w-[82%] items-end" : "w-full max-w-[92%] items-start"}`}>
        <div
          className={
            isUser
              ? "rounded-2xl rounded-tr-md border border-primary/25 bg-primary-soft px-4 py-2.5 text-[14px] leading-relaxed text-primary-soft-foreground"
              : "w-full rounded-2xl rounded-tl-md border border-border bg-surface-secondary/50 px-4 py-3 text-[14px] leading-relaxed text-foreground"
          }
        >
          <p className="whitespace-pre-wrap break-words">{content}</p>
        </div>

        {children ? <div className="w-full space-y-2.5">{children}</div> : null}

        {timestamp ? (
          <span className="px-1 text-[11px] text-muted">{timestamp}</span>
        ) : null}
      </div>

      {isUser ? (
        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-secondary text-muted">
          <User size={15} weight="duotone" />
        </div>
      ) : null}
    </div>
  );
}

export function MessageThinking() {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
        <Sparkle size={16} weight="duotone" className="animate-pulse" />
      </div>
      <div className="rounded-2xl rounded-tl-md border border-border bg-surface-secondary/50 px-4 py-3 text-[13px] text-muted">
        <span className="inline-flex items-center gap-2">
          <span className="size-2 animate-pulse rounded-full bg-primary" />
          Reading your workspace categories, active modules, and accounts…
        </span>
      </div>
    </div>
  );
}
