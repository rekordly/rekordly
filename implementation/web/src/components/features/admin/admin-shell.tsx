"use client";

// Platform admin portal shell, built like the main app's shell:
// - A floating sidebar panel that collapses to an icon rail (same switch as
//   the main app), a Search button (Ctrl K) and grouped sections.
// - An account panel at the bottom with a menu: open the app, theme, sign out.
// - Phones get a top bar with a menu button that opens the sidebar as a drawer.
//
// It checks GET /admin/ops/me before showing anything. Not signed in (401) →
// admin sign-in; signed in but not a platform admin (403) → a plain
// "access required" screen with no admin data.

import { Dropdown, Tooltip } from "@heroui/react";
import {
  ArrowSquareOut,
  ChartLineUp,
  ClipboardText,
  CreditCard,
  Cpu,
  DotsThreeVertical,
  EnvelopeSimple,
  List,
  MagnifyingGlass,
  Moon,
  ShieldWarning,
  SidebarSimple,
  SignOut,
  Sun,
  UsersThree,
  X,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { AppButton } from "@/components/ui/app-button";
import { getInitials } from "@/components/ui/user-avatar";
import { adminApi, adminKeys, clearAdminSessionMarker, errorStatus, type AdminMe } from "@/lib/admin-ops";
import { useUIStore } from "@/stores/ui-store";

interface AdminNavItem {
  href: string;
  label: string;
  icon: PhosphorIcon;
  keywords?: string;
}

const GROUPS: { title: string; items: AdminNavItem[] }[] = [
  { title: "Overview", items: [{ href: "/admin", label: "Overview", icon: ChartLineUp, keywords: "dashboard kpi growth" }] },
  {
    title: "People",
    items: [
      { href: "/admin/users", label: "Users & Accounts", icon: UsersThree, keywords: "disable enable search" },
      { href: "/admin/beta", label: "Beta Waitlist", icon: ClipboardText, keywords: "early access invite" },
      { href: "/admin/contacts", label: "Contact & Inquiries", icon: EnvelopeSimple, keywords: "messages inbox support details" },
    ],
  },
  {
    title: "Money",
    items: [{ href: "/admin/billing", label: "Billing & Subscriptions", icon: CreditCard, keywords: "paystack plans resolve credits" }],
  },
  {
    title: "System",
    items: [
      { href: "/admin/resources", label: "AI & Resources", icon: Cpu, keywords: "tokens cost providers storage" },
      { href: "/admin/operations", label: "Queues & Audit Log", icon: ShieldWarning, keywords: "failed jobs retry audit" },
    ],
  },
];
const ALL_ITEMS = GROUPS.flatMap((group) => group.items);

const PANEL = "rounded-2xl border border-sidebar-border bg-sidebar";
const ROW = "flex h-9 w-full cursor-pointer items-center rounded-lg text-[13px] transition-colors";
const ROW_IDLE = "text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground";
const ROW_ACTIVE = "bg-sidebar-active font-semibold text-sidebar-active-foreground";
const RAIL_BUTTON = "relative mx-auto grid size-10 cursor-pointer place-items-center rounded-lg transition-colors";

/** On admin.rekordly.com the address bar shows "/users" for "/admin/users". */
function adminPath(pathname: string) {
  return pathname.startsWith("/admin") ? pathname : `/admin${pathname === "/" ? "" : pathname}`;
}

function isActive(pathname: string, href: string) {
  const path = adminPath(pathname);
  return href === "/admin" ? path === "/admin" : path === href || path.startsWith(`${href}/`);
}

/** Sign out of the isolated admin session, then reload into /admin/login. */
async function adminSignOut() {
  await adminApi.logout().catch(() => undefined);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears cached admin data
  window.location.href = "/admin/login";
}

function FullScreen({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center bg-background px-4">{children}</div>;
}

function AdminBadge() {
  return <span className="rounded-md bg-danger/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.04em] text-danger uppercase">Admin</span>;
}

/** Ctrl K: jump to any admin page. */
function AdminSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? ALL_ITEMS.filter((item) => `${item.label} ${item.keywords ?? ""}`.toLowerCase().includes(q)) : ALL_ITEMS;
  }, [query]);

  if (!open) return null;
  const go = (item: AdminNavItem | undefined) => {
    if (!item) return;
    router.push(item.href);
    setQuery("");
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[14vh]" role="dialog" aria-modal="true" aria-label="Search admin pages">
      <button type="button" aria-label="Close search" className="absolute inset-0 bg-backdrop backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-[480px] overflow-hidden rounded-2xl border border-border bg-overlay shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-border px-4">
          <MagnifyingGlass size={17} className="text-muted" aria-hidden="true" />
          <input
            autoFocus
            value={query}
            onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              if (event.key === "ArrowDown") { event.preventDefault(); setIndex((value) => Math.min(value + 1, results.length - 1)); }
              if (event.key === "ArrowUp") { event.preventDefault(); setIndex((value) => Math.max(value - 1, 0)); }
              if (event.key === "Enter") { event.preventDefault(); go(results[index]); }
            }}
            placeholder="Search admin pages"
            aria-label="Search admin pages"
            className="h-12 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-muted"
          />
          <kbd className="rounded border border-border px-1.5 text-[10.5px] text-muted">Esc</kbd>
        </div>
        <ul className="max-h-[320px] overflow-y-auto p-1.5" role="listbox" aria-label="Pages">
          {results.length === 0 ? <li className="px-3 py-6 text-center text-[13.5px] text-muted">No pages match.</li> : null}
          {results.map((item, itemIndex) => {
            const ItemIcon = item.icon;
            return (
              <li key={item.href} role="option" aria-selected={itemIndex === index}>
                <button
                  type="button"
                  onMouseEnter={() => setIndex(itemIndex)}
                  onClick={() => go(item)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] ${itemIndex === index ? "bg-surface-secondary" : ""}`}
                >
                  <ItemIcon size={17} className="text-muted" aria-hidden="true" />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function NavRow({ item, active, collapsed, onNavigate }: { item: AdminNavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const ItemIcon = item.icon;
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={`${collapsed ? RAIL_BUTTON : `${ROW} gap-2.5 px-2.5`} ${active ? ROW_ACTIVE : ROW_IDLE}`}
    >
      <ItemIcon size={18} weight={active ? "fill" : "regular"} className="shrink-0" aria-hidden="true" />
      {!collapsed ? <span className="flex-1 truncate">{item.label}</span> : null}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <div className="flex justify-center">
      <Tooltip delay={0}>
        <Tooltip.Trigger>{link}</Tooltip.Trigger>
        <Tooltip.Content placement="right">{item.label}</Tooltip.Content>
      </Tooltip>
    </div>
  );
}

function SidebarContent({ admin, collapsed, onNavigate, onClose, onSearch }: { admin: AdminMe; collapsed: boolean; onNavigate?: () => void; onClose?: () => void; onSearch: () => void }) {
  const pathname = usePathname() ?? "/admin";
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const initials = getInitials(admin.display_name) || "A";
  const isDark = resolvedTheme === "dark";

  return (
    <div className="flex h-full flex-col gap-2 text-sidebar-foreground">
      <div className={`${PANEL} flex min-h-0 flex-1 flex-col`}>
        <div className={`flex h-14 shrink-0 items-center ${collapsed ? "justify-center" : "justify-between pr-2 pl-4"}`}>
          <Link href="/admin" aria-label="Admin overview" onClick={onNavigate} className="flex min-w-0 items-center gap-2">
            <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-md">
              {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
              <img src="/logo.png" alt="" className="size-6 object-contain" />
            </span>
            {!collapsed ? (
              <>
                <span className="text-[16px] font-bold tracking-tight">Rekordly</span>
                <AdminBadge />
              </>
            ) : null}
          </Link>
          {!collapsed ? (
            <button
              type="button"
              onClick={onClose ?? toggleSidebar}
              aria-label={onClose ? "Close menu" : "Collapse sidebar"}
              className="grid size-8 cursor-pointer place-items-center rounded-lg text-sidebar-label transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground"
            >
              {onClose ? <X size={16} aria-hidden="true" /> : <SidebarSimple size={16} aria-hidden="true" />}
            </button>
          ) : null}
        </div>

        <nav aria-label="Admin navigation" className={`scrollbar-none flex-1 overflow-y-auto border-t border-sidebar-border ${collapsed ? "space-y-1 px-1.5 py-2" : "p-2"}`}>
          {collapsed ? (
            <>
              <button type="button" onClick={toggleSidebar} aria-label="Expand sidebar" className={`${RAIL_BUTTON} ${ROW_IDLE}`}>
                <SidebarSimple size={18} aria-hidden="true" />
              </button>
              <button type="button" onClick={onSearch} aria-label="Search admin pages" className={`${RAIL_BUTTON} ${ROW_IDLE}`}>
                <MagnifyingGlass size={18} aria-hidden="true" />
              </button>
            </>
          ) : (
            <button type="button" onClick={() => { onNavigate?.(); onSearch(); }} className={`${ROW} mb-2 gap-2.5 border border-sidebar-border px-2.5 ${ROW_IDLE}`}>
              <MagnifyingGlass size={16} className="shrink-0" aria-hidden="true" />
              <span className="flex-1 text-left">Search</span>
              <kbd className="rounded border border-sidebar-border px-1 font-sans text-[10px] text-sidebar-label">Ctrl K</kbd>
            </button>
          )}

          {GROUPS.map((group, index) => (
            <div key={group.title}>
              {index > 0 ? (
                collapsed ? <div className="mx-2 my-2 h-px bg-sidebar-border" /> : <p className="mt-4 mb-1 px-2.5 text-[11px] font-semibold tracking-[0.06em] text-sidebar-label uppercase">{group.title}</p>
              ) : null}
              <ul className={collapsed ? "space-y-1" : "space-y-0.5"}>
                {group.items.map((item) => (
                  <li key={item.href}>
                    <NavRow item={item} active={isActive(pathname, item.href)} collapsed={collapsed} onNavigate={onNavigate} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      {/* Account */}
      <div className={`${PANEL} shrink-0 p-1.5`}>
        <div className={`flex items-center ${collapsed ? "justify-center" : "gap-1"}`}>
          {!collapsed ? (
            <div className="flex min-w-0 flex-1 items-center gap-2.5 p-1">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-sidebar-border bg-sidebar-hover text-[12px] font-bold">{initials}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{admin.display_name || "Admin"}</span>
                <span className="block truncate text-[11.5px] text-sidebar-label">Platform admin</span>
              </span>
            </div>
          ) : null}
          <Dropdown>
            <Dropdown.Trigger
              aria-label="Account menu"
              className={`relative grid shrink-0 cursor-pointer place-items-center rounded-lg outline-none transition-colors hover:bg-sidebar-hover ${collapsed ? "size-10" : "size-8 text-sidebar-label hover:text-sidebar-foreground"}`}
            >
              {collapsed ? (
                <span className="grid size-8 place-items-center rounded-lg border border-sidebar-border bg-sidebar-hover text-[12px] font-bold">{initials}</span>
              ) : (
                <DotsThreeVertical size={18} aria-hidden="true" />
              )}
            </Dropdown.Trigger>
            <Dropdown.Popover placement="top end" className="w-[232px] rounded-xl bg-overlay p-1">
              <div className="flex items-center gap-2.5 border-b border-border px-2.5 pt-1.5 pb-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-tertiary text-[12px] font-bold" aria-hidden="true">{initials}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold">{admin.display_name || "Admin"}</span>
                  <span className="block truncate text-[11.5px] text-muted">{admin.email}</span>
                </span>
              </div>
              <Dropdown.Menu
                className="pt-1"
                aria-label="Account"
                onAction={(key) => {
                  if (key === "app") { onNavigate?.(); router.push("/dashboard"); }
                  if (key === "theme") setTheme(isDark ? "light" : "dark");
                  if (key === "signout") void adminSignOut();
                }}
              >
                <Dropdown.Item key="app" id="app" textValue="Open Rekordly" className="rounded-lg px-3 py-2 text-[13px]">
                  <ArrowSquareOut size={16} aria-hidden="true" />
                  Open Rekordly
                </Dropdown.Item>
                <Dropdown.Item key="theme" id="theme" textValue="Theme" className="rounded-lg px-3 py-2 text-[13px]">
                  {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
                  {isDark ? "Light mode" : "Dark mode"}
                </Dropdown.Item>
                <Dropdown.Item key="signout" id="signout" textValue="Sign out" className="rounded-lg px-3 py-2 text-[13px] text-danger hover:bg-danger-soft focus:bg-danger-soft">
                  <SignOut size={16} aria-hidden="true" />
                  Sign out
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/admin";
  const router = useRouter();
  const collapsed = useUIStore((state) => state.isSidebarCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const me = useQuery({ queryKey: adminKeys.me(), queryFn: () => adminApi.me(), retry: false, staleTime: 60_000 });
  const status = me.isError ? errorStatus(me.error) : null;

  useEffect(() => {
    if (status === 401) {
      clearAdminSessionMarker();
      router.replace(`/admin/login?return_to=${encodeURIComponent(adminPath(pathname))}`);
    }
  }, [status, router, pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (me.isPending || status === 401) {
    return (
      <FullScreen>
        <div role="status" className="flex items-center gap-3 text-[14px] text-muted">
          <span className="size-4 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
          Checking access…
        </div>
      </FullScreen>
    );
  }

  if (me.isError || !me.data?.is_platform_admin) {
    const forbidden = status === 403 || (me.isSuccess && !me.data?.is_platform_admin);
    return (
      <FullScreen>
        <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-7 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-danger/10 text-danger"><ShieldWarning size={24} /></span>
          <h1 className="mt-4 text-[18px] font-semibold">{forbidden ? "Platform admin access required" : "Couldn't open the admin portal"}</h1>
          <p className="mt-2 text-[13.5px] text-muted">
            {forbidden ? "This area is only for Rekordly platform admins. If you need access, ask an existing admin." : "Something went wrong checking your access. Try again in a moment."}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {forbidden ? <AppButton variant="secondary" label="Use another account" onPress={() => void adminSignOut()} /> : <AppButton variant="secondary" label="Try again" onPress={() => void me.refetch()} />}
            <AppButton label="Go to Rekordly" onPress={() => router.replace("/dashboard")} />
          </div>
        </div>
      </FullScreen>
    );
  }

  const admin = me.data;
  const current = ALL_ITEMS.find((item) => isActive(pathname, item.href));

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      {/* Desktop: floating, collapsible */}
      <aside className={`hidden h-full shrink-0 py-2 pl-2 transition-[width] duration-300 ease-out lg:block ${collapsed ? "w-[68px]" : "w-[248px]"}`}>
        <SidebarContent admin={admin} collapsed={collapsed} onSearch={() => setSearchOpen(true)} />
      </aside>

      {/* Phones and tablets: drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="absolute inset-0 bg-backdrop backdrop-blur-sm" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <div className="relative h-full w-[268px] max-w-[85vw] bg-background p-2">
            <SidebarContent admin={admin} collapsed={false} onNavigate={() => setDrawerOpen(false)} onClose={() => setDrawerOpen(false)} onSearch={() => setSearchOpen(true)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-separator bg-background/85 px-3 backdrop-blur lg:hidden">
          <button type="button" aria-label="Open menu" onClick={() => setDrawerOpen(true)} className="grid size-9 cursor-pointer place-items-center rounded-lg hover:bg-surface-secondary">
            <List size={20} />
          </button>
          <span className="flex min-w-0 flex-1 items-center gap-2 text-[15px] font-semibold">
            <span className="truncate">{current?.label ?? "Admin"}</span>
            <AdminBadge />
          </span>
          <button type="button" aria-label="Search admin pages" onClick={() => setSearchOpen(true)} className="grid size-9 cursor-pointer place-items-center rounded-lg hover:bg-surface-secondary">
            <MagnifyingGlass size={19} />
          </button>
        </header>
        <main className="flex flex-1 flex-col px-4 pt-4 pb-10 sm:px-6 lg:px-8 lg:pt-6">{children}</main>
      </div>

      <AdminSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
