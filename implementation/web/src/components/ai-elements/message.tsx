"use client";

import { Check, Copy } from "@phosphor-icons/react";
import React, { useState } from "react";

export interface MessageProps {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
  /** Rendered above the reply text (e.g. a TaskList). */
  before?: React.ReactNode;
  children?: React.ReactNode;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy reply"}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="grid size-7 cursor-pointer place-items-center rounded-md text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
    >
      {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
    </button>
  );
}

/** Rekordly AI's face: on every reply and above the greeting. */
export function AIAvatar({ size = 28, pulse = false }: { size?: number; pulse?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/ai-avatar.jpg" alt="" aria-hidden="true" width={size} height={size}
      className={`shrink-0 rounded-full object-cover ring-1 ring-black/5 ${pulse ? "animate-pulse" : ""}`}
      style={{ width: size, height: size }} />
  );
}

/**
 * AI Elements `Message`: your turns are grey bubbles on the right; Rekordly's
 * replies are plain text on the page, with any draft card right under them
 * and a small copy action.
 */
export function Message({ role, content, timestamp, before, children }: MessageProps) {
  if (role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-[20px] bg-surface-tertiary px-4 py-2 text-[15px] leading-relaxed">
          <p className="whitespace-pre-wrap break-words">{content}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="group/message flex gap-3">
      <AIAvatar />
      <div className="min-w-0 max-w-[600px] flex-1 space-y-2.5 pt-0.5">
        {before}
        {content ? <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{content}</p> : null}
        {children}
        {content || timestamp ? (
          <div className="-ml-1.5 flex items-center gap-1 transition-opacity sm:opacity-0 sm:group-hover/message:opacity-100 sm:focus-within:opacity-100">
            {content ? <CopyButton text={content} /> : null}
            {timestamp ? <span className="px-1 text-[11px] text-muted">{timestamp}</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MessageThinking() {
  return (
    <div className="flex items-center gap-3 text-[14px] text-muted" aria-label="Thinking">
      <AIAvatar pulse />
      <span className="inline-flex items-center gap-1">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${dot * 120}ms` }} />
        ))}
      </span>
      <span>Thinking</span>
    </div>
  );
}
