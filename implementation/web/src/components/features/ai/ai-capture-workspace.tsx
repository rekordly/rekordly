"use client";

// Rekordly AI (/capture): describe what happened, review the draft, confirm.
// Built like a modern chat: a greeting and one big composer to start, then a
// centred thread with the composer pinned at the bottom. Full screen like the
// POS: chat history sits where the app sidebar would be (a drawer on phones).
// Credits live in a small ring by the send button. Nothing is recorded until
// you confirm a draft.

import { Dropdown, toast } from "@heroui/react";
import {
  ArrowClockwise,
  ArrowSquareOut,
  Buildings,
  CaretDown,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  CreditCard,
  House,
  MagnifyingGlass,
  GasPump,
  HandCoins,
  NotePencil,
  Receipt,
  ShoppingBag,
  UserCircle,
  WifiHigh,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import {
  AIAvatar,
  ClassificationTrace,
  Conversation,
  ConversationEmptyState,
  CreditsContext,
  DraftConfirmationCard,
  EffortSelector,
  Message,
  ModelSelector,
  PromptInput,
  PromptNotice,
  StarterPrompts,
  Task,
  TaskList,
  type Effort,
  type ModelGroup,
  type StarterPrompt,
} from "@/components/ai-elements";
import { ActionsMenu } from "@/components/ui/actions-menu";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { PickerDrawer } from "@/components/ui/form-kit";
import { Page, PageHeader } from "@/components/ui/page";
import { SideSheet } from "@/components/ui/side-sheet";
import { aiImportsApi, aiImportsKeys } from "@/lib/ai-imports";
import { formatDate } from "@/lib/format";
import { formatMinorAmount, moneyApi, moneyKeys } from "@/lib/money";
import { PERMISSIONS } from "@/lib/permissions-catalog";
import { useAuthStore } from "@/stores/auth-store";
import { useUIStore } from "@/stores/ui-store";
import { hasWorkspacePermission, useActiveWorkspace } from "@/stores/workspace-store";
import type { AIDraft, AIUsageSummary } from "@/types/ai-imports";

import { WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

function readAIPrefs(key: string): { model: string; effort: Effort } {
  if (typeof window === "undefined") return { model: "fast", effort: "medium" };
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { model: "fast", effort: "medium" };
    const parsed = JSON.parse(raw) as { model?: string; effort?: Effort };
    return {
      model: parsed.model === "smart" ? "smart" : "fast",
      effort: parsed.effort === "low" || parsed.effort === "high" ? parsed.effort : "medium",
    };
  } catch {
    return { model: "fast", effort: "medium" };
  }
}

const MODEL_GROUPS: ModelGroup[] = [
  {
    name: "Standard",
    models: [{ id: "fast", name: "Fast", description: "Quick, uses 1 credit" }],
  },
  {
    name: "Advanced",
    models: [{ id: "smart", name: "Smart", description: "Better with messy receipts, uses 2 credits" }],
  },
];

const BUSINESS_SUGGESTIONS: StarterPrompt[] = [
  { text: "Bought printer paper for ₦12,000 from OfficeMart", icon: <ShoppingBag /> },
  { text: "Paid ₦45,000 for diesel at Total today", icon: <GasPump /> },
  { text: "Received ₦150,000 from Ada for branding", icon: <HandCoins /> },
];

const PERSONAL_SUGGESTIONS: StarterPrompt[] = [
  { text: "Spent ₦12,000 on groceries at Shoprite", icon: <ShoppingBag /> },
  { text: "Paid ₦8,000 for my internet data", icon: <WifiHigh /> },
  { text: "Received my ₦350,000 salary", icon: <HandCoins /> },
];

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** The one reason AI can't be used right now, with what to do about it. */
function blockingNotice(usage: AIUsageSummary | undefined, openManual: () => void): { title: string; description: ReactNode; actions: ReactNode } | null {
  if (!usage) return null;
  const manual = <AppButton size="sm" variant="ghost" label="Switch to manual entry" onPress={openManual} />;
  if (usage.module_enabled === false) {
    return { title: "AI is turned off for this space", description: "Turn it on in Settings → Features.", actions: <><Link href="/settings"><AppButton size="sm" variant="secondary" label="Open settings" /></Link>{manual}</> };
  }
  if (!usage.plan_entitled) {
    return { title: "AI isn't on your plan", description: "Upgrade to describe records in plain words.", actions: <>{manual}<Link href="/plans"><AppButton size="sm" label="Upgrade" /></Link></> };
  }
  const remaining = usage.total_credits_remaining ?? usage.credits_remaining;
  if (remaining <= 0) {
    return {
      title: "You've used all your AI credits",
      description: usage.reset_at ? `They reset on ${formatDate(usage.reset_at)}.` : "Add credits to keep going.",
      actions: <>{manual}<Link href={usage.can_buy_pack ? "/billing" : "/plans"}><AppButton size="sm" label={usage.can_buy_pack ? "Add credits" : "Upgrade"} /></Link></>,
    };
  }
  if (usage.per_user_daily_limit > 0 && usage.user_daily_used >= usage.per_user_daily_limit) {
    return { title: "You've reached today's AI limit", description: "Try again tomorrow, or enter it yourself.", actions: manual };
  }
  if (!usage.provider_configured) {
    return { title: "AI is unavailable right now", description: "You can still enter it yourself.", actions: manual };
  }
  return null;
}

/** The space pill in the composer: switches which workspace this chat records into. */
function SpacePicker({ currency }: { currency: string }) {
  const { active, workspaces, selectWorkspace } = useActiveWorkspace();
  const label = active ? `${active.kind === "business" ? active.name : "Personal"} · ${currency}` : currency;
  if (workspaces.length < 2) {
    return <span className="ml-1 rounded-full border border-border px-2.5 py-1 text-[12px] font-medium text-muted">{label}</span>;
  }
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label="Record into" className="ml-1 inline-flex h-7 max-w-[200px] cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 text-[12px] font-medium text-muted outline-none transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent">
        {active?.kind === "business" ? <Buildings size={13} aria-hidden="true" /> : <UserCircle size={13} aria-hidden="true" />}
        <span className="truncate">{label}</span>
        <CaretDown size={11} className="shrink-0" aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top start" className="min-w-[220px] rounded-xl border border-border bg-overlay p-1 shadow-xl">
        <Dropdown.Menu aria-label="Record into" selectionMode="single" disallowEmptySelection selectedKeys={new Set([String(active?.id ?? "")])}
          onSelectionChange={(keys) => {
            const [key] = keys === "all" ? [] : [...keys];
            if (key !== undefined) selectWorkspace(Number(key));
          }}>
          {workspaces.map((workspace) => (
            <Dropdown.Item key={workspace.id} id={String(workspace.id)} textValue={workspace.name} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] outline-none data-[focused=true]:bg-surface-secondary">
              {workspace.kind === "business" ? <Buildings size={16} aria-hidden="true" /> : <UserCircle size={16} aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{workspace.kind === "business" ? workspace.name : "Personal"}</span>
                <span className="block text-[11.5px] text-muted">{workspace.kind === "business" ? "Business" : "Your own money"}</span>
              </span>
              {workspace.id === active?.id ? <Check size={14} weight="bold" className="text-primary" aria-hidden="true" /> : null}
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

interface ChatSummary {
  id: number;
  title?: string | null;
  updated_at?: string | null;
  created_at: string;
}

/** Desktop: the chat list where the app sidebar would be. */
function ChatHistoryPanel({ chats, isLoading, activeId, workspaceName, onSelect, onNewChat }: {
  chats: ChatSummary[];
  isLoading: boolean;
  activeId: number | null;
  workspaceName?: string;
  onSelect: (id: number) => void;
  onNewChat: () => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = chats.filter((chat) => !query || (chat.title || "Untitled chat").toLowerCase().includes(query));
  return (
    <aside aria-label="Chats" className="hidden w-[264px] shrink-0 flex-col lg:flex">
      <div className="flex items-center gap-2 px-2 pt-1 pb-3">
        <Link href="/dashboard" aria-label="Back to the app" className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-foreground">
          <House size={18} />
        </Link>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold">Rekordly AI</p>
          {workspaceName ? <p className="truncate text-[11.5px] text-muted">{workspaceName}</p> : null}
        </div>
      </div>
      <button type="button" onClick={onNewChat}
        className="mx-1 flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 text-[13.5px] font-medium transition-colors hover:bg-surface-secondary">
        <NotePencil size={16} /> New chat
      </button>
      <label className="mx-1 mt-2 flex h-10 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-muted transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary-soft">
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search chats" aria-label="Search chats"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted" />
      </label>
      <p className="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">Recent</p>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
        {isLoading ? [0, 1, 2, 3].map((row) => <li key={row} className="mx-2 my-2 h-4 animate-pulse rounded bg-surface-tertiary" />) : null}
        {!isLoading && visible.length === 0 ? <li className="px-3 py-2 text-[13px] text-muted">{query ? "No chats match." : "No chats yet."}</li> : null}
        {visible.map((chat) => {
          const active = chat.id === activeId;
          return (
            <li key={chat.id}>
              <button type="button" onClick={() => onSelect(chat.id)} aria-current={active ? "true" : undefined}
                className={`block w-full cursor-pointer truncate rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors ${active ? "bg-surface font-medium text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted hover:bg-surface hover:text-foreground"}`}>
                {chat.title || "Untitled chat"}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function AICaptureContent({ workspaceId, currency, isBusiness }: WorkspaceInfo) {
  const scope = useActiveWorkspace();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const firstName = user?.display_name?.trim().split(/\s+/)[0];
  const prefsKey = `rekordly-ai-prefs:${user?.id ?? "default"}`;
  const workspaceKind = isBusiness ? "business" : "personal";
  const openManual = useUIStore((state) => state.openRecordPicker);

  const canUseAI = hasWorkspacePermission(scope, PERMISSIONS.AI_USE);
  const canConfirm = hasWorkspacePermission(scope, [
    PERMISSIONS.MONEY_CREATE ?? "money.create",
    PERMISSIONS.PURCHASES_CREATE ?? "purchases.create",
    PERMISSIONS.IMPORTS_CONFIRM,
  ]);

  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [composerText, setComposerText] = useState("");
  const [previewDraftId, setPreviewDraftId] = useState<number | null>(null);
  const [optimisticUserText, setOptimisticUserText] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [prefs, setPrefs] = useState<{ model: string; effort: Effort }>(() => readAIPrefs(prefsKey));
  const { model, effort } = prefs;

  const updateModel = (next: string) => {
    setPrefs((prev) => {
      const updated = { ...prev, model: next };
      try {
        window.localStorage.setItem(prefsKey, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors.
      }
      return updated;
    });
  };

  const updateEffort = (next: Effort) => {
    setPrefs((prev) => {
      const updated = { ...prev, effort: next };
      try {
        window.localStorage.setItem(prefsKey, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors.
      }
      return updated;
    });
  };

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

  // Always open on a new chat; earlier chats are one tap away in history.
  const activeConvId = selectedConvId;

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
    if (convId) void queryClient.invalidateQueries({ queryKey: aiImportsKeys.aiConversation(workspaceId, convId) });
  };

  const startNewChat = () => {
    setSelectedConvId(null);
    setComposerText("");
    setHistoryOpen(false);
  };

  const activeDraft = useMemo<AIDraft | null>(() => {
    const detail = conversationDetail.data;
    if (!detail) return null;
    if (detail.conversation.active_draft_id) {
      const found = detail.drafts.find((d) => d.id === detail.conversation.active_draft_id);
      if (found) return found;
    }
    return detail.drafts.find((d) => d.status === "draft" || d.status === "needs_review") ?? null;
  }, [conversationDetail.data]);

  // Open drafts ask their own questions inside the card, so only plain replies offer chips here.
  const quickReplyChips = useMemo(() => {
    if (activeDraft && activeDraft.status !== "confirmed" && activeDraft.status !== "discarded") return [];
    const msgs = conversationDetail.data?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant") {
        return (msgs[i].metadata?.suggestions ?? []).slice(0, 6);
      }
    }
    return [];
  }, [activeDraft, conversationDetail.data?.messages]);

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
      return aiImportsApi.sendAIChatMessage(
        workspaceId,
        convId,
        {
          message: cleaned,
          scope_hint: workspaceKind,
          model,
          effort,
          expected_draft_id: activeDraft && (activeDraft.status === "draft" || activeDraft.status === "needs_review") ? activeDraft.id : undefined,
          expected_revision: activeDraft && (activeDraft.status === "draft" || activeDraft.status === "needs_review") ? activeDraft.revision : undefined,
        },
        `ai-chat-${workspaceId}-${convId}-${Date.now()}`,
      );
    },
    onSuccess: (res) => {
      setOptimisticUserText(null);
      setSelectedConvId(res.conversation.id);
      if (res.confirmed?.id) toast.success("Recorded");
      refreshAIState(res.conversation.id);
    },
    onError: (err, text) => {
      setOptimisticUserText(null);
      // Give the words back so nothing is lost.
      setComposerText((current) => current || text);
      toast.danger(err instanceof Error ? err.message : "That didn't go through. No credit was used. Try again.");
      refreshAIState(activeConvId);
    },
  });

  const updateDraftMutation = useMutation({
    mutationFn: ({ draftId, patch }: { draftId: number; patch: Parameters<typeof aiImportsApi.updateAIDraft>[2] }) =>
      aiImportsApi.updateAIDraft(workspaceId, draftId, patch),
    // The card changes in place, so no toast.
    onSuccess: () => refreshAIState(activeConvId),
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Could not update the draft"),
  });

  const confirmDraftMutation = useMutation({
    mutationFn: (draft: AIDraft) =>
      aiImportsApi.confirmAIDraft(workspaceId, draft.id, `confirm-ai-${workspaceId}-${draft.id}-r${draft.revision}`, {
        expected_revision: draft.revision,
      }),
    onSuccess: () => {
      toast.success("Recorded");
      refreshAIState(activeConvId);
    },
    onError: (err) => {
      toast.danger(err instanceof Error ? err.message : "Couldn't record it. Check the highlighted fields.");
      refreshAIState(activeConvId);
    },
  });

  const discardDraftMutation = useMutation({
    mutationFn: (draftId: number) => aiImportsApi.discardAIDraft(workspaceId, draftId),
    onSuccess: () => {
      toast.success("Draft discarded");
      refreshAIState(activeConvId);
    },
    onError: (err) => toast.danger(err instanceof Error ? err.message : "Could not discard the draft"),
  });

  if (!canUseAI) {
    return (
      <div className="p-4 sm:p-8">
        <Page>
          <Link href="/dashboard" className="text-[13px] text-muted hover:text-foreground">← Back to the app</Link>
          <PageHeader title="Rekordly AI" />
          <Alert status="warning" title="You can't use AI in this space" description="Ask the owner for access, or enter records yourself." />
          <AppButton label="Switch to manual entry" onPress={openManual} />
        </Page>
      </div>
    );
  }

  const notice = blockingNotice(usage.data, openManual);
  const blocked = Boolean(notice);
  const send = (text: string) => {
    if (!text.trim() || blocked || sendMessageMutation.isPending) return;
    setComposerText("");
    sendMessageMutation.mutate(text);
  };
  const messages = conversationDetail.data?.messages ?? [];
  const draftsById = new Map<number, AIDraft>();
  for (const d of conversationDetail.data?.drafts ?? []) draftsById.set(d.id, d);
  const empty = activeConvId === null && !optimisticUserText;
  const title = activeConvId ? conversationDetail.data?.conversation.title ?? "Chat" : "New chat";

  const composer = (
    <div className="space-y-3">
      {notice ? <PromptNotice title={notice.title} description={notice.description} actions={notice.actions} /> : null}
      <PromptInput
        value={composerText}
        onChange={setComposerText}
        onSubmit={() => send(composerText)}
        disabled={blocked}
        isLoading={sendMessageMutation.isPending}
        autoFocus={empty}
        placeholder={empty ? "Describe a sale, expense or income" : "Reply or ask for a change"}
        quickActions={empty ? [] : quickReplyChips}
        onQuickAction={send}
        leading={<SpacePicker currency={currency} />}
        modelSelector={
          <>
            <ModelSelector groups={MODEL_GROUPS} value={model} onChange={updateModel} isDisabled={blocked || sendMessageMutation.isPending} />
            <EffortSelector value={effort} onChange={updateEffort} isDisabled={blocked || sendMessageMutation.isPending} />
          </>
        }
        trailing={<CreditsContext usage={usage.data} />}
      />
      <p className="text-center text-[11px] text-muted">AI-assisted · Nothing is recorded until you confirm.</p>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 gap-2 p-2">
    <ChatHistoryPanel
      chats={conversations.data ?? []}
      isLoading={conversations.isPending}
      activeId={activeConvId}
      workspaceName={scope.active?.name}
      onSelect={(id) => setSelectedConvId(id)}
      onNewChat={startNewChat}
    />
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-surface">
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1">
          <Link href="/dashboard" aria-label="Back to the app"
            className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-secondary hover:text-foreground lg:hidden">
            <House size={18} />
          </Link>
          <button type="button" aria-label="Chat history" onClick={() => setHistoryOpen(true)}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:bg-surface-secondary hover:text-foreground lg:hidden">
            <ClockCounterClockwise size={18} />
          </button>
          <p className="truncate text-[15px] font-semibold">{title}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!empty ? <AppButton size="sm" variant="ghost" startContent={<NotePencil size={16} />} label="New chat" onPress={startNewChat} /> : null}
          <ActionsMenu items={[
            { key: "manual", label: "Switch to manual entry", icon: <Receipt />, onClick: openManual },
            { key: "billing", label: "Billing & credits", icon: <CreditCard />, href: "/billing" },
          ]} />
        </div>
      </div>

      {empty ? (
        <ConversationEmptyState
          icon={<AIAvatar size={48} />}
          title={firstName ? `${greeting()}, ${firstName}` : greeting()}
          subtitle="What would you like to record?"
        >
          {composer}
          <StarterPrompts
            items={isBusiness ? BUSINESS_SUGGESTIONS : PERSONAL_SUGGESTIONS}
            disabled={blocked}
            onSelect={(text) => (blocked ? setComposerText(text) : send(text))}
          />
        </ConversationEmptyState>
      ) : (
        <>
          {conversationDetail.isError ? (
            <div className="mx-auto w-full max-w-3xl px-4 sm:px-6"><Alert status="error" description="This chat couldn't load. Start a new one." /></div>
          ) : null}
          <Conversation busy={sendMessageMutation.isPending}>
              {conversationDetail.isPending && activeConvId !== null && !optimisticUserText ? (
                <div className="space-y-4" aria-label="Loading chat">
                  <div className="ml-auto h-10 w-2/3 animate-pulse rounded-[20px] bg-surface-secondary" />
                  <div className="h-24 w-full max-w-xl animate-pulse rounded-2xl bg-surface-secondary" />
                </div>
              ) : null}
              {messages.map((msg, idx) => {
                const linkedDraft = msg.ai_draft_id ? (draftsById.get(msg.ai_draft_id) ?? msg.draft) : msg.draft;
                // One message can carry several drafts ("2 drafts from your message").
                // Older messages have no draft_ids, so fall back to the drafts made by the same AI request.
                const sameRequest = msg.role === "assistant" && msg.ai_request_id && msg.metadata?.action !== "draft_updated"
                  ? (conversationDetail.data?.drafts ?? []).filter((draft) => draft.ai_request_id === msg.ai_request_id)
                  : [];
                const messageDrafts = (msg.metadata?.draft_ids?.length ?? 0) > 1
                  ? msg.metadata!.draft_ids!.map((id) => draftsById.get(id)).filter((draft): draft is AIDraft => Boolean(draft))
                  : sameRequest.length > 1 ? sameRequest : linkedDraft ? [linkedDraft] : [];
                const receipt = msg.role === "assistant" && msg.metadata?.action === "draft_confirmed" && Boolean(msg.metadata?.confirmed_record_id);
                const isErrorReply = msg.role === "assistant" && msg.metadata?.action === "error";
                const msgTasks = msg.role === "assistant" ? msg.metadata?.tasks : undefined;
                let retryText = "";
                if (isErrorReply) {
                  for (let j = idx - 1; j >= 0; j--) {
                    if (messages[j].role === "user" && messages[j].content.trim()) {
                      retryText = messages[j].content;
                      break;
                    }
                  }
                }
                return (
                  <Message
                    key={msg.id}
                    role={msg.role}
                    content={msg.content}
                    before={
                      msgTasks && msgTasks.length > 0 ? (
                        <TaskList>
                          {msgTasks.map((task) => (
                            <Task key={task.id} title={task.title} steps={task.steps} />
                          ))}
                        </TaskList>
                      ) : undefined
                    }
                  >
                    {msg.role === "assistant" ? (
                      receipt ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                          <span className="inline-flex items-center gap-1.5 font-medium text-success"><CheckCircle size={16} weight="fill" />Recorded</span>
                          <span className="text-muted" aria-hidden="true">·</span>
                          <Link href={msg.metadata.confirmed_record_route || "/transactions"} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
                            View record <ArrowSquareOut size={14} />
                          </Link>
                        </div>
                      ) : isErrorReply ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {retryText ? (
                            <AppButton
                              size="sm"
                              variant="secondary"
                              startContent={<ArrowClockwise size={14} />}
                              label="Retry"
                              isDisabled={blocked || sendMessageMutation.isPending}
                              onPress={() => send(retryText)}
                            />
                          ) : null}
                          <AppButton
                            size="sm"
                            variant="ghost"
                            startContent={<Receipt size={14} />}
                            label="Add manually"
                            onPress={openManual}
                          />
                        </div>
                      ) : (
                        <>
                          <ClassificationTrace draft={linkedDraft} metadata={msg.metadata} />
                          {messageDrafts.map((draft) => (
                            <DraftConfirmationCard
                                key={`${draft.id}-r${draft.revision}`}
                                draft={draft}
                                currency={currency}
                                workspaceKind={workspaceKind}
                                accounts={accounts.data ?? []}
                                categories={categories.data ?? []}
                                canConfirm={canConfirm}
                                isUpdating={updateDraftMutation.isPending}
                                isConfirming={confirmDraftMutation.isPending}
                                isDiscarding={discardDraftMutation.isPending}
                                onUpdate={async (draftId, patch) => { await updateDraftMutation.mutateAsync({ draftId, patch }); }}
                                onPreview={(draftId) => setPreviewDraftId(draftId)}
                                onConfirm={(d) => confirmDraftMutation.mutate(d)}
                                onDiscard={(draftId) => discardDraftMutation.mutate(draftId)}
                              />
                          ))}
                        </>
                      )
                    ) : null}
                  </Message>
                );
              })}
              {optimisticUserText ? <Message role="user" content={optimisticUserText} /> : null}
              {sendMessageMutation.isPending ? (
                <Message
                  role="assistant"
                  content=""
                  before={
                    <TaskList>
                      <Task
                        title="Reading your message"
                        streaming
                        steps={[{ title: "Understanding your request", status: "running" }]}
                      />
                    </TaskList>
                  }
                />
              ) : null}
          </Conversation>
          <div className="shrink-0 px-4 pb-3 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">{composer}</div>
          </div>
        </>
      )}

      <PickerDrawer
        isOpen={historyOpen}
        onOpenChange={setHistoryOpen}
        title="Chats"
        items={(conversations.data ?? []).map((conv) => ({ id: String(conv.id), label: conv.title || "Untitled chat", description: formatDate(conv.updated_at ?? conv.created_at) }))}
        isLoading={conversations.isPending}
        selectedId={activeConvId ? String(activeConvId) : undefined}
        onSelect={(item) => setSelectedConvId(Number(item.id))}
        searchPlaceholder="Search chats"
        emptyText="No chats yet."
        footer={<AppButton className="w-full" startContent={<NotePencil size={16} />} label="New chat" onPress={startNewChat} />}
      />

      <SideSheet
        isOpen={previewDraftId !== null}
        onClose={() => setPreviewDraftId(null)}
        title="Ledger preview"
        footer={<AppButton variant="ghost" label="Close" onPress={() => setPreviewDraftId(null)} />}
      >
        {preview.isPending ? (
          <div className="h-32 animate-pulse rounded-xl bg-surface-secondary" aria-label="Loading preview" />
        ) : preview.isError ? (
          <Alert status="warning" description="Add the amount, date and account first." />
        ) : preview.data ? (
          <div className="space-y-3 text-[13px]">
            <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-border">
              {preview.data.lines.map((line, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <span className="min-w-0 truncate font-medium">{line.chart_account_name} <span className="font-normal text-muted">{line.chart_account_code}</span></span>
                  <span className="shrink-0 text-right tabular">
                    {BigInt(line.debit_minor || "0") > BigInt(0) ? `Dr ${formatMinorAmount(line.debit_minor, currency, 2)}` : `Cr ${formatMinorAmount(line.credit_minor, currency, 2)}`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-muted">Read-only until you confirm.</p>
          </div>
        ) : null}
      </SideSheet>
    </div>
    </div>
  );
}

export function AICaptureWorkspace() {
  const { mode, workspaces, selectWorkspace } = useActiveWorkspace();
  // From "All spaces", the chat opens in your personal space (or first business); the pill switches it.
  useEffect(() => {
    if (mode !== "all") return;
    const target = workspaces.find((workspace) => workspace.kind === "personal" && workspace.is_owner) ?? workspaces[0];
    if (target) selectWorkspace(target.id);
  }, [mode, workspaces, selectWorkspace]);
  if (mode === "all") return null;
  return <WorkspaceGate>{(ws) => <AICaptureContent key={ws.workspaceId} {...ws} />}</WorkspaceGate>;
}
