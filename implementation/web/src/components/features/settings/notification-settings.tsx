"use client";

// Settings → Notifications: which kinds of notice reach you on which channel
// (in-app, push, email, WhatsApp), and connecting your WhatsApp number.
// Security and billing notices are always on. Channels the server has no
// provider for are shown as unavailable.

import { Bell, ChatCircleText, Copy, Lock, WhatsappLogo } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSwitch } from "@/components/ui/app-switch";
import { CardSkeleton } from "@/components/ui/cards";
import { SettingsPage, SettingsPanel } from "@/components/ui/settings";
import { docsSharingApi, docsSharingKeys } from "@/lib/docs-sharing";
import type { NotificationChannel, NotificationPreference, WhatsAppLinkCode } from "@/types/docs-sharing";

export const CHANNELS: { key: NotificationChannel; label: string }[] = [
  { key: "in_app", label: "In-app" },
  { key: "push", label: "Push" },
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
];

export const CATEGORIES: { key: string; label: string; description: string; locked?: boolean }[] = [
  { key: "financial_document", label: "Invoices & documents", description: "Payments received, invoices viewed, quotes accepted" },
  { key: "delivery", label: "Deliveries", description: "Orders shipped, delivered or returned" },
  { key: "operations", label: "Business activity", description: "Low stock, staff actions and daily summaries" },
  { key: "insight", label: "Tips & insights", description: "Trends in your numbers and suggestions" },
  { key: "security", label: "Security", description: "Sign-ins, password and access changes", locked: true },
  { key: "billing", label: "Billing", description: "Plan renewals, receipts and failed payments", locked: true },
];

/** No saved row means the default: on. */
export function preferenceEnabled(prefs: readonly NotificationPreference[], category: string, channel: NotificationChannel): boolean {
  const saved = prefs.find((pref) => pref.category === category && pref.channel === channel && pref.workspace_id === null)
    ?? prefs.find((pref) => pref.category === category && pref.channel === channel);
  return saved ? saved.enabled : true;
}

function minutesLeft(expiresAt: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
}

function ConnectWhatsApp({ available }: { available: boolean }) {
  const [link, setLink] = useState<WhatsAppLinkCode | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!link) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [link]);

  const create = useMutation({
    mutationFn: docsSharingApi.createWhatsAppLinkCode,
    onSuccess: (result) => { setNow(Date.now()); setLink(result); },
    onError: (error: Error) => toast.danger(error.message || "Couldn't create a link code. Try again."),
  });
  const expired = link ? minutesLeft(link.expires_at, now) === 0 : false;

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(`LINK ${link.code}`);
      toast.success("Copied");
    } catch {
      toast.danger("Couldn't copy. Type the message shown instead.");
    }
  };

  return (
    <SettingsPanel icon={WhatsappLogo} title="Connect WhatsApp">
      <p className="text-[13.5px] text-muted">
        Get notices on WhatsApp, and text Rekordly to log expenses and sales with AI, like
        {" "}<span className="font-medium text-foreground">&ldquo;Sold 3 bags of rice for ₦45,000&rdquo;</span>.
      </p>
      {!available ? (
        <Alert className="mt-3" status="info" description="WhatsApp isn't switched on for Rekordly yet. You can still get your code ready." />
      ) : null}
      {link && !expired ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface-secondary px-4 py-3">
            <div className="min-w-0">
              <p className="text-[12px] text-muted">Your code</p>
              <p className="font-mono text-[24px] font-bold tracking-[0.2em]" aria-live="polite">{link.code}</p>
            </div>
            <p className="ml-auto text-[12.5px] text-muted">Expires in {minutesLeft(link.expires_at, now)} min</p>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-[13.5px] text-muted">
            <li>Open WhatsApp with the button below.</li>
            <li>Send the message <span className="font-mono font-semibold text-foreground">LINK {link.code}</span> as it is.</li>
            <li>Rekordly replies to confirm your number is connected.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <AppButton
              startContent={<WhatsappLogo weight="fill" />}
              label="Open WhatsApp"
              onPress={() => window.open(link.wa_me_url, "_blank", "noopener,noreferrer")}
            />
            <AppButton variant="secondary" startContent={<Copy />} label="Copy message" onPress={() => void copy()} />
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <AppButton startContent={<ChatCircleText />} label={expired ? "Get a new code" : "Get my code"} isLoading={create.isPending} onPress={() => create.mutate()} />
          {expired ? <span className="text-[12.5px] text-muted">That code expired. Codes last 15 minutes.</span> : null}
        </div>
      )}
    </SettingsPanel>
  );
}

