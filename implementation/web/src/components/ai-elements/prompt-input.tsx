"use client";

import { ArrowUp, MagicWand } from "@phosphor-icons/react";
import React, { useRef } from "react";

import { AppButton } from "@/components/ui/app-button";

export interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  maxLength?: number;
  helperText?: string;
  quickActions?: string[];
  onQuickAction?: (text: string) => void;
}

/**
 * Shadcn AI Elements `PromptInput` composer built on Rekordly semantic tokens.
 * Supports Enter to submit, Shift+Enter for newline, auto-resize, and character limits.
 */
export function PromptInput({
  value,
  onChange,
  onSubmit,
  placeholder = 'Describe what happened, e.g. "I bought printer paper for ₦12,000 from OfficeMart"',
  disabled = false,
  isLoading = false,
  maxLength = 2000,
  helperText = "Nothing posts until you review and confirm.",
  quickActions = [],
  onQuickAction,
}: PromptInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleInput = (next: string) => {
    onChange(next);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }
  };

  const canSubmit = !disabled && !isLoading && value.trim().length > 0;

  return (
    <div className="space-y-2">
      {quickActions.length > 0 && onQuickAction ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {quickActions.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={disabled || isLoading}
              onClick={() => onQuickAction(chip)}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-[12px] font-medium text-foreground transition-colors hover:border-primary hover:bg-primary-soft hover:text-primary-soft-foreground disabled:opacity-50"
            >
              <MagicWand size={12} weight="duotone" className="text-primary" />
              {chip}
            </button>
          ))}
        </div>
      ) : null}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit();
        }}
        className="rounded-2xl border border-border bg-surface p-3 shadow-xs transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20"
      >
        <textarea
          ref={textareaRef}
          rows={2}
          aria-label="Describe a transaction or reply to Rekordly AI"
          className="w-full resize-none bg-transparent px-1 py-1 text-[14px] leading-relaxed text-foreground placeholder:text-muted focus:outline-none disabled:opacity-60"
          placeholder={placeholder}
          value={value}
          maxLength={maxLength}
          disabled={disabled || isLoading}
          onChange={(e) => handleInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSubmit) onSubmit();
            }
          }}
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
          <div className="flex items-center gap-3 text-[11.5px] text-muted">
            <span>{helperText}</span>
            <span className="font-mono text-[11px]">
              {value.length}/{maxLength}
            </span>
          </div>

          <AppButton
            type="submit"
            size="sm"
            label={isLoading ? "Thinking…" : "Send"}
            endContent={<ArrowUp size={15} weight="bold" />}
            isLoading={isLoading}
            isDisabled={!canSubmit}
          />
        </div>
      </form>
    </div>
  );
}
