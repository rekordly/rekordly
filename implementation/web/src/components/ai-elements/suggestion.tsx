"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

// AI Elements `Suggestion` (shadcn base): a prompt you send in one click.
// Each one is a small outlined pill whose label is the message. Put a row of
// them right above the PromptInput.
//
//   <Suggestions>
//     {chips.map((text) => <Suggestion key={text} suggestion={text} onClick={send} />)}
//   </Suggestions>

export type SuggestionsProps = React.ComponentProps<"div">;

/**
 * One row of suggestions. It scrolls sideways when they don't fit, with no
 * scrollbar, and fades the edge that has more to show.
 */
export function Suggestions({ className = "", children, ...props }: SuggestionsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ start: el.scrollLeft > 1, end: el.scrollLeft < max - 1 });
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, children]);

  const fade = `linear-gradient(to right, ${edges.start ? "transparent, #000 24px" : "#000"}, ${edges.end ? "#000 calc(100% - 24px), transparent" : "#000"})`;

  return (
    <div
      ref={ref}
      onScroll={measure}
      style={{ maskImage: fade, WebkitMaskImage: fade }}
      className={`flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export interface SuggestionProps extends Omit<React.ComponentProps<"button">, "onClick" | "children"> {
  /** The prompt. It is the label and the message that gets sent. */
  suggestion: string;
  /** Called with the suggestion. Send it as is. */
  onClick?: (suggestion: string) => void;
  /** Optional icon before the label. */
  icon?: React.ReactNode;
  /** Show something other than the suggestion as the label. */
  children?: React.ReactNode;
}

/** One suggestion: an outlined pill (h-8, 13px) that never wraps. */
export function Suggestion({ suggestion, onClick, icon, children, className = "", type = "button", ...props }: SuggestionProps) {
  return (
    <button
      type={type}
      onClick={() => onClick?.(suggestion)}
      className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-3 text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-surface-secondary focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:size-[15px] [&>svg]:text-muted ${className}`}
      {...props}
    >
      {icon}
      {children ?? suggestion}
    </button>
  );
}
