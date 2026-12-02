"use client";

// Settings → Notifications.
// - Channels: which ways Rekordly may reach you (in-app, push, email,
//   WhatsApp), per kind of update. A channel the server hasn't set up shows
//   "Unavailable" and can't be switched. Security and billing are always on.
// - Connect WhatsApp: get a short code, open WhatsApp and send "LINK <code>"
//   to Rekordly. Once linked you can also log sales and expenses by text.
//
// Preferences are saved for the whole account (no workspace), and anything
// you haven't switched off counts as on, matching the API.

import { Bell, BellRinging, ChatCircleDots, Copy, DeviceMobile, Envelope, LockSimple, WhatsappLogo } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ComponentType } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppSwitch } from "@/components/ui/app-switch";
import { CardSkeleton } from "@/components/ui/cards";
import { StatusPill } from "@/components/ui/page";
import { SettingsPage, SettingsPanel } from "@/components/ui/settings";
import { docsSharingApi, docsSharingKeys } from "@/lib/docs-sharing";
import type { NotificationChannel, NotificationPreference, WhatsAppLinkCode } from "@/types/docs-sharing";

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

const CHANNELS: { key: NotificationChannel; label: string; icon: ComponentType<{ size?: number; className?: string }> }[] = [
  { key: "in_app", label: "In-app", icon: Bell },
  { key: "push", label: "Push", icon: DeviceMobile },
  { key: "email", label: "Email", icon: Envelope },
  { key: "whatsapp", label: "WhatsApp", icon: WhatsappLogo },
];

/** Kinds of update, each covering the API categories it is sent under. */
const TOPICS: { label: string; description: string; categories: string[]; locked?: boolean }[] = [
  { label: "Sales & invoices", description: "New sales, invoices sent or paid, quotes accepted", categories: ["sales", "invoice", "financial_document"] },
  { label: "Money & books", description: "Payments recorded and items that need fixing", categories: ["finance", "posting_issue"] },
  { label: "Stock", description: "Low stock and stock changes", categories: ["inventory"] },
  { label: "Team", description: "Invites, joins and role changes", categories: ["team"] },
  { label: "Deliveries", description: "Documents delivered or failed to send", categories: ["delivery"] },
  { label: "Reviews & operations", description: "Drafts waiting for review and daily operations", categories: ["review_required", "operations"] },
  { label: "Security", description: "Sign-ins, password and device changes", categories: ["security"], locked: true },
  { label: "Billing", description: "Plan, payment and renewal notices", categories: ["billing"], locked: true },
];

/** Off only if the user switched it off (no saved row means on). */
function isOn(prefs: NotificationPreference[], categories: string[], channel: NotificationChannel) {
  return !categories.some((category) => prefs.some((pref) => pref.category === category && pref.channel === channel && !pref.enabled && pref.workspace_id == null));
}

function useCountdown(expiresAt: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return left;
}

function ConnectWhatsApp({ available }: { available: boolean }) {
  const [link, setLink] = useState<WhatsAppLinkCode | null>(null);
  const secondsLeft = useCountdown(link?.expires_at);
  const expired = secondsLeft === 0;

  const create = useMutation({
    mutationFn: () => docsSharingApi.createWhatsAppLinkCode(),
    onSuccess: (data) => setLink(data),
    onError: (err) => toast.danger(errorText(err, "Couldn't create a link code. Try again.")),
  });

  const openWhatsApp = () => {
    if (link?.wa_me_url) window.open(link.wa_me_url, "_blank", "noopener,noreferrer");
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(`LINK ${link.code}`);
      toast.success("Copied");
    } catch {
      toast.danger("Couldn't copy. Type the code in WhatsApp instead.");
    }
  };

  return (
    <SettingsPanel icon={ChatCircleDots} title="Connect WhatsApp" action={!available ? <StatusPill>Unavailable</StatusPill> : undefined}>
      <p className="text-[13.5px] leading-relaxed text-muted">
        Link your WhatsApp to get updates there. You can also text Rekordly to log sales and expenses with AI, for example
        <span className="font-medium text-foreground"> &ldquo;Sold 3 bags of rice for ₦45,000 cash&rdquo;</span>.
      </p>

      {!available ? (
        <Alert className="mt-3" status="info" description="WhatsApp isn't set up on Rekordly yet. Check back soon." />
      ) : link && !expired ? (
        <div className="mt-4 rounded-[14px] border border-border bg-surface-secondary p-4">
          <p className="text-[12.5px] text-muted">Send this message to Rekordly on WhatsApp</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="font-mono text-[22px] font-semibold tracking-[0.18em]" aria-label={`Link code ${link.code.split("").join(" ")}`}>
              LINK {link.code}
            </span>
            <AppButton size="sm" variant="ghost" startContent={<Copy size={14} />} label="Copy" onPress={() => void copy()} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <AppButton startContent={<WhatsappLogo size={16} weight="fill" />} label="Open WhatsApp" onPress={openWhatsApp} />
            {secondsLeft !== null ? (
              <span className="text-[12.5px] text-muted">
                Expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
              </span>
            ) : null}
          </div>
          <p className="mt-3 text-[12px] text-muted">Send it from the phone number you want to link. The code works once.</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <AppButton startContent={<WhatsappLogo size={16} weight="fill" />} label={expired ? "Get a new code" : "Get link code"} isLoading={create.isPending} onPress={() => create.mutate()} />
          {expired ? <span className="text-[12.5px] text-muted">That code expired.</span> : null}
        </div>
      )}
    </SettingsPanel>
  );
}

