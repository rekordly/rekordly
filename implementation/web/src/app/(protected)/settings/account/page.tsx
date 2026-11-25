"use client";

import { CreditCard, LockKey } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { AccountSecurityPrivacyPanel } from "@/components/features/bp16-settings-panels";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { Page, PageHeader, SectionHeader } from "@/components/ui/page";
import { AUTH_ROUTES } from "@/lib/auth";
import { billingApi, billingKeys } from "@/lib/billing";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";

export default function AccountPage() {
  const scope = useActiveWorkspace();
  const workspaceId = scope.workspaceId;
  const canViewBilling = Boolean(workspaceId) && hasWorkspacePermission(scope, PERMISSIONS.BILLING_VIEW);
  const subject = useQuery({
    queryKey: billingKeys.workspaceSubject(workspaceId ?? 0),
    queryFn: () => billingApi.getWorkspaceBillingSubject(workspaceId!),
    enabled: canViewBilling,
  });
  const subjectId = subject.data?.subject.id;
  const subscription = useQuery({
    queryKey: billingKeys.subscription(subjectId ?? 0),
    queryFn: () => billingApi.getSubscription(subjectId!),
    enabled: Boolean(subjectId) && canViewBilling,
  });

  return (
    <Page>
      <PageHeader title="Account profile" description="Manage your personal information, sign-in and privacy." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <AccountSecurityPrivacyPanel />
        </div>
        <aside className="order-first space-y-6 lg:order-last lg:sticky lg:top-4 lg:self-start">
          {canViewBilling ? (
            <DashboardCard>
              <SectionHeader title="Current plan" description={scope.active?.name} />
              <p className="mt-3 text-lg font-semibold">
                {subject.isError || subscription.isError ? "Plan unavailable"
                  : subscription.data ? subscription.data.plan?.display_name ?? "No plan assigned"
                    : "Loading plan…"}
              </p>
              <Link href="/billing" className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-primary">
                <CreditCard aria-hidden="true" /> Plan &amp; billing
              </Link>
            </DashboardCard>
          ) : null}
          <DashboardCard>
            <SectionHeader title="Password" description="Request a reset link using your sign-in email." />
            <Link href={AUTH_ROUTES.FORGOT_PASSWORD} className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-primary">
              <LockKey aria-hidden="true" /> Reset password
            </Link>
          </DashboardCard>
        </aside>
      </div>
    </Page>
  );
}
