# 57. Antigravity prompt for Rekordly AI chat

Copy this document into Antigravity.

You own the AI chat integration for Rekordly V2. Codex owns plans and billing on both the frontend and backend. I will give you additional instructions on which AI workflows to cover and how they should behave. Start with recording an everyday purchase from chat.

## Read first

1. Read `AGENT_RULES.md`, `planning/45-agent-build-standards.md` and `implementation/web/AGENTS.md`.
2. Read `planning/frontend-page-standard.md`, `planning/frontend-form-standard.md` and `planning/frontend-ui-consistency-standard.md`. Follow these standards on the signed-in pages you change. You may incorporate suitable shadcn-based AI components for the conversation, composer or draft cards. Check their official documentation, adapt them to Rekordly's tokens and interactions, and reuse the app's existing controls where they fit.
3. Read `planning/v2-system-blueprint/12-ai-assistant-imports-and-automation.md`, Blueprint 13 §17, and `planning/56-plans-billing-and-ai-contract.md`.

## 1. Trace and reuse the existing capture flow

Start at `implementation/web/src/components/features/ai/ai-capture-workspace.tsx`, `src/lib/ai-imports.ts` under the web app, and the API's `internal/finance/ai_drafts_service.go`, `internal/finance/blueprint12_handler.go` and `internal/ai/` provider code. Identify the existing draft lifecycle and the manual expense creation path. Use a separate work branch from local master. Coordinate any shared file or migration changes with Codex.

## 2. Build the conversation and review

- Show a chat transcript with user and assistant messages, a composer, pending and retry states, and a draft card when the assistant has enough information.
- For “I bought printer paper for ₦12,000 from OfficeMart,” propose an expense using the workspace's server-defined categories and item suggestions. Show the item, amount and currency, category, supplier match, and any date or payment information. Ask a short follow-up when a required field is missing or the intent is ambiguous. A payment account, inventory purchase or supplier match needs evidence from the conversation and workspace data.
- Use structured, validated output. Validate selected entities against the active workspace and keep the draft editable. Let the user see exactly what will be recorded before confirmation.

## 3. Send confirmation through chat

- Provide a “Confirm and record” action that sends a structured confirmation into the conversation and binds it to the displayed draft version. If supporting typed confirmation, bind an unambiguous message to the single current draft through server logic and clarify if there is any ambiguity.
- The existing finance service should perform the write after rechecking authorization, workspace, draft revision and all business validations. A duplicate request must return the original result. An edit makes the old confirmation stale. Display a link to the created record only after the write succeeds.
- Keep the user in the conversation on failure with a clear next action. The assistant must never claim a record was saved on the strength of model output alone.

## 4. Integrate usage and plan changes

Follow document 56. Route every chargeable provider request through the shared server gate and usage reservation. Show allowance and plan states from the server. Refresh after an upgrade and enforce a downgrade at its effective date, including within open chats. Preserve prior records and draft review, apply current permissions to confirmation, and keep manual entry available where allowed. Codex owns plan prices, quotas, packs, subscription state and checkout.

Deliver commits in order for chat and interpretation, review and confirmation, then billing integration. Report the routes and services changed, any shared contract decisions, and how to walk through the printer-paper example from message to saved expense. Include cases for duplicate confirmation, category ambiguity, provider failure, exhausted allowance, upgrade and downgrade.
