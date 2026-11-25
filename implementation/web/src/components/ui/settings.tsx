"use client";

// The settings frame, used by every page under /settings and /billing:
//
//   Settings
//   ┌ Account ───────┐  Page title
//   │ Profile        │  One short line.
//   │ Security       │
//   │ Workspace ─────│  Section label
//   │ General        │  ┌ card ─────────────────────────────┐
//   │ …              │  │ Row title          [control]      │
//   └────────────────┘  │ muted description                 │
//                       └───────────────────────────────────┘
//
// Rows put the label on the left and the control on the right. Lists of
// people, roles or devices use a table (DataView), never stacked cards.

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useSettingsNavigation } from "@/components/layout/use-navigation";

export function SettingsShell({ children }: { children: ReactNode }) {
  const groups = useSettingsNavigation();
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/settings" || href === "/billing" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <div className="mx-auto w-full max-w-[1180px]">
      <h1 className="pt-2 font-heading text-[26px] font-semibold tracking-[-0.02em]">Settings</h1>
      <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:gap-10">
        <nav aria-label="Settings" className="lg:sticky lg:top-6 lg:w-56 lg:shrink-0 lg:self-start">
          {/* Phones and tablets: one scrolling row of pills. */}
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
            {groups.flatMap((group) => group.items).map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive(item.href) ? "page" : undefined}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  isActive(item.href) ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </div>
          {/* Desktop: grouped list. */}
          <div className="hidden space-y-5 lg:block">
            {groups.map((group) => (
              <div key={group.title}>
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">{group.title}</p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = isActive(item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] transition-colors ${
                            active ? "bg-surface-tertiary font-semibold text-foreground" : "text-muted hover:bg-surface-secondary hover:text-foreground"
                          }`}
                        >
                          <Icon size={16} weight={active ? "fill" : "regular"} aria-hidden="true" />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>
        <div className="min-w-0 flex-1 pb-6">{children}</div>
      </div>
    </div>
  );
}

/** One settings page: a quiet title, one line, optional actions, then sections. */
export function SettingsPage({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="max-w-[860px] space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[18px] font-semibold tracking-[-0.01em]">{title}</h2>
          {description ? <p className="mt-1 text-[13.5px] text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** A label above a card (or a table). */
export function SettingsSection({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold">{title}</h3>
          {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** White card with hairline dividers between rows. */
export function SettingsCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface ${className}`}>{children}</div>;
}

/** Label and description on the left, the control on the right (stacks on phones). */
export function SettingsRow({ title, description, children, tone }: { title: ReactNode; description?: ReactNode; children?: ReactNode; tone?: "danger" }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className={`text-[14px] font-medium ${tone === "danger" ? "text-danger" : ""}`}>{title}</p>
        {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/** Padded free content inside a SettingsCard (forms, notes). */
export function SettingsBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`px-5 py-5 ${className}`}>{children}</div>;
}

/** "Projects ▬▬▬▬▬▬░░ 3 / 3 used" */
export function UsageMeterRow({ label, used, limit, hint }: { label: string; used: number; limit: number; hint?: string }) {
  const unlimited = limit < 0;
  const ratio = unlimited || limit === 0 ? (used > 0 ? 1 : 0) : Math.min(used / limit, 1);
  const tone = ratio >= 1 ? "bg-danger" : ratio >= 0.8 ? "bg-warning" : "bg-primary";
  return (
    <div className="px-5 py-3.5">
      <div className="flex items-baseline justify-between gap-4 text-[13.5px]">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 font-medium tabular">
          {used.toLocaleString()} <span className="font-normal text-muted">/ {unlimited ? "Unlimited" : limit.toLocaleString()}</span>
        </span>
      </div>
      {!unlimited ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-tertiary" role="progressbar" aria-label={label} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-1.5 text-[12px] text-muted">{hint}</p> : null}
    </div>
  );
}

export interface SettingsColumn<T> {
  key: string;
  label: string;
  align?: "left" | "right";
  /** Hidden on phones to keep the table readable. */
  hideOnMobile?: boolean;
  render: (row: T) => ReactNode;
}

/**
 * A compact table inside a settings card: people, roles, devices, invites.
 * Scrolls sideways on narrow screens instead of stacking into cards.
 */
export function SettingsTable<T>({
  label,
  rows,
  rowKey,
  columns,
  isLoading,
  empty,
  onRowClick,
}: {
  label: string;
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  columns: SettingsColumn<T>[];
  isLoading?: boolean;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
}) {
  const hide = (column: SettingsColumn<T>) => (column.hideOnMobile ? "hidden sm:table-cell" : "");
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="overflow-x-auto">
        <table aria-label={label} className="w-full border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-border bg-surface-secondary/60">
              {columns.map((column) => (
                <th key={column.key} scope="col" className={`px-5 py-2.5 text-[12px] font-medium whitespace-nowrap text-muted ${column.align === "right" ? "text-right" : ""} ${hide(column)}`}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {isLoading ? (
              [0, 1, 2].map((index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column.key} className={`px-5 py-3.5 ${hide(column)}`}><span className="block h-4 w-24 animate-pulse rounded bg-surface-secondary" /></td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-5 py-8 text-center text-[13px] text-muted">{empty ?? "Nothing here yet."}</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={onRowClick ? "cursor-pointer transition-colors hover:bg-surface-secondary/70" : ""}
                >
                  {columns.map((column) => (
                    <td key={column.key} className={`px-5 py-3 align-middle ${column.align === "right" ? "text-right" : ""} ${hide(column)}`}>
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
