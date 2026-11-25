# Rekordly AI chat standard

The approved look and behaviour for every AI chat surface in Rekordly. The reference build is `/capture` (`components/features/ai/ai-capture-workspace.tsx`). The parts live in `components/ai-elements/`. Build any new AI chat from those parts. Never hand-build a bubble, a composer or a draft card.

This builds on the [UI consistency standard](frontend-ui-consistency-standard.md). Where the two disagree on an AI chat surface, this file wins.

**Light first.** Use theme tokens only (`bg-surface`, `text-muted`, `bg-primary`…), so dark mode works without `dark:` classes. Use HeroUI and Tailwind. Do not install shadcn or Radix: copy a pattern's look and rebuild it on our parts.

## 1. Frame

```
┌───────────────────── white panel (bg-surface, rounded-3xl, border) ─────────────────────┐
│ [🕘 history]  Chat title                                   [✎ New chat]  [Actions ▾]    │  h-14
│                                                                                         │
│                 ── thread: max-w-3xl, centred, scrolls inside the panel ──              │
│                                                                                         │
│   (avatar) Rekordly reply text, max 600px wide…                                         │
│            ┌ draft card, as wide as its content ┐                                       │
│                                                          ┌ your message (grey) ┐        │
│                                                                                         │
│              ┌──────────── composer (brand border) ────────────┐                        │
│              │ Reply or ask for a change                       │                        │
│              │ (Business · NGN)                 (◔ 12%)  (➤)   │                        │
│              └─────────────────────────────────────────────────┘                        │
│                 AI-assisted · Nothing is recorded until you confirm.                    │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- The chat is **one white panel** that fills the page height. The new-chat screen and an open chat use the same panel.
- The thread scrolls **inside** the panel (`Conversation`). The app shell scrolls a div, so never rely on window scroll.
- Thread content is `max-w-3xl`, centred, with 24px (`gap-6`) between turns.
- The composer is pinned under the thread. It never floats over messages.

## 2. New chat screen

Top to bottom, centred:

1. The **AI avatar** at 48px.
2. The greeting: "Good afternoon, {first name}" (26–30px, semibold).
3. One line under it: "What would you like to record?"
4. The composer.
5. Three suggestion rows (icon + text, muted, hover tint), one per line.
6. The note: "AI-assisted · Nothing is recorded until you confirm."

**Opening `/capture` always shows a new chat.** Earlier chats open only from the history drawer, never automatically.

## 3. Messages

| | Your message | AI reply |
|---|---|---|
| Position | Right | Left, after the avatar |
| Background | `bg-surface-tertiary` bubble, `rounded-[20px]`, `px-4 py-2` | None: plain text on the panel |
| Width | Up to 80% | Text column **max 600px**, never full width |
| Text | 15px, relaxed line height | 15px, relaxed line height |
| Extras | — | Copy button, shown on hover (always shown on phones) |

- **Every AI reply starts with the avatar** (`AIAvatar`, 28px, round, `/ai-avatar.jpg`). The "Thinking" row uses the same avatar, pulsing, with three dots.
- No timestamps, names or role labels in the thread.
- Never put an AI reply in a box. Only a draft card has a border.

## 4. Draft card (`DraftConfirmationCard`)

- **As wide as its content** (`w-fit`, at least 300px, at most the column). Never stretch it to the full width.
- **Header:** description + status pill on the left, amount on the right (18px semibold). Under it, one muted line: "Expense · 25 Nov 2026".
- **Details:** a 2×2 grid with a small muted label above each value: Category, From account, Paid to, Space. Missing values are orange "Choose one".
- **Warnings** (scope mismatch, still needed, needs its own form) are one compact tinted row each, inside the card.
- **Footer:** ghost buttons Edit · Ledger preview · Discard on the left, then one primary **Confirm & record** on the right.
- **Editing** happens inside the card. Never in a separate page.
- **Once recorded,** the footer becomes: ✓ **Recorded** (green, `text-success`) on the left and **View record ↗** (normal text colour) on the right.

## 5. Receipt line

When a reply only confirms a record was saved, show **one line, with no box**:

```
✓ Recorded  ·  View record ↗
```

- "Recorded" is green (`text-success`) with a filled check.
- "View record" is normal text colour (`text-foreground`), underlined on hover, and links to the record.
- Never wrap the receipt alone in a card or tinted box.

## 6. Composer (`PromptInput`)

- `rounded-[24px]`, white, a soft shadow.
- **Border in the brand colour:** `border-primary/45` at rest, `border-primary` plus a `primary-soft` ring on focus.
- The text area starts at one line and grows to 200px. Enter sends, Shift+Enter adds a new line.
- **Footer:**
  - **Left:** the space pill ("Business · NGN"), outlined, 12px.
  - **Right:** the credits ring, then the send button.
- **Send button:** a round 32px button in the brand colour (`bg-primary`, white arrow, `hover:bg-primary-hover`). It is faded while empty and shows a spinner while sending.
- **The box clears the moment a message is sent.** If sending fails, the text comes back into the box.
- Quick replies (for example "Confirm and record" or the clarification options) sit above the composer as small outlined pills (h-7, 12px).
- When AI can't be used, show **one** `PromptNotice` above the composer: a title, one line, and its fixes on the right. Always include "Switch to manual entry".

## 7. Credits (`CreditsContext`)

- **Trigger:** a 16px ring plus "12%", muted, h-8, inside the composer footer. The ring turns orange at 75% and red at 90%.
- **Popover:** 256px wide, `p-3`, 13px text, `gap-3`. It contains:
  - a header row: "AI credits" and "1.2k / 5k"
  - a 4px progress bar
  - compact rows: Left, Monthly, Credit pack, Today, Tokens, Resets
  - a small centred "Add credits" or "Billing & plans" link
- Format numbers short: 8420 → 8.4k.

## 8. "How Rekordly read this" (`ClassificationTrace`)

- One muted line, collapsed by default: `› Read as Business · Expense · Office supplies`.
- Clicking it opens a small list (Scope, Category, Recorded in, Tokens) with a left rule. No boxed panel and no chips.

## 9. Header and navigation

- **Left:** a history icon button (opens the **Chats** `PickerDrawer`, with search and a "New chat" footer button), then the chat title.
- **Right:**
  - "New chat" (ghost, shown only inside a chat)
  - `ActionsMenu` with **Switch to manual entry** and **Billing & credits**
- **Switch to manual entry opens the "What happened?" drawer.** It never opens a new page. The drawer has a search box at the top that filters the record types. On `/capture` it hides "Describe it to AI".

## 10. Words

- Sentence case. Short. No "As an AI…".
- The assistant is **Rekordly**. Use "AI" only in "AI-assisted" and "AI credits".
- Nothing is saved until the person confirms. Never imply otherwise.

## Checklist

- [ ] One white panel, thread scrolls inside it, composer pinned below
- [ ] New chat shows avatar → greeting → line → composer → suggestions → note
- [ ] Opening the page starts a new chat; history only from the drawer
- [ ] Every AI reply has the avatar; reply text is at most 600px wide; no box around replies
- [ ] User bubble is grey `bg-surface-tertiary`, right-aligned, up to 80%
- [ ] Draft card fits its content, 2×2 details, one primary "Confirm & record"
- [ ] Recorded = green check + "Recorded"; "View record" in normal text colour; receipt alone has no box
- [ ] Composer border and send button in the brand colour; box clears on send
- [ ] Credits popover is 256px, compact rows, short numbers
- [ ] "Switch to manual entry" opens the searchable drawer
- [ ] Theme tokens only; works in light and dark
