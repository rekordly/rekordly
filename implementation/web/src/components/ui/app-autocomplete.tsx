'use client';

import React from 'react';
import { Autocomplete, Description, EmptyState, Label, ListBox, SearchField, useFilter } from '@heroui/react';
import { CaretDown, X } from '@phosphor-icons/react';

export interface AppAutocompleteOption {
  key: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
}

export interface AppAutocompleteProps {
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  options: AppAutocompleteOption[];
  selectedKey?: string | null;
  defaultSelectedKey?: string;
  onSelectionChange?: (key: string | null) => void;
  className?: string;
  triggerClassName?: string;
  size?: 'sm' | 'md' | 'lg';
  isDisabled?: boolean;
  isRequired?: boolean;
  error?: string;
  description?: string;
  name?: string;
  id?: string;
  'aria-label'?: string;
}

export function AppAutocomplete({
  label,
  placeholder = 'Select option...',
  searchPlaceholder = 'Search...',
  options,
  selectedKey,
  defaultSelectedKey,
  onSelectionChange,
  className = '',
  triggerClassName = '',
  size = 'md',
  isDisabled,
  isRequired,
  error,
  description,
  name,
  id,
  'aria-label': ariaLabel,
}: AppAutocompleteProps) {
  const { contains } = useFilter({ sensitivity: "base" });
  const heightClass =
    size === 'sm'
      ? 'h-8 text-xs py-1 px-2.5'
      : size === 'lg'
        ? 'h-12 text-sm px-4'
        : 'h-11 text-[14px] px-3.5';

  return (
    <div id={id} className={className}>
      <Autocomplete
        value={selectedKey}
        defaultValue={defaultSelectedKey}
        onChange={(key) => onSelectionChange?.(key == null ? null : String(key))}
        placeholder={placeholder}
        isDisabled={isDisabled}
        isRequired={isRequired}
        isInvalid={Boolean(error)}
        aria-label={ariaLabel || (label ? undefined : placeholder)}
        name={name}
        fullWidth
        variant="secondary"
        className="gap-1.5"
      >
        {label && <Label className="text-[13px] font-medium text-foreground">{label}</Label>}
        <Autocomplete.Trigger
          className={`flex w-full items-center justify-between gap-2 rounded-xl border border-field-border bg-field text-foreground outline-none transition-colors hover:border-field-border-hover focus:border-accent cursor-pointer shadow-none ${heightClass} ${triggerClassName}`}
        >
          <Autocomplete.Value className="min-w-0 truncate text-inherit text-foreground" />
          <div className="flex items-center gap-1 text-muted shrink-0">
            <Autocomplete.ClearButton className="p-0.5 hover:text-foreground cursor-pointer rounded-full transition-colors">
              <X size={12} weight="bold" />
            </Autocomplete.ClearButton>
            <Autocomplete.Indicator>
              <CaretDown size={14} weight="bold" />
            </Autocomplete.Indicator>
          </div>
        </Autocomplete.Trigger>

        {error && <Description className="text-[11px] font-medium text-danger">{error}</Description>}
        {description && !error && <Description className="text-[11px] text-muted">{description}</Description>}
        <Autocomplete.Popover className="w-(--trigger-width) min-w-48 rounded-2xl border border-border bg-overlay p-2 shadow-xl">
          <Autocomplete.Filter filter={contains}>
            <SearchField autoFocus aria-label={searchPlaceholder} variant="secondary" className="mb-2 w-full">
              <SearchField.Group className="flex h-10 w-full items-center gap-2 rounded-lg border border-field-border bg-field px-3 focus-within:border-accent">
                <SearchField.SearchIcon className="size-4 shrink-0 text-muted" />
                <SearchField.Input placeholder={searchPlaceholder} className="min-w-0 flex-1 p-0 text-sm text-foreground placeholder:text-muted" />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
            <ListBox className="max-h-60 overflow-y-auto" renderEmptyState={() => <EmptyState>No results found</EmptyState>}>
              {options.map((opt) => (
                <ListBox.Item
                  key={opt.key}
                  id={opt.key}
                  textValue={opt.label}
                  className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-foreground cursor-pointer transition-colors hover:bg-surface focus:bg-surface outline-none"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {opt.icon}
                    <div className="flex flex-col min-w-0">
                      <span className="truncate">{opt.label}</span>
                      {opt.description && (
                        <span className="text-[10px] text-muted truncate">{opt.description}</span>
                      )}
                    </div>
                  </div>
                  <ListBox.ItemIndicator className="shrink-0" />
                </ListBox.Item>
              ))}
            </ListBox>
          </Autocomplete.Filter>
        </Autocomplete.Popover>
      </Autocomplete>
    </div>
  );
}