export function NotificationSettings() {
  const queryClient = useQueryClient();
  const channels = useQuery({ queryKey: docsSharingKeys.channels(), queryFn: docsSharingApi.listChannels, staleTime: 5 * 60_000 });
  const prefs = useQuery({ queryKey: docsSharingKeys.prefs(), queryFn: docsSharingApi.listPreferences });

  const available = (channel: NotificationChannel) =>
    channel === "in_app" || Boolean(channels.data?.find((status) => status.channel === channel)?.enabled);

  const toggle = useMutation({
    mutationFn: docsSharingApi.updatePreference,
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: docsSharingKeys.prefs() });
      const previous = queryClient.getQueryData<NotificationPreference[]>(docsSharingKeys.prefs());
      queryClient.setQueryData<NotificationPreference[]>(docsSharingKeys.prefs(), (rows = []) => [
        ...rows.filter((row) => !(row.category === change.category && row.channel === change.channel && row.workspace_id === null)),
        { id: 0, user_id: 0, workspace_id: null, category: change.category, channel: change.channel, enabled: change.enabled },
      ]);
      return { previous };
    },
    onError: (error: Error, _change, context) => {
      queryClient.setQueryData(docsSharingKeys.prefs(), context?.previous);
      toast.danger(error.message || "Couldn't save that change.");
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: docsSharingKeys.prefs() }),
  });

  return (
    <SettingsPage title="Notifications" description="Choose where each kind of notice reaches you.">
      <SettingsPanel icon={Bell} title="Channels">
        {prefs.isPending ? <CardSkeleton /> : prefs.isError ? (
          <Alert status="error" description="Couldn't load your notification settings. Refresh to try again." />
        ) : (
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[560px] border-separate border-spacing-0 text-left">
              <thead>
                <tr>
                  <th scope="col" className="px-1 pb-2 text-[12px] font-medium text-muted">Notice</th>
                  {CHANNELS.map((channel) => (
                    <th key={channel.key} scope="col" className="px-1 pb-2 text-center text-[12px] font-medium text-muted">
                      <span className="block">{channel.label}</span>
                      {!channels.isPending && !available(channel.key) ? (
                        <span className="mt-0.5 inline-block rounded-full bg-surface-tertiary px-1.5 py-px text-[10.5px] font-medium text-muted">Unavailable</span>
                      ) : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CATEGORIES.map((category) => (
                  <tr key={category.key}>
                    <th scope="row" className="border-t border-separator px-1 py-3 align-middle font-normal">
                      <span className="flex items-center gap-1.5 text-[14px] font-medium">
                        {category.label}
                        {category.locked ? <Lock size={13} className="text-muted" aria-label="Always on" /> : null}
                      </span>
                      <span className="block text-[12.5px] text-muted">{category.locked ? "Always on. " : ""}{category.description}</span>
                    </th>
                    {CHANNELS.map((channel) => {
                      const on = category.locked || preferenceEnabled(prefs.data ?? [], category.key, channel.key);
                      return (
                        <td key={channel.key} className="border-t border-separator px-1 py-3 text-center align-middle">
                          <div className="flex justify-center">
                            <AppSwitch
                              aria-label={`${category.label} on ${channel.label}`}
                              isSelected={available(channel.key) && on}
                              isDisabled={category.locked || !available(channel.key) || toggle.isPending}
                              onChange={(enabled) => toggle.mutate({ category: category.key, channel: channel.key, enabled })}
                            />
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsPanel>
      <ConnectWhatsApp available={available("whatsapp")} />
    </SettingsPage>
  );
}
