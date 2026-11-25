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
// Each page is a stack of white panels (CardFrame + CardHeader). Details show
// as label → value rows with one Edit button that opens a FormDrawer. Lists of
// people, roles or devices use DataView. No modals: every edit is a drawer.

import { type Icon as PhosphorIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useSettingsNavigation } from "@/components/layout/use-navigation";
import { CardFrame, CardHeader } from "@/components/ui/cards";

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

/** One settings page: a title, one short line, optional actions, then panels. */
export function SettingsPage({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="max-w-[880px] space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em]">{title}</h2>
          {description ? <p className="mt-0.5 text-[13.5px] text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/**
 * A white card with an icon title and an optional action (usually "Edit").
 * Built on CardFrame + CardHeader so settings look like the rest of the app.
 */
export function SettingsPanel({ icon, title, action, children, className = "" }: { icon?: PhosphorIcon; title: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <CardFrame className={className}>
      <CardHeader icon={icon} title={title} action={action} />
      {children ? <div className="mt-4">{children}</div> : null}
    </CardFrame>
  );
}

/** Read-only label → value list inside a panel. Edit happens in a drawer. */
export function FieldList({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-separator border-t border-separator">{children}</dl>;
}

export function FieldRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className="grid gap-0.5 py-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className={`min-w-0 text-[14px] break-words ${empty ? "text-muted" : "font-medium"}`}>{empty ? "Not set" : children}</dd>
    </div>
  );
}

/** A thing you can do: title and one line on the left, a button on the right. */
export function ActionRow({ title, description, children, tone }: { title: ReactNode; description?: ReactNode; children?: ReactNode; tone?: "danger" }) {
  return (
    <div className="flex flex-col gap-3 border-t border-separator py-3.5 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className={`text-[14px] font-medium ${tone === "danger" ? "text-danger" : ""}`}>{title}</p>
        {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/** "Records ▬▬▬▬▬░░ 26 / 30" */
export function UsageMeterRow({ label, used, limit, hint }: { label: string; used: number; limit: number; hint?: string }) {
  const unlimited = limit < 0;
  const ratio = unlimited || limit === 0 ? (used > 0 ? 1 : 0) : Math.min(used / limit, 1);
  const tone = ratio >= 1 ? "bg-danger" : ratio >= 0.8 ? "bg-warning" : "bg-primary";
  return (
    <div className="border-t border-separator py-3 first:border-t-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-4 text-[13.5px]">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 font-semibold tabular">
          {used.toLocaleString()} <span className="font-normal text-muted">/ {unlimited ? "Unlimited" : limit.toLocaleString()}</span>
        </span>
      </div>
      {!unlimited ? (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-tertiary" role="progressbar" aria-label={label} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-1.5 text-[12px] text-muted">{hint}</p> : null}
    </div>
  );
}
