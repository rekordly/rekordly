'use client';


// The three-dot menu for table rows and cards. Every item has an icon. When the
// row has its own page, the first item is "View" (Eye icon). Page headers use
// HeaderActions (actions-menu.tsx) instead.
import React from 'react';
import Link from 'next/link';
import { DotsThreeVertical } from '@phosphor-icons/react';
import { Dropdown } from '@heroui/react';

export interface ActionMenuItem {
  key: string;
  label: string;
  /** Required: every menu item shows an icon. */
  icon: React.ReactNode;
  href?: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export interface AppRowActionsProps {
  items: ActionMenuItem[];
  ariaLabel?: string;
  className?: string;
  size?: 'sm' | 'md';
}

export function AppRowActions({
  items,
  ariaLabel = 'Actions',
  className = '',
  size = 'sm',
}: AppRowActionsProps) {
  const visibleItems = items.filter((item) => !item.disabled);
  if (visibleItems.length === 0) return null;

  const sizeClasses = size === 'sm' ? 'size-8' : 'size-9';

  return (
    <Dropdown>
      <Dropdown.Trigger
        aria-label={ariaLabel}
        className={`inline-flex items-center justify-center ${sizeClasses} rounded-xl text-muted hover:bg-field hover:text-foreground cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      >
        <DotsThreeVertical size={size === 'sm' ? 18 : 20} weight="bold" />
      </Dropdown.Trigger>
      <Dropdown.Popover className="min-w-[170px] rounded-2xl bg-overlay border border-border shadow-2xl p-1 z-50">
        <Dropdown.Menu
          onAction={(key) => {
            const found = visibleItems.find((i) => i.key === key);
            found?.onClick?.();
          }}
          className="outline-none space-y-0.5"
        >
          {visibleItems.map((item) => {
            const danger = item.danger ?? /delete|remove|archive|revoke|void|reject|discard|return|refund|disable|deactivate|terminate/i.test(item.label);
            const content = (
              <div className="flex items-center gap-2">
                <span className={`grid size-4 shrink-0 place-items-center [&>svg]:size-4 ${danger ? "text-danger" : ""}`} aria-hidden="true">{item.icon}</span>
                <span className={danger ? 'text-danger font-medium' : ''}>{item.label}</span>
              </div>
            );

            if (item.href) {
              return (
                <Dropdown.Item
                  key={item.key}
                  id={item.key}
                  textValue={item.label}
                  className={`rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors outline-none ${danger ? "text-danger hover:bg-danger-soft focus:bg-danger-soft" : "hover:bg-surface focus:bg-surface"}`}
                >
                  <Link href={item.href} className="flex size-full items-center">
                    {content}
                  </Link>
                </Dropdown.Item>
              );
            }

            return (
              <Dropdown.Item
                key={item.key}
                id={item.key}
                textValue={item.label}
                className={`rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors hover:bg-surface focus:bg-surface outline-none ${
                  danger ? 'text-danger hover:bg-danger-soft focus:bg-danger-soft' : 'text-foreground'
                }`}
              >
                {content}
              </Dropdown.Item>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
