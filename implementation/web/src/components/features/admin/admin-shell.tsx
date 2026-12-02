"use client";

// Platform admin portal shell: checks GET /admin/ops/me before showing
// anything. Not signed in (401) → sign-in page; signed in but not a
// platform admin (403) → a plain "access required" screen with no admin data.

import {
  ArrowSquareOut,
  ChartLineUp,
  ClipboardText,
  CreditCard,
  Cpu,
  EnvelopeSimple,
  List,
  ShieldWarning,
  SignOut,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { AppButton } from "@/components/ui/app-button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { adminApi, adminKeys, errorStatus } from "@/lib/admin-ops";

const NAV = [
  { href: "/admin", label: "Overview", icon: ChartLineUp },
  { href: "/admin/users", label: "Users & Accounts", icon: UsersThree },
  { href: "/admin/billing", label: "Billing & Subscriptions", icon: CreditCard },
  { href: "/admin/resources", label: "AI & Resources", icon: Cpu },
  { href: "/admin/beta", label: "Beta Waitlist", icon: ClipboardText },
  { href: "/admin/contacts", label: "Contact Details & Inquiries", icon: EnvelopeSimple },
  { href: "/admin/operations", label: "Queues & Audit Log", icon: ShieldWarning },
] as const;

const ROW = "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors";
const ROW_IDLE = "text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-foreground";
const ROW_ACTIVE = "bg-sidebar-active font-semibold text-sidebar-active-foreground";

function isActive(pathname: string, href: string) {
  // On admin.rekordly.com the address bar shows "/users" for "/admin/users".
  const path = pathname.startsWith("/admin") ? pathname : `/admin${pathname === "/" ? "" : pathname}`;
  return href === "/admin" ? path === "/admin" : path === href || path.startsWith(`${href}/`);
}

function FullScreen({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center bg-background px-4">{children}</div>;
}

function Nav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="Admin" className="space-y-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`${ROW} ${active ? ROW_ACTIVE : ROW_IDLE}`}>
            <Icon size={18} weight={active ? "fill" : "regular"} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/admin";
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const me = useQuery({ queryKey: adminKeys.me(), queryFn: () => adminApi.me(), retry: false, staleTime: 60_000 });
  const status = me.isError ? errorStatus(me.error) : null;

  useEffect(() => {
    if (status === 401) router.replace("/login?return_to=/admin");
  }, [status, router]);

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
          <div className="mt-6 flex justify-center gap-2">
            {forbidden ? null : <AppButton variant="secondary" label="Try again" onPress={() => void me.refetch()} />}
            <AppButton label="Go to Rekordly" onPress={() => router.replace("/dashboard")} />
          </div>
        </div>
      </FullScreen>
    );
  }

  const admin = me.data;
  const sidebar = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
        <img src="/logo.png" alt="" className="size-6 rounded-md object-contain" />
        <span className="text-[16px] font-bold tracking-tight">Rekordly</span>
        <span className="rounded-md bg-danger/10 px-1.5 py-0.5 text-[10.5px] font-semibold tracking-[0.04em] text-danger uppercase">Admin</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2"><Nav pathname={pathname} onNavigate={onNavigate} /></div>
      <div className="border-t border-sidebar-border p-3">
        <p className="truncate text-[13px] font-semibold">{admin.display_name || "Admin"}</p>
        <p className="truncate text-[12px] text-sidebar-muted">{admin.email}</p>
        <div className="mt-2 flex items-center gap-1">
          <ThemeToggle />
          <Link href="/dashboard" className={`${ROW} ${ROW_IDLE} h-8 w-auto flex-1`}><ArrowSquareOut size={15} />Open app</Link>
          <Link href="/login" aria-label="Switch account" className={`${ROW} ${ROW_IDLE} h-8 w-8 justify-center px-0`}><SignOut size={15} /></Link>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside className="hidden w-[248px] shrink-0 p-2 lg:block">
        <div className="h-full rounded-2xl border border-sidebar-border bg-sidebar">{sidebar()}</div>
      </aside>

      {menuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/30" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[272px] max-w-[85%] border-r border-sidebar-border bg-sidebar">{sidebar(() => setMenuOpen(false))}</aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-separator bg-background/85 px-4 backdrop-blur lg:hidden">
          <button type="button" aria-label="Open menu" onClick={() => setMenuOpen(true)} className="grid size-9 cursor-pointer place-items-center rounded-lg hover:bg-surface-secondary">
            {menuOpen ? <X size={20} /> : <List size={20} />}
          </button>
          <span className="text-[15px] font-semibold">Rekordly Admin</span>
        </header>
        <main className="flex flex-1 flex-col px-4 pt-4 pb-10 sm:px-6 lg:px-8 lg:pt-6">{children}</main>
      </div>
    </div>
  );
}
