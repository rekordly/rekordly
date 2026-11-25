# Rekordly AI Cost, Speed, Caching & Usage Management Guide

> Reference document for choosing AI models, estimating monthly spend, achieving prompt cache hits, and managing AI usage in Rekordly's AI Capture Chat (`/capture`).

---

## 1. Baseline: What One Chat Message Costs Today

Observed live in Rekordly (`/capture`):
- **Typical transaction message** (`"I bought printer paper for ₦12,000 from OfficeMart"`): **3,070 input tokens + 106 output tokens** (`3,176` total)
- **Casual greeting** (`"hello"`): **3,062 input tokens + 106 output tokens** (`3,168` total)

**Why input is ~3,070 tokens today:** Every single turn currently sends the system instructions + up to 65 categories + up to 20 accounts + contacts + JSON rules — even for `"hello"`.
**Target after prompt optimization:** **~1,000 input tokens + ~106 output tokens** (and **0 tokens** for greetings & follow-up chip selections).

---

## 2. Model Cost & Speed Comparison (DeepSeek, Z.ai, OpenAI, Gemini)

All prices are per **1 million tokens (USD)**.
- **10,000 messages/month** ≈ 100 active users sending 100 AI messages each.
- **Cached** column assumes an **80% prompt cache hit** on the static system prompt + workspace context prefix.

### A. At Current Prompt Size (~3,070 in / 106 out per message)

| Provider & Model | Input / Cached / Output (per 1M) | Typical Speed (TTFT / tok/s) | Cost / 1,000 msgs (Uncached) | Cost / 1,000 msgs (80% Cache) | 10,000 msgs/mo (Uncached → Cached) |
| --- | --- | --- | ---: | ---: | ---: |
| **Z.ai `GLM-4.7-Flash`** *(free tier)* | **Free** / Free / Free *(QPS limits)* | Fast (~0.5–1s) | **\$0.00** | **\$0.00** | **\$0.00** *(dev / low QPS)* |
| **Z.ai `GLM-4.7-FlashX`** | \$0.07 / \$0.01 / \$0.40 | Very fast (~0.4–0.8s) | **\$0.26** | **\$0.11** | **\$2.60 → \$1.10** |
| **OpenAI `gpt-4.1-nano`** | \$0.10 / \$0.025 / \$0.40 | Very fast (~0.3–0.6s, 150+ tok/s) | **\$0.35** | **\$0.17** | **\$3.50 → \$1.70** |
| **Z.ai `GLM-5.3-Flash`** | \$0.15 / \$0.03 / \$0.50 | Fast (~0.5–1s) | **\$0.51** | **\$0.22** | **\$5.10 → \$2.20** |
| **DeepSeek `deepseek-flash`** *(off-peak)* | \$0.15 / \$0.003 / \$0.60 | Fast (~0.35–0.55s, 90–170 tok/s) | **\$0.52** | **\$0.16** | **\$5.20 → \$1.60** |
| **OpenAI `gpt-4o-mini`** | \$0.15 / \$0.075 / \$0.60 | Fast (~0.4–0.8s) | **\$0.52** | **\$0.34** | **\$5.20 → \$3.40** |
| **Google `gemini-3.1-flash-lite`** | \$0.25 / \$0.025 / \$1.50 | Very fast (~0.4–0.8s) | **\$0.93** | **\$0.37** | **\$9.30 → \$3.70** |
| **DeepSeek `deepseek-flash`** *(peak)* | \$0.30 / \$0.006 / \$1.20 | Fast (~0.4–0.7s) | **\$1.05** | **\$0.33** | **\$10.50 → \$3.30** |
| **Google `gemini-3.5-flash-lite`** | \$0.30 / \$0.03 / \$2.50 | Fast (~0.5–1s) | **\$1.19** | **\$0.52** | **\$11.90 → \$5.20** |
| **OpenAI `gpt-4.1-mini`** | \$0.40 / \$0.10 / \$1.60 | Fast (~0.4–0.8s) | **\$1.40** | **\$0.66** | **\$14.00 → \$6.60** |
| **DeepSeek `deepseek-v4-pro`** *(off-peak)* | \$0.66 / \$0.022 / \$1.98 | Slower (reasoning) | **\$2.24** | **\$0.67** | **\$22.40 → \$6.70** |
| **Google `gemini-3.8-flash`** *(intro)* | \$0.75 / \$0.075 / \$3.75 | Medium–Fast (~1–2s) | **\$2.70** | **\$1.04** | **\$27.00 → \$10.40** |
| **Google `gemini-3.5-flash`** *(current)* | \$1.50 / \$0.15 / \$9.00 | Medium (~2–6s with thinking) | **\$5.56** | **\$2.24** | **\$55.60 → \$22.40** |

### B. After Compacting Prompt (~1,000 in / 106 out per message)