export function NotificationSettings() {
  const queryClient = useQueryClient();
  const prefsQ = useQuery({ queryKey: docsSharingKeys.prefs(), queryFn: () => docsSharingApi.listPreferences() });
  const channelsQ = useQuery({ queryKey: docsSharingKeys.channels(), queryFn: () => docsSharingApi.listChannels() });

  const available = (channel: NotificationChannel) =>
    channel === "in_app" || Boolean((channelsQ.data ?? []).find((status) => status.channel === channel)?.enabled);

  const toggle = useMutation({
    mutationFn: async ({ categories, channel, enabled }: { categories: string[]; channel: NotificationChannel; enabled: boolean }) => {
      for (const category of categories) await docsSharingApi.updatePreference({ category, channel, enabled });
    },
    // Flip the switch straight away; roll back if saving fails.
    onMutate: async ({ categories, channel, enabled }) => {
      await queryClient.cancelQueries({ queryKey: docsSharingKeys.prefs() });
      const previous = queryClient.getQueryData<NotificationPreference[]>(docsSharingKeys.prefs());
      queryClient.setQueryData<NotificationPreference[]>(docsSharingKeys.prefs(), (current = []) => {
        const rest = current.filter((pref) => !(pref.workspace_id == null && pref.channel === channel && categories.includes(pref.category)));
        return [...rest, ...categories.map((category, index) => ({ id: -1 - index, user_id: 0, workspace_id: null, category, channel, enabled }))];
      });
      return { previous };
    },
    onError: (err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(docsSharingKeys.prefs(), context.previous);
      toast.danger(errorText(err, "Couldn't save that change"));
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: docsSharingKeys.prefs() }),
  });

  const prefs = prefsQ.data ?? [];
  const loading = prefsQ.isPending || channelsQ.isPending;

  return (
    <SettingsPage title="Notifications" description="Choose how Rekordly keeps you updated.">
      <SettingsPanel icon={BellRinging} title="Channels">
        {/* Channel status strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CHANNELS.map(({ key, label, icon: Icon }) => (
            <div key={key} className="flex items-center gap-2 rounded-[12px] border border-border px-3 py-2.5">
              <Icon size={17} className={available(key) ? "text-primary" : "text-muted"} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{label}</span>
              {channelsQ.isPending ? null : available(key) ? <StatusPill tone="success" dot>On</StatusPill> : <StatusPill>Unavailable</StatusPill>}
            </div>
          ))}
        </div>

        {prefsQ.isError ? <Alert className="mt-4" status="error" description="Couldn't load your notification settings. Reload to try again." /> : null}

        {loading ? (
          <CardSkeleton className="mt-4" lines={5} />
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] border-separate border-spacing-0 text-[13.5px]">
              <caption className="sr-only">Notification channels for each kind of update</caption>
              <thead>
                <tr>
                  <th scope="col" className="pb-2 text-left text-[12px] font-medium text-muted">Update</th>
                  {CHANNELS.map(({ key, label }) => (
                    <th key={key} scope="col" className="w-[84px] pb-2 text-center text-[12px] font-medium text-muted">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {TOPICS.map((topic) => (
                  <tr key={topic.label}>
                    <th scope="row" className="border-t border-separator py-3 pr-3 text-left font-normal">
                      <span className="flex items-center gap-1.5 font-medium">
                        {topic.label}
                        {topic.locked ? <LockSimple size={13} className="text-muted" aria-label="Always on" /> : null}
                      </span>
                      <span className="block text-[12px] text-muted">{topic.locked ? "Always on, for your safety" : topic.description}</span>
                    </th>
                    {CHANNELS.map(({ key, label }) => {
                      const canUse = available(key);
                      const on = topic.locked ? canUse : canUse && isOn(prefs, topic.categories, key);
                      return (
                        <td key={key} className="border-t border-separator py-3 text-center">
                          <div className="inline-flex">
                            <AppSwitch
                              aria-label={`${topic.label} by ${label}`}
                              isSelected={on}
                              isDisabled={topic.locked || !canUse}
                              onChange={(enabled) => toggle.mutate({ categories: topic.categories, channel: key, enabled })}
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
        <p className="mt-3 text-[12px] text-muted">Push needs notifications allowed on your phone or browser. WhatsApp needs your number linked below.</p>
      </SettingsPanel>

      <ConnectWhatsApp available={!channelsQ.isPending && available("whatsapp")} />
    </SettingsPage>
  );
}
