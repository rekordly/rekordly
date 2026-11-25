"use client";

import { toast } from "@heroui/react";
import { Desktop } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { Page, PageHeader, StatusPill } from "@/components/ui/page";
import { apiClient } from "@/lib/api";

interface SessionRow {
  id: number;
  kind: string;
  device_label?: string;
  issued_at: string;
  expires_at: string;
  current?: boolean;
}

export default function SessionsPage() {
  const sessionsQuery = useQuery({
    queryKey: ["me-sessions"],
    queryFn: () => apiClient.get<{ sessions: SessionRow[] }>("/api/v1/me/sessions").then((r) => r.sessions ?? []),
  });

  const handleRevokeSession = async (sessionId: number) => {
    try {
      await apiClient.delete(`/api/v1/me/sessions/${sessionId}`);
      toast.success("Session revoked");
      sessionsQuery.refetch();
    } catch (err: unknown) {
      toast.danger(err instanceof Error ? err.message : "Failed to revoke session");
    }
  };

  return (
    <Page>
      <PageHeader title="Signed-in devices" description="Review and revoke active sign-ins for your account." />
        <div className="rounded-3xl border border-border/60 bg-surface p-6 space-y-4 max-w-2xl">
          <h2 className="font-heading text-sm font-bold text-foreground flex items-center gap-2">
            <Desktop size={18} className="text-primary" /> Signed-in Devices
          </h2>
          {sessionsQuery.isPending ? (
            <p className="text-xs text-muted">Loading sessions...</p>
          ) : sessionsQuery.isError ? (
            <Alert status="error" description="Could not load signed-in devices." />
          ) : (sessionsQuery.data?.length ?? 0) === 0 ? (
            <Alert status="info" description="No active device sessions reported." />
          ) : (
            <div className="divide-y divide-border/30">
              {(sessionsQuery.data ?? []).map((s) => (
                <div key={s.id} className="flex items-center justify-between py-3 text-xs">
                  <div>
                    <div className="font-semibold text-foreground">{s.device_label || "Browser Session"}</div>
                    <div className="text-muted">
                      Issued {new Date(s.issued_at).toLocaleString()} • Expires {new Date(s.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {s.current ? (
                      <StatusPill tone="success">Current device</StatusPill>
                    ) : (
                      <AppButton size="sm" variant="ghost" label="Revoke" onPress={() => handleRevokeSession(s.id)} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
    </Page>
  );
}
