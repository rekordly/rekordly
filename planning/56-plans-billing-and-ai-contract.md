# 56. Plans, billing and AI integration contract

## Ownership and order

1. Codex owns the plan catalog, billing lifecycle, server entitlements and usage accounting, plus all billing screens. Start by comparing Blueprint 13 with the existing checkout, webhook, entitlement and billing UI code. Record gaps and proposed plan prices and allowances for review before publishing them.
2. Antigravity owns the assistant conversation, interpretation, review and confirmation flows. Start from the existing AI capture page and draft service. Use the contract below to build against the existing APIs while Codex audits billing.
3. Integrate the two branches once both sides agree on feature identifiers, billing subject resolution, usage response fields and error codes. Any change to these shared interfaces belongs in this document before either side relies on it.

## Codex implementation sequence

1. Inventory the existing plan catalog, workspace/module defaults, and the AI feature keys. Document which limits apply to a billing subject, workspace or user and reconcile Blueprint 12 AI allowance accounting with Blueprint 13 billing. Keep exactly one authoritative charge path per AI action.
2. Complete server-side entitlement enforcement and usage accounting. Review checkout, verified provider events, duplicate event delivery, renewals, failed payments, cancellation and scheduled downgrades. Preserve records and ownership export when a plan changes.
3. Complete the frontend plan comparison, usage, checkout, billing history and downgrade impact screens using the Rekordly frontend standards. Show effective dates, balances, and any workspace or module restrictions using server responses.
4. Check the integrated flow in the provider sandbox, including an upgrade with an open chat, a downgrade with an unconfirmed draft, and an exhausted allowance. Use published terms as the source for pack expiry and allowance reset behavior.

## Shared contract for the AI assistant

- Resolve the workspace, actor and billing subject server-side. The server checks workspace permissions, module availability, current plan eligibility, rate limits and available allowance. Navigation visibility is only a UI hint.
- Reserve usage before a chargeable provider call. Consume once when a usable result is delivered. Release after a provider failure without a usable result. Use the same idempotency key on retry. Opening chat, reading a saved draft and confirming an existing draft require no new AI charge. Confirmation still checks current permission to perform the underlying write.
- Use Billing's effective entitlement state after each change. A confirmed upgrade takes effect when Billing says it does. A scheduled downgrade uses the current plan until its effective date. After that, check the new plan before each AI request, including from an already open conversation. Purchased packs follow their published terms and require the relevant feature to be enabled.
- Preserve existing records and permitted saved conversations and drafts. Let users view what they already saved. If current permissions allow the underlying write, they can finish an existing draft without another model call. Otherwise show the actual restriction and link to the appropriate billing or manual entry path when available.
- Display recurring and purchased allowances separately from the server usage response. Use the server's decision to distinguish plan restriction, allowance exhaustion and temporary rate limit. Link plan restrictions to plan comparison and offer a credit pack only when Billing reports it can help. Refresh server state after billing changes.
- Existing integration points are in `implementation/api/internal/finance/ai_drafts_service.go`, `billing_entitlements_service.go`, `billing_checkout_webhooks_service.go`, and `implementation/web/src/lib/billing.ts`. Reuse these before adding an API or storage. Agree the final charge path before enabling paid usage in the chat.

## AI meter implementation handoff

- Chat and money drafts share Antigravity's subscription-based AI gate in `ai_billing_gate.go`. It handles the reservation and settlement around provider calls. Billing usage reads the same recurring and purchased counters.
- Treat `recurring_remaining` and `pack_remaining` as separate balances. Honor `plan_entitled` and the workspace module gate before invoking a provider. The legacy aggregate fields remain available for existing consumers.
- The merged schema keeps the AI chat migrations and the Paystack recurring billing migration. The separate legacy AI quota changes from the billing development branch are superseded by the shared gate.

## Billing verification

- Rekordly's paid pilot opened Paystack's hosted sandbox checkout for Personal Plus Monthly. Paystack accepted a test payment of NGN 1,500. The return screen verified that payment, and Rekordly linked its provider subscription using the verified transaction and Paystack subscription list.
- Cancelling called Paystack's disable endpoint. Paystack reported the subscription as non-renewing, and Rekordly retained paid access through the paid period. Paystack rejected reactivation for that subscription, which Rekordly now presents as a permanent refusal.
- An isolated Postgres integration test covers checkout initialization, a signed charge event, delayed subscription discovery on webhook redelivery, renewal, duplicate delivery, receipts, cancellation, and plan expiry. Renewal delivery used simulated provider events.
- An actual provider-generated renewal remains unverified. To close that gap, use a test subscription with renewal still enabled and a reachable webhook endpoint, then confirm the real payment extends paid access and creates exactly one transaction and receipt. The sandbox subscription used for the cancellation check is non-renewing.
