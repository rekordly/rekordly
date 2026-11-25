"use client";

import { ArrowDown, Sparkle } from "@phosphor-icons/react";
import React, { useCallback, useEffect, useRef, useState } from "react";

export interface ConversationProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Shadcn AI Elements `Conversation` container adapted to Rekordly semantic tokens.
 * Manages sticky-to-bottom scrolling and exposes a scroll-to-latest pill when scrolled up.
 */
export function Conversation({ children, className = "" }: ConversationProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);

  const checkScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollButton(distanceFromBottom > 96);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    checkScroll();
  }, [children, checkScroll]);

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface ${className}`}>
      <div
        ref={scrollerRef}
        onScroll={checkScroll}
        className="flex-1 overflow-y-auto px-4 py-5 sm:px-6"
        role="log"
        aria-live="polite"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">{children}</div>
      </div>

      {showScrollButton ? (
        <button
          type="button"
          onClick={() => scrollToBottom("smooth")}
          aria-label="Scroll to latest message"
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground shadow-md transition-colors hover:bg-surface-secondary"
        >
          <ArrowDown size={14} weight="bold" className="text-primary" />
          Latest message
        </button>
      ) : null}
    </div>
  );
}

export interface ConversationEmptyStateProps {
  title: string;
  description: string;
  workspaceBadge?: string;
  suggestions?: string[];
  onSelectSuggestion?: (text: string) => void;
}

export function ConversationEmptyState({
  title,
  description,
  workspaceBadge,
  suggestions = [],
  onSelectSuggestion,
}: ConversationEmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
        <Sparkle size={24} weight="duotone" />
      </div>
      {workspaceBadge ? (
        <span className="mb-2 inline-flex items-center rounded-full border border-border bg-surface-secondary px-2.5 py-0.5 text-[11px] font-medium text-muted">
          {workspaceBadge}
        </span>
      ) : null}
      <h2 className="font-heading text-[18px] font-bold tracking-[-0.015em] text-foreground">{title}</h2>
      <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted">{description}</p>

      {suggestions.length > 0 && onSelectSuggestion ? (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {suggestions.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onSelectSuggestion(item)}
              className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2 text-left text-[12.5px] font-medium text-foreground transition-colors hover:border-primary hover:bg-primary-soft hover:text-primary-soft-foreground"
            >
              “{item}”
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
