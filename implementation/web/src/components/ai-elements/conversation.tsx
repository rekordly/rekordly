"use client";

import { ArrowDown } from "@phosphor-icons/react";
import React, { useCallback, useEffect, useRef, useState } from "react";

export interface ConversationProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * AI Elements `Conversation`: a centred thread that scrolls with the page.
 * Follows new messages while you're at the bottom, and offers a
 * "Latest" pill when you've scrolled up.
 */
export function Conversation({ children, className = "" }: ConversationProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);

  const nearBottom = useCallback(() => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 200, []);

  useEffect(() => {
    const onScroll = () => setAway(!nearBottom());
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [nearBottom]);

  useEffect(() => {
    if (nearBottom()) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [children, nearBottom]);

  return (
    <div className={`relative mx-auto w-full max-w-3xl ${className}`} role="log" aria-live="polite">
      <div className="flex flex-col gap-8 pt-2 pb-6">{children}</div>
      <div ref={endRef} />
      {away ? (
        <div className="pointer-events-none sticky bottom-40 z-20 flex justify-center">
          <button
            type="button"
            onClick={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
            aria-label="Scroll to latest message"
            className="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-[12px] font-medium shadow-md transition-colors hover:bg-surface-secondary"
          >
            <ArrowDown size={14} weight="bold" />
            Latest
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface ConversationEmptyStateProps {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}

/** The start screen: a greeting, then whatever is passed (composer, suggestions). */
export function ConversationEmptyState({ title, subtitle, children }: ConversationEmptyStateProps) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center py-10">
      <h1 className="text-center text-[28px] font-semibold tracking-[-0.02em] sm:text-[32px]">{title}</h1>
      {subtitle ? <p className="mt-2 text-center text-[15px] text-muted">{subtitle}</p> : null}
      <div className="mt-8 w-full">{children}</div>
    </div>
  );
}

export interface SuggestionItem {
  text: string;
  icon: React.ReactNode;
}

/** Starter prompts under the composer, Gemini-style: one tidy row each. */
export function Suggestions({ items, onSelect, disabled }: { items: SuggestionItem[]; onSelect: (text: string) => void; disabled?: boolean }) {
  return (
    <ul className="mt-5 space-y-1 px-2">
      {items.map((item) => (
        <li key={item.text}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelect(item.text)}
            className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-foreground transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="grid size-5 shrink-0 place-items-center text-muted [&>svg]:size-[18px]" aria-hidden="true">{item.icon}</span>
            <span className="min-w-0 truncate">{item.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
