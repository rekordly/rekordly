"use client";

import { Sparkle } from "@phosphor-icons/react";
import React from "react";

export interface MessageProps {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
  children?: React.ReactNode;
}

function AssistantMark({ pulse = false }: { pulse?: boolean }) {
  return (
    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary" aria-hidden="true">
      <Sparkle size={15} weight="fill" className={pulse ? "animate-pulse" : undefined} />
    </span>
  );
}

/**
 * AI Elements `Message`: your turns are soft bubbles on the right; Rekordly's
 * replies are plain text on the page with a small mark, and any draft card
 * sits right under the reply.
 */
export function Message({ role, content, timestamp, children }: MessageProps) {
  if (role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-3xl bg-surface-secondary px-4 py-2.5 text-[15px] leading-relaxed">
          <p className="whitespace-pre-wrap break-words">{content}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3">
      <AssistantMark />
      <div className="min-w-0 flex-1 space-y-3">
        {content ? <p className="whitespace-pre-wrap break-words pt-0.5 text-[15px] leading-relaxed">{content}</p> : null}
        {children}
        {timestamp ? <p className="text-[11px] text-muted">{timestamp}</p> : null}
      </div>
    </div>
  );
}

export function MessageThinking() {
  return (
    <div className="flex items-center gap-3">
      <AssistantMark pulse />
      <span className="inline-flex items-center gap-1" aria-label="Thinking">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${dot * 120}ms` }} />
        ))}
      </span>
    </div>
  );
}
