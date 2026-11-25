"use client";

import { ArrowUp } from "@phosphor-icons/react";
import React, { useRef } from "react";

export interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  maxLength?: number;
  /** Left of the footer, e.g. a "+" menu or the workspace pill. */
  leading?: React.ReactNode;
  /** Right of the footer, before the send button, e.g. the credits ring. */
  trailing?: React.ReactNode;
  quickActions?: string[];
  onQuickAction?: (text: string) => void;
  autoFocus?: boolean;
}

/**
 * AI Elements `PromptInput`: a large rounded composer. Enter sends,
 * Shift+Enter adds a line, it grows with the text, and the round send button
 * sits bottom-right.
 */
export function PromptInput({
  value,
  onChange,
  onSubmit,
  placeholder = "Tell Rekordly what happened",
  disabled = false,
  isLoading = false,
  maxLength = 2000,
  leading,
  trailing,
  quickActions = [],
  onQuickAction,
  autoFocus,
}: PromptInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSubmit = !disabled && !isLoading && value.trim().length > 0;
  const nearLimit = value.length > maxLength * 0.85;

  const grow = (next: string) => {
    onChange(next);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  };

  return (
    <div className="space-y-2">
      {quickActions.length > 0 && onQuickAction ? (
        <div className="flex flex-wrap gap-2">
          {quickActions.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={disabled || isLoading}
              onClick={() => onQuickAction(chip)}
              className="h-7 cursor-pointer rounded-full border border-border bg-surface px-3 text-[12px] font-medium transition-colors hover:bg-surface-secondary disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) onSubmit();
        }}
        className="rounded-[24px] border border-primary/45 bg-surface p-2 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_16px_-8px_rgba(0,0,0,0.10)] transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--primary-soft),0_8px_24px_-10px_rgba(0,0,0,0.14)]"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          autoFocus={autoFocus}
          aria-label="Message Rekordly AI"
          className="block max-h-[200px] min-h-11 w-full resize-none bg-transparent px-2.5 pt-2 text-[15px] leading-relaxed text-foreground placeholder:text-field-placeholder focus:outline-none disabled:opacity-60"
          placeholder={placeholder}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(event) => grow(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (canSubmit) onSubmit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">{leading}</div>
          <div className="flex shrink-0 items-center gap-1">
            {nearLimit ? <span className="px-2 text-[12px] text-muted tabular">{value.length}/{maxLength}</span> : null}
            {trailing}
            <button
              type="submit"
              disabled={!canSubmit}
              aria-label={isLoading ? "Sending" : "Send"}
              className="grid size-8 cursor-pointer place-items-center rounded-full bg-primary text-white transition-[opacity,background-color] hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-30"
            >
              {isLoading ? <span className="size-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> : <ArrowUp size={16} weight="bold" />}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** One card above the composer when AI can't be used right now, with its fixes on the right. */
export function PromptNotice({ title, description, actions }: { title: string; description: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-secondary px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold">{title}</p>
        <p className="mt-0.5 text-[12px] text-muted">{description}</p>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
