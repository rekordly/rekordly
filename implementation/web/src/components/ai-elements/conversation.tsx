"use client";

import { ArrowDown } from "@phosphor-icons/react";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ConversationProps {
  children: React.ReactNode;
  className?: string;
  /** True while a reply is on its way (sets aria-busy). */
  busy?: boolean;
}

const NEAR_BOTTOM = 96;

/**
 * AI Elements `Conversation` (Message Scroller pattern): fills its parent and
 * scrolls on its own. It follows new messages while you're at the bottom,
 * lets go as soon as you scroll up, and shows a round "jump to latest" button
 * when there's more below.
 */
export function Conversation({ children, className = "", busy = false }: ConversationProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);

  const toEnd = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = viewportRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const onScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    pinned.current = atEnd;
    setAway(!atEnd);
  };

  // Open at the latest message.
  useLayoutEffect(() => toEnd("auto"), [toEnd]);

  // Follow new content only while pinned to the bottom.
  useEffect(() => {
    if (pinned.current) toEnd();
  }, [children, toEnd]);

  return (
    <div className={`relative min-h-0 flex-1 ${className}`}>
      <div ref={viewportRef} onScroll={onScroll} role="region" aria-label="Messages" className="h-full overflow-y-auto overscroll-contain">
        <div role="log" aria-relevant="additions" aria-busy={busy} className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-6 pb-8 sm:px-6">
          {children}
        </div>
      </div>
      <button
        type="button"
        onClick={() => toEnd()}
        aria-label="Scroll to latest message"
        tabIndex={away ? 0 : -1}
        className={`absolute bottom-3 left-1/2 grid size-8 -translate-x-1/2 cursor-pointer place-items-center rounded-full border border-border bg-surface text-foreground shadow-md transition-all hover:bg-surface-secondary ${away ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}
      >
        <ArrowDown size={15} weight="bold" />
      </button>
    </div>
  );
}

export interface ConversationEmptyStateProps {
  /** Shown above the greeting, e.g. the AI avatar. */
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}

/** The start screen: a greeting, then whatever is passed (composer, suggestions). */
export function ConversationEmptyState({ icon, title, subtitle, children }: ConversationEmptyStateProps) {
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        {icon ? <div className="mb-4 flex justify-center">{icon}</div> : null}
        <h1 className="text-center text-[26px] font-semibold tracking-[-0.02em] sm:text-[30px]">{title}</h1>
        {subtitle ? <p className="mt-1.5 text-center text-[15px] text-muted">{subtitle}</p> : null}
        <div className="mt-7 w-full">{children}</div>
      </div>
    </div>
  );
}

export interface StarterPrompt {
  text: string;
  icon: React.ReactNode;
}

/**
 * Starter prompts on the new-chat screen, under the composer: one tidy row
 * each. For one-click replies above the composer, use `Suggestions`.
 */
export function StarterPrompts({ items, onSelect, disabled }: { items: StarterPrompt[]; onSelect: (text: string) => void; disabled?: boolean }) {
  return (
    <ul className="mt-4 divide-y divide-separator px-1">
      {items.map((item) => (
        <li key={item.text}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelect(item.text)}
            className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="grid size-5 shrink-0 place-items-center [&>svg]:size-[17px]" aria-hidden="true">{item.icon}</span>
            <span className="min-w-0 truncate">{item.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