| Provider & Model | Cost / 1,000 msgs (Uncached) | Cost / 1,000 msgs (80% Cache) | 10,000 msgs/mo (Cached) |
| --- | ---: | ---: | ---: |
| **Z.ai `GLM-4.7-FlashX`** | **\$0.11** | **\$0.06** | **\$0.60 / mo** |
| **OpenAI `gpt-4.1-nano`** | **\$0.14** | **\$0.08** | **\$0.80 / mo** |
| **DeepSeek `deepseek-flash`** *(off-peak)* | **\$0.21** | **\$0.09** | **\$0.90 / mo** |
| **Z.ai `GLM-5.3-Flash`** | **\$0.20** | **\$0.11** | **\$1.10 / mo** |
| **Google `gemini-3.1-flash-lite`** | **\$0.41** | **\$0.23** | **\$2.30 / mo** |
| **OpenAI `gpt-4.1-mini`** | **\$0.57** | **\$0.33** | **\$3.30 / mo** |

### Key Model Notes
- **Does DeepSeek have a cheaper model?** **`deepseek-flash`** (`DeepSeek-V4.1-Flash`) is DeepSeek's cheapest direct API model. There is no smaller official tier below it — and with context caching during off-peak hours, input drops to **\$0.003 per 1M tokens** (almost free).
  - DeepSeek **Peak hours** are only **01:00–04:00 & 06:00–10:00 UTC Mon–Fri** (2am–5am & 7am–11am WAT). Afternoon, evening, and weekend traffic in Nigeria runs at **Off-Peak (50% off)**.
- **Z.ai (`z.ai` / Zhipu GLM):**
  - `GLM-4.7-Flash` and `GLM-4.5-Flash` are **free** on the API (great for development/staging, subject to QPS limits).
  - `GLM-4.7-FlashX` (**\$0.07 in / \$0.01 cached / \$0.40 out**) is the cheapest paid fast model in this table.
  - `GLM-5.3-Flash` (**\$0.15 in / \$0.03 cached / \$0.50 out**) is newer/stronger for slightly more.
  - Both Z.ai and DeepSeek use **OpenAI-compatible REST APIs**, so one single OpenAI-compatible Go client can talk to OpenAI, DeepSeek, and Z.ai just by changing `BASE_URL`, `API_KEY`, and `MODEL`!

---

## 3. Recommended Setup for Rekordly (Speed + Cost + Reliability)

Because Rekordly's AI Capture does **short structured JSON extraction** (not essays or deep reasoning), speed + strict JSON reliability matter more than giant reasoning models:

1. **Fastest & Most Reliable Production Primary:** **`gpt-4.1-nano`** (ultra-budget, ~0.4s) or **`gpt-4.1-mini`** (best accuracy on Nigerian Pidgin / messy multi-item descriptions, ~0.6s, strict JSON schema).
2. **Cheapest High-Volume Primary:** **`deepseek-flash`** (off-peak cached \$0.09/1k msgs) or **Z.ai `GLM-4.7-FlashX`** (\$0.06/1k msgs cached).
3. **Best Fallback Chain (Zero Downtime):**
   - Primary: **`deepseek-flash`** or **`Z.ai GLM-4.7-FlashX`** (or **`gpt-4.1-nano`** for fastest US/EU/Africa edge latency)
   - Fallback: **`gemini-3.1-flash-lite`** or **`gpt-4.1-mini`**
   - *(Avoid `gemini-3.5-flash` as primary for simple chat: it costs ~10–30× more and takes 2–6s because of internal thinking tokens.)*

---

## 4. What Is a "Cache Hit" — And How Do We Achieve It?

### Plain-English Explanation
Normally, every time a user sends a message, the AI provider has to re-read your entire 1,000–3,000 token system prompt (all rules, JSON schema, categories, accounts) from scratch and charge you full input price for it.

With **Prompt Caching (Context Caching)**, the provider remembers the **exact beginning (prefix)** of your prompt in memory/disk for a few minutes. When the next request arrives with the **exact same starting text**, the provider skips re-processing it — that is a **cache hit**!

- **Faster:** Time-to-first-token drops significantly.
- **75%–98% cheaper:** DeepSeek charges **\$0.003/M** instead of **\$0.15/M** (98% off); Z.ai charges **\$0.01/M** instead of **\$0.07/M** (86% off); OpenAI charges **\$0.025/M** instead of **\$0.10/M** (75% off).

