"use client";

import { Check, Copy } from "@phosphor-icons/react";
import React, { useState } from "react";

export interface MessageProps {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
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

/**
 * AI Elements `Message`: your turns are grey bubbles on the right; Rekordly's
 * replies are plain text on the page, with any draft card right under them
 * and a small copy action.
 */
export function Message({ role, content, timestamp, children }: MessageProps) {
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
    <div className="group/message min-w-0 space-y-3">
      {content ? <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{content}</p> : null}
      {children}
      {content || timestamp ? (
        <div className="-ml-1.5 -mt-1 flex items-center gap-1 transition-opacity sm:opacity-0 sm:group-hover/message:opacity-100 sm:focus-within:opacity-100">
          {content ? <CopyButton text={content} /> : null}
          {timestamp ? <span className="px-1 text-[11px] text-muted">{timestamp}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function MessageThinking() {
  return (
    <div className="flex items-center gap-2 text-[14px] text-muted" aria-label="Thinking">
      <span className="inline-flex items-center gap-1">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${dot * 120}ms` }} />
        ))}
      </span>
      <span>Thinking</span>
    </div>
  );
}
