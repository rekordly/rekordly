"use client";

// Admin → Overview: platform KPIs and shortcuts to whatever needs attention.

import { ArrowRight, ChartLineUp, ClipboardText, CreditCard, Cpu, EnvelopeSimple, ShieldWarning, Storefront, UserPlus, UsersThree } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { KpiCard } from "@/components/ui/cards";
import { Page, PageHeader } from "@/components/ui/page";
import { adminApi, adminKeys, formatMicroUsd } from "@/lib/admin-ops";
import { formatPrice } from "@/lib/money";

import { LoadError } from "./admin-ui";

const n = (value: number | undefined) => (value ?? 0).toLocaleString();

export function AdminOverviewPage() {
  const q = useQuery({ queryKey: adminKeys.overview(), queryFn: () => adminApi.overview(), refetchInterval: 60_000 });
  const o = q.data;
  const loading = q.isPending;

  const issues = o
    ? [
        o.failed_jobs_count > 0 && { href: "/admin/operations", label: `${n(o.failed_jobs_count)} failed jobs to retry`, icon: ShieldWarning, tone: "text-danger" },
        o.open_contact_inquiries > 0 && { href: "/admin/contacts", label: `${n(o.open_contact_inquiries)} open contact inquiries`, icon: EnvelopeSimple, tone: "text-warning" },
        o.pending_beta_waitlist > 0 && { href: "/admin/beta", label: `${n(o.pending_beta_waitlist)} people waiting for beta access`, icon: ClipboardText, tone: "text-accent" },
        o.disabled_users > 0 && { href: "/admin/users", label: `${n(o.disabled_users)} disabled accounts`, icon: UsersThree, tone: "text-muted" },
      ].filter((item): item is { href: string; label: string; icon: typeof ShieldWarning; tone: string } => Boolean(item))
    : [];

  return (
    <Page>
      <PageHeader title="Overview" description="How Rekordly is doing right now." />
      {q.isError ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard icon={UsersThree} label="Users" loading={loading} value={n(o?.total_users)} hint={`${n(o?.new_users_today)} joined today`} href="/admin/users" tone="brand" />
        <KpiCard icon={UserPlus} label="Growth" loading={loading} value={`+${n(o?.new_users_7d)}`} hint={`7 days · +${n(o?.new_users_30d)} in 30 days`} />
        <KpiCard icon={Storefront} label="Workspaces" loading={loading} value={n(o?.total_workspaces)} hint={`${n(o?.business_workspaces)} business · ${n(o?.personal_workspaces)} personal`} />
        <KpiCard icon={CreditCard} label="Paid subscriptions" loading={loading} value={n(o?.active_paid_subscriptions)} hint={`MRR ${formatPrice(o?.mrr_minor ?? 0, "NGN")}`} href="/admin/billing" />
        <KpiCard icon={Cpu} label="AI spend (30 days)" loading={loading} value={formatMicroUsd(o?.ai_spend_30d_micro_usd ?? 0)} hint={`${Math.round((o?.ai_cache_hit_rate ?? 0) * 100)}% cache hits`} href="/admin/resources" />
        <KpiCard icon={EnvelopeSimple} label="Open inquiries" loading={loading} value={n(o?.open_contact_inquiries)} href="/admin/contacts" />
        <KpiCard icon={ClipboardText} label="Beta waitlist" loading={loading} value={n(o?.pending_beta_waitlist)} hint="Pending" href="/admin/beta" />
        <KpiCard icon={ShieldWarning} label="Failed jobs" loading={loading} value={n(o?.failed_jobs_count)} href="/admin/operations" tone={o && o.failed_jobs_count > 0 ? "accent" : "plain"} />
      </div>

      <section className="mt-6 rounded-2xl border border-border bg-surface p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><ChartLineUp size={18} className="text-primary" />Needs attention</h2>
        {loading ? <p className="mt-3 text-[13.5px] text-muted">Loading…</p> : issues.length === 0 ? (
          <p className="mt-3 text-[13.5px] text-muted">Nothing needs attention right now.</p>
        ) : (
          <ul className="mt-3 divide-y divide-separator">
            {issues.map(({ href, label, icon: Icon, tone }) => (
              <li key={href}>
                <Link href={href} className="group flex items-center gap-3 py-3 text-[14px]">
                  <Icon size={18} className={tone} />
                  <span className="flex-1">{label}</span>
                  <ArrowRight size={15} className="text-muted transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