### Why Our Current Prompt Misses the Cache — And How to Fix It
Prompt caching ONLY works if the **prefix is byte-for-byte identical** across requests. Any changing value (like today's timestamp, a request ID, or dynamically re-sorted categories) placed near the top **breaks the cache** for everything after it!

**How to guarantee cache hits in Rekordly:**
1. **Block 1 (100% Static — Top of System Message):** All Rekordly rules, scope classification, module routing, and JSON output format. Never put dates, user names, or request IDs here. *(Cached globally across ALL users on DeepSeek/OpenAI!)*
2. **Block 2 (Workspace-Static — Middle):** The workspace's **stably sorted** accounts + categories list (sorted by `id ASC`, compact format). Never re-rank or shuffle categories per message — keep the exact same order for the whole workspace so every message from that workspace hits the cache!
3. **Block 3 (Dynamic — Very End / User Message):** Today's date (`effective_date`), conversation history, and the user's new message.

```text
[ Block 1: Static Rekordly Rules & Schema ]   <-- 100% cache hit across ALL users
[ Block 2: Sorted Workspace Context ]         <-- Cache hit across all turns in workspace
[ Block 3: Date + Recent Turns + User Input ] <-- Only ~50–150 uncached tokens!
```

---

## 5. How to Manage AI Usage (5-Layer Cost Control Funnel)

Instead of calling an LLM on every keystroke or greeting, route every chat message through **5 layers** from cheapest (free) to smartest:

### Layer 0 — Zero-Token Greeting & Command Router (**\$0.00, <10ms**)
Before calling any AI API, check if the message is a greeting, thanks, or help request (`hi`, `hello`, `hey`, `good morning`, `how are you`, `help`, `start`, `thanks`):
- **Do NOT call the LLM.**
- Reply immediately with a friendly Rekordly message and **clickable quick-action chips**:
  - *"Hi! Tell me what happened and I'll draft it for you — or pick one to start:"*
  - Chips: `Record an expense` · `Record income` · `Log a sale` · `Add a bill` · `Check what I spent`
- Also catch empty/too-short noise (`"?"`, `"ok"`, `"test"`) without burning tokens.

### Layer 1 — Zero-Token Follow-Up & Deterministic Fast-Path (**\$0.00, <20ms**)
- **Clarification replies shouldn't re-call the LLM!** When the AI asks *"Which account did you pay from?"* and the user clicks a chip (`GTBank`, `Cash`) or types `"GTBank"`, our Go backend already knows the pending draft and the workspace's accounts — update `draft.account_id` directly in Go with **0 LLM tokens**!
- Same for picking a missing **Category** or **Date** (`"today"`, `"yesterday"`), or confirming (`"yes"`, `"confirm"`, `"save"`).
- Optionally parse ultra-clean patterns deterministically (e.g., `"spent 5000 on fuel from cash"`) and only call the LLM when the sentence is ambiguous, multi-item, or conversational.

### Layer 2 — Compact Prompt + Cache-Friendly Prefix (**~65–80% cheaper**)
- Replace verbose JSON category dumps with compact lines: `14:Office & workspace > Stationery`.
- Send only active top-level + relevant categories (no redundant descriptions).
- Keep Block 1 + Block 2 byte-identical so DeepSeek / Z.ai / OpenAI hit the cache on 80%+ of calls.

### Layer 3 — Smart Model Routing (Cheap by Default, Strong Only When Needed)
- **95% of messages** (text expense/income/sale capture): route to the fast/cheap model (`GLM-4.7-FlashX`, `deepseek-flash`, or `gpt-4.1-nano`).
- **5% complex messages** (receipt image OCR, long multi-item invoices, or if the cheap model returns low confidence / invalid schema): escalate once to `gpt-4.1-mini` or `gemini-3.1-flash-lite`.

### Layer 4 — Plan Quotas, Rate Limits & Spend Visibility
- **Per-workspace monthly AI allowance** tied to subscription plan (e.g. Free: 30 AI records/mo, Starter: 300/mo, Business: 1,500/mo, plus top-up AI credit packs — already wired in Rekordly's billing entitlements!).
- **Rate limit / spam guard:** e.g. max 10 AI messages per minute per user so a runaway tab or user spamming `"hello"` can never spike your bill.
- **Internal cost tracking:** Keep logging `input_tokens`, `output_tokens`, `cached_tokens`, `provider`, `model`, and estimated USD cost in `ai_requests` so you can see exact cost per workspace in admin analytics, while keeping the user UI clean.

---

## 6. Recommended Next Implementation Steps

When ready to implement:
1. Add **Layer 0 (Greeting & Help Router with quick-action chips)** + **Layer 1 (Zero-token clarification chip/reply handler)** in `ai_chat_service.go`.
2. Refactor `ai_chat_service.go` prompt into the **3-block cache-friendly compact layout** (~3,070 → ~1,000 tokens).
3. Add a single **OpenAI-compatible provider** in `implementation/api/internal/ai/` that works with **DeepSeek (`deepseek-flash`)**, **Z.ai (`GLM-4.7-FlashX` / `GLM-5.3-Flash`)**, and **OpenAI (`gpt-4.1-nano` / `gpt-4.1-mini`)** via env vars (`AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`), keeping Gemini as fallback.
