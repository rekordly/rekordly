"use client";

import { toast } from "@heroui/react";
import { ArrowSquareOut, ChatCircleText, CheckCircle, Coins, Cpu, Plus, Sparkle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";

import {
  ClassificationTrace,
  Conversation,
  ConversationEmptyState,
  DraftConfirmationCard,
  Message,
  MessageThinking,
  PromptInput,
} from "@/components/ai-elements";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { FormDrawer } from "@/components/ui/form-drawer";
import { Page, PageHeader, StatusPill } from "@/components/ui/page";
import { aiImportsApi, aiImportsKeys } from "@/lib/ai-imports";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { AIDraft } from "@/types/ai-imports";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

const BUSINESS_SUGGESTIONS = [
  "I bought printer paper for ₦12,000 from OfficeMart",
  "Paid ₦45,000 for diesel from Total Energies today",
  "Received ₦150,000 from Ada for branding design",
];

const PERSONAL_SUGGESTIONS = [
  "Spent ₦12,000 on groceries at Shoprite today",
  "Paid ₦8,000 for internet data bundle",
  "Received ₦350,000 monthly salary",
];

function AICaptureContent({ workspaceId, currency, isBusiness }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const queryClient = useQueryClient();
  const workspaceKind = isBusiness ? "business" : "personal";

  const canUseAI = hasWorkspacePermission(scope, PERMISSIONS.AI_USE);
  const canConfirm =
    hasWorkspacePermission(scope, PERMISSIONS.MONEY_CREATE) ||
    hasWorkspacePermission(scope, PERMISSIONS.PURCHASES_CREATE) ||
    hasWorkspacePermission(scope, PERMISSIONS.IMPORTS_CONFIRM);

  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [composerText, setComposerText] = useState("");
  const [previewDraftId, setPreviewDraftId] = useState<number | null>(null);
  const [optimisticUserText, setOptimisticUserText] = useState<string | null>(null);

  const usage = useQuery({
    queryKey: aiImportsKeys.aiUsage(workspaceId),
    queryFn: () => aiImportsApi.getAIUsage(workspaceId),
    enabled: canUseAI,
    refetchOnWindowFocus: true,
  });

  const conversations = useQuery({
    queryKey: aiImportsKeys.aiConversations(workspaceId),
    queryFn: () => aiImportsApi.listAIConversations(workspaceId),
    enabled: canUseAI,
  });

  const activeConvId = selectedConvId ?? conversations.data?.[0]?.id ?? null;

  const conversationDetail = useQuery({
    queryKey: aiImportsKeys.aiConversation(workspaceId, activeConvId ?? 0),
    queryFn: () => aiImportsApi.getAIConversation(workspaceId, activeConvId!),
    enabled: canUseAI && activeConvId !== null,
  });

  const accounts = useQuery({
    queryKey: moneyKeys.accounts(workspaceId),
    queryFn: () => moneyApi.listAccounts({ workspaceId }),
    enabled: canUseAI,
  });

  const categories = useQuery({
    queryKey: moneyKeys.categories(workspaceId, "all"),
    queryFn: () => moneyApi.listCategories({ workspaceId }),
    enabled: canUseAI,
  });

  const preview = useQuery({
    queryKey: ["bp12", workspaceId, "ai-preview", previewDraftId],
    queryFn: () => aiImportsApi.previewAIDraft(workspaceId, previewDraftId!),
    enabled: previewDraftId !== null,
  });

  const refreshAIState = (convId?: number | null) => {
    void queryClient.invalidateQueries({ queryKey: aiImportsKeys.aiUsage(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: aiImportsKeys.aiConversations(workspaceId) });
    if (convId) {
      void queryClient.invalidateQueries({ queryKey: aiImportsKeys.aiConversation(workspaceId, convId) });
    }
  };

  const createConversationMutation = useMutation({
    mutationFn: () => aiImportsApi.createAIConversation(workspaceId, {}),
    onSuccess: (conv) => {
      setSelectedConvId(conv.id);
      refreshAIState(conv.id);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Could not start a new conversation"),
  });

  const activeDraft = useMemo<AIDraft | null>(() => {
    const detail = conversationDetail.data;
    if (!detail) return null;
    if (detail.conversation.active_draft_id) {
      const found = detail.drafts.find((d) => d.id === detail.conversation.active_draft_id);
      if (found) return found;
    }
    return detail.drafts.find((d) => d.status === "draft" || d.status === "needs_review") ?? null;
  }, [conversationDetail.data]);

  const quickReplyChips = useMemo(() => {
    if (!activeDraft || activeDraft.status === "confirmed" || activeDraft.status === "discarded") return [];
    const chips: string[] = [];
    if (activeDraft.status === "draft" && canConfirm && !activeDraft.route_to_manual_flow) {
      chips.push("Confirm and record");
    }
    if (activeDraft.clarification_options.length > 0) {
      chips.push(...activeDraft.clarification_options.slice(0, 3));
    }
    return chips;
  }, [activeDraft, canConfirm]);

  const sendMessageMutation = useMutation({
    mutationFn: async (text: string) => {
      const cleaned = text.trim();
      setOptimisticUserText(cleaned);
      let convId = activeConvId;
      if (!convId) {
        const created = await aiImportsApi.createAIConversation(workspaceId, {});
        convId = created.id;
        setSelectedConvId(convId);
      }
      const res = await aiImportsApi.sendAIChatMessage(
        workspaceId,
        convId,
        {
          message: cleaned,
          scope_hint: workspaceKind,
          expected_draft_id: activeDraft && (activeDraft.status === "draft" || activeDraft.status === "needs_review") ? activeDraft.id : undefined,
          expected_revision: activeDraft && (activeDraft.status === "draft" || activeDraft.status === "needs_review") ? activeDraft.revision : undefined,
        },
        `ai-chat-${workspaceId}-${convId}-${Date.now()}`,
      );
      return res;
    },
    onSuccess: (res) => {
      setComposerText("");
      setOptimisticUserText(null);
      setSelectedConvId(res.conversation.id);
      if (res.confirmed?.id) {
        toast.success(`Recorded to your workspace ledger (#${res.confirmed.id}).`);
      }
      refreshAIState(res.conversation.id);
    },
    onError: (err) => {
      setOptimisticUserText(null);
      toast.danger(err instanceof Error ? err.message : "AI request failed — your credit was not consumed. You can retry or enter manually.");
      refreshAIState(activeConvId);
    },
  });

  const updateDraftMutation = useMutation({
    mutationFn: ({
      draftId,
      patch,
    }: {
      draftId: number;
      patch: Parameters<typeof aiImportsApi.updateAIDraft>[2];
    }) => aiImportsApi.updateAIDraft(workspaceId, draftId, patch),
    onSuccess: () => {
      toast.success("Draft updated — review before confirming.");
      refreshAIState(activeConvId);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to update draft"),
  });

  const confirmDraftMutation = useMutation({
    mutationFn: (draft: AIDraft) =>
      aiImportsApi.confirmAIDraft(workspaceId, draft.id, `confirm-ai-${workspaceId}-${draft.id}-r${draft.revision}`, {
        expected_revision: draft.revision,
      }),
    onSuccess: () => {
      toast.success("Recorded to your workspace ledger.");
      refreshAIState(activeConvId);
    },
    onError: (err) => {
      toast.danger(err instanceof Error ? err.message : "Confirmation blocked — check highlighted fields.");
      refreshAIState(activeConvId);
    },
  });

  const discardDraftMutation = useMutation({
    mutationFn: (draftId: number) => aiImportsApi.discardAIDraft(workspaceId, draftId),
    onSuccess: () => {
      toast.success("Draft discarded.");
      refreshAIState(activeConvId);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Failed to discard draft"),
  });

  if (!canUseAI) {
    return (
      <Page>
        <PageHeader title="Rekordly AI" description="Conversational capture for everyday expenses and income." />
        <Alert
          status="error"
          title="Permission required"
          description="You do not have permission (ai.use) to use AI chat in this workspace. Manual entry remains available."
        />
        <Link href="/transactions/new">
          <AppButton label="Switch to manual entry" />
        </Link>
      </Page>
    );
  }

  const u = usage.data;
  const moduleDisabled = u?.module_enabled === false;
  const planBlocked = u ? !u.plan_entitled : false;
  const totalRemaining = u?.total_credits_remaining ?? u?.credits_remaining ?? 0;
  const creditsExhausted = u ? u.plan_entitled && totalRemaining <= 0 : false;
  const dailyExhausted = u ? u.per_user_daily_limit > 0 && u.user_daily_used >= u.per_user_daily_limit : false;
  const composerBlocked = moduleDisabled || planBlocked || creditsExhausted || dailyExhausted;

  const messages = conversationDetail.data?.messages ?? [];
  const draftsById = new Map<number, AIDraft>();
  for (const d of conversationDetail.data?.drafts ?? []) {
    draftsById.set(d.id, d);
  }

  const tokenCount = u?.period_total_tokens ?? 0;

  return (
    <Page className="space-y-6">
      <PageHeader
        title="Rekordly AI"
        description="Describe what happened in plain language. Review the draft before anything is recorded."
        badge={
          <StatusPill tone="neutral">
            AI-assisted · {isBusiness ? "Business workspace" : "Personal workspace"}
          </StatusPill>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AppButton
              size="sm"
              variant="secondary"
              startContent={<Plus size={15} />}
              label="New chat"
              isLoading={createConversationMutation.isPending}
              onPress={() => createConversationMutation.mutate()}
            />
            <Link href="/transactions/new">
              <AppButton size="sm" variant="tertiary" label="Switch to manual entry" />
            </Link>
          </div>
        }
      />

      {/* Usage & Token Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Coins size={16} weight="duotone" className="text-primary" />
            {u ? (
              <>
                <span className="font-mono font-semibold">{totalRemaining}</span> credits remaining
                {typeof u.pack_remaining === "number" && u.pack_remaining > 0 ? (
                  <span className="text-muted">
                    ({u.recurring_remaining ?? 0} monthly + {u.pack_remaining} pack)
                  </span>
                ) : (
                  <span className="text-muted">of {u.monthly_credit_limit} monthly</span>
                )}
              </>
            ) : (
              "Loading AI allowance…"
            )}
          </span>

          <span className="hidden h-3.5 w-px bg-border sm:inline-block" />

          <span className="inline-flex items-center gap-1.5 text-muted">
            <Cpu size={15} weight="duotone" className="text-secondary" />
            <span className="font-mono text-foreground">{tokenCount.toLocaleString()}</span> tokens this period
          </span>
        </div>

        <div className="flex items-center gap-3 text-[12px]">
          {u?.plan_code ? (
            <span className="rounded-full bg-surface-secondary px-2.5 py-0.5 font-medium text-muted">
              Plan: {u.plan_code.replaceAll("_", " ")}
            </span>
          ) : null}
          <Link href="/billing" className="font-semibold text-primary hover:underline">
            Billing & credits
          </Link>
        </div>
      </div>

      {/* Contextual Gates & Fallbacks */}
      {u && !u.provider_configured ? (
        <Alert
          status="warning"
          title="AI provider offline or unconfigured"
          description="Server-side AI provider keys are not configured right now. Manual transaction entry remains available."
        />
      ) : null}

      {moduleDisabled ? (
        <Alert
          status="warning"
          title="AI assistant is turned off for this workspace"
          description="Enable AI capture in Settings → Features to send new messages. Existing drafts and manual entry remain available."
        />
      ) : null}

      {planBlocked ? (
        <div className="space-y-2">
          <Alert
            status="warning"
            title="AI chat is not included on your current plan"
            description="Upgrade your plan in Billing to unlock AI capture. Your existing drafts, saved records, and manual entry stay available."
          />
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/plans">
              <AppButton size="sm" label="View plans & upgrade" />
            </Link>
            <Link href="/transactions/new">
              <AppButton size="sm" variant="tertiary" label="Use manual entry" />
            </Link>
          </div>
        </div>
      ) : null}

      {creditsExhausted ? (
        <div className="space-y-2">
          <Alert
            status="warning"
            title="AI credits exhausted for this period"
            description={
              u?.can_buy_pack
                ? `Your monthly allowance${u.reset_at ? ` resets ${formatDate(u.reset_at)}` : ""}. Add an AI credit pack or upgrade in Billing, or switch to manual entry anytime.`
                : `Your monthly allowance${u?.reset_at ? ` resets ${formatDate(u.reset_at)}` : ""}. Upgrade in Billing to raise your allowance, or switch to manual entry anytime.`
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Link href={u?.can_buy_pack ? "/billing" : "/plans"}>
              <AppButton size="sm" label={u?.can_buy_pack ? "Add AI credit pack" : "Upgrade plan"} />
            </Link>
            <Link href="/transactions/new">
              <AppButton size="sm" variant="tertiary" label="Use manual entry" />
            </Link>
          </div>
        </div>
      ) : null}

      {dailyExhausted ? (
        <Alert
          status="warning"
          title="Daily AI rate limit reached"
          description="You have reached your per-user daily AI limit. Switch to manual entry or try again tomorrow."
        />
      ) : null}

      {/* Main Conversational Shell */}
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        {/* Conversation history rail */}
        <aside className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3 lg:h-[640px]">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">Conversations</span>
            <button
              type="button"
              onClick={() => createConversationMutation.mutate()}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-primary hover:bg-primary-soft"
            >
              <Plus size={13} weight="bold" />
              New
            </button>
          </div>

          <div className="flex gap-1.5 overflow-x-auto lg:flex-1 lg:flex-col lg:overflow-y-auto">
            {(conversations.data ?? []).length === 0 ? (
              <p className="px-2 py-3 text-[12px] text-muted">
                Start typing to open your first AI capture thread.
              </p>
            ) : (
              (conversations.data ?? []).map((conv) => {
                const isActive = conv.id === activeConvId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedConvId(conv.id)}
                    className={`flex shrink-0 items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors lg:w-full ${
                      isActive
                        ? "bg-primary-soft font-semibold text-primary-soft-foreground"
                        : "text-foreground hover:bg-surface-secondary"
                    }`}
                  >
                    <ChatCircleText
                      size={15}
                      weight="duotone"
                      className={isActive ? "shrink-0 text-primary" : "shrink-0 text-muted"}
                    />
                    <span className="truncate">{conv.title}</span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Chat Canvas */}
        <section className="flex min-h-[540px] flex-col gap-3 lg:h-[640px]">
          {conversationDetail.isError ? (
            <Alert
              status="error"
              title="Could not load conversation"
              description="Refresh or start a new chat — manual entry remains available."
            />
          ) : null}
          <Conversation>
            {messages.length === 0 && !optimisticUserText ? (
              <ConversationEmptyState
                workspaceBadge={`${isBusiness ? "Business" : "Personal"} · ${currency}`}
                title="What would you like to record?"
                description="Tell Rekordly about a purchase, expense, or income. We match your workspace categories, active modules, and accounts — and only save after you confirm."
                suggestions={isBusiness ? BUSINESS_SUGGESTIONS : PERSONAL_SUGGESTIONS}
                onSelectSuggestion={(text) => {
                  if (!composerBlocked) {
                    sendMessageMutation.mutate(text);
                  } else {
                    setComposerText(text);
                  }
                }}
              />
            ) : (
              <>
                {messages.map((msg) => {
                  const linkedDraft = msg.ai_draft_id ? (draftsById.get(msg.ai_draft_id) ?? msg.draft) : msg.draft;
                  const isConfirmedReceiptMsg =
                    msg.role === "assistant" &&
                    msg.metadata?.action === "draft_confirmed" &&
                    Boolean(msg.metadata?.confirmed_record_id);
                  return (
                    <Message
                      key={msg.id}
                      role={msg.role}
                      content={msg.content}
                      timestamp={formatDate(msg.created_at)}
                    >
                      {msg.role === "assistant" ? (
                        isConfirmedReceiptMsg ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary-soft/50 px-3.5 py-2.5 text-[12.5px]">
                            <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                              <CheckCircle size={16} weight="duotone" />
                              Saved record #{msg.metadata.confirmed_record_id}
                            </span>
                            <Link
                              href={msg.metadata.confirmed_record_route || "/transactions"}
                              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                            >
                              View saved record
                              <ArrowSquareOut size={14} />
                            </Link>
                          </div>
                        ) : (
                          <>
                            <ClassificationTrace draft={linkedDraft} metadata={msg.metadata} />
                            {linkedDraft ? (
                              <DraftConfirmationCard
                                key={`${linkedDraft.id}-r${linkedDraft.revision}`}
                                draft={linkedDraft}
                                currency={currency}
                                workspaceKind={workspaceKind}
                                accounts={accounts.data ?? []}
                                categories={categories.data ?? []}
                                canConfirm={canConfirm}
                                isUpdating={updateDraftMutation.isPending}
                                isConfirming={confirmDraftMutation.isPending}
                                isDiscarding={discardDraftMutation.isPending}
                                onUpdate={async (draftId, patch) => {
                                  await updateDraftMutation.mutateAsync({ draftId, patch });
                                }}
                                onPreview={(draftId) => setPreviewDraftId(draftId)}
                                onConfirm={(d) => confirmDraftMutation.mutate(d)}
                                onDiscard={(draftId) => discardDraftMutation.mutate(draftId)}
                              />
                            ) : null}
                          </>
                        )
                      ) : null}
                    </Message>
                  );
                })}

                {optimisticUserText ? <Message role="user" content={optimisticUserText} /> : null}
                {sendMessageMutation.isPending ? <MessageThinking /> : null}
              </>
            )}
          </Conversation>

          <PromptInput
            value={composerText}
            onChange={setComposerText}
            onSubmit={() => sendMessageMutation.mutate(composerText)}
            disabled={composerBlocked}
            isLoading={sendMessageMutation.isPending}
            quickActions={quickReplyChips}
            onQuickAction={(chip) => {
              if (!composerBlocked) {
                sendMessageMutation.mutate(chip);
              }
            }}
            helperText={
              composerBlocked
                ? "AI input paused — manual entry stays available."
                : "Press Enter to send · Shift+Enter for new line · Review before posting"
            }
          />
        </section>
      </div>

      {/* Deterministic Ledger Preview Drawer */}
      <FormDrawer
        isOpen={previewDraftId !== null}
        onOpenChange={(open) => !open && setPreviewDraftId(null)}
        title="Accounting impact preview"
        submitLabel="Close"
        onSubmit={(e) => {
          e.preventDefault();
          setPreviewDraftId(null);
        }}
      >
        {preview.isPending ? (
          <p className="text-sm text-muted">Computing balanced ledger lines from server posting rules…</p>
        ) : preview.isError ? (
          <Alert status="warning" description="Fill missing amount, date, or account before previewing ledger lines." />
        ) : preview.data ? (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Posting template</span>
              <span className="font-mono text-foreground">{preview.data.template_key}</span>
            </div>
            <div className="space-y-2">
              {preview.data.lines.map((line, i) => (
                <div key={i} className="flex items-center justify-between rounded-xl border border-border bg-surface-secondary/40 p-3">
                  <span className="font-medium text-foreground">
                    {line.chart_account_code} {line.chart_account_name}
                  </span>
                  <span className="font-mono text-xs text-foreground">
                    Dr {formatMinorAmount(line.debit_minor, currency, 2)} / Cr {formatMinorAmount(line.credit_minor, currency, 2)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary">
              <Sparkle size={14} weight="duotone" />
              Server-calculated double-entry preview (read-only until you confirm).
            </div>
          </div>
        ) : null}
      </FormDrawer>
    </Page>
  );
}

export function AICaptureWorkspace() {
  return <WorkspaceGate>{(ws) => <AICaptureContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
