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

- The existing money draft call reserves either a monthly credit or a purchased credit in one database transaction with its request. Monthly counters roll over at the start of the UTC calendar month. Existing workspace limits still cap plan allowances. A purchased pack extends usage only when the effective plan allows drafts.
- Call the existing money draft service for chat turns that use it. It already reserves and settles credits. An AI action that invokes a provider through a separate path needs to share this reservation lifecycle before release. Charging the Blueprint 13 generic counter in addition to this path would double charge and would produce a different balance.
- `GetAIUsage` returns `credits_remaining` for the monthly allowance, `purchased_credits_remaining` for packs, and `plan_entitled` for effective AI access. Billing reads the same meter. Use both balances for availability while honoring the entitlement flag.
- The fixture now covers a successful purchased draft, replay, credit release on provider failure, and agreement between the draft and billing usage endpoints at the service layer.

## Billing verification

- Rekordly's paid pilot opened Paystack's hosted sandbox checkout for Personal Plus Monthly. Paystack accepted a test payment of NGN 1,500. The return screen verified that payment, and Rekordly linked its provider subscription using the verified transaction and Paystack subscription list.
- Cancelling called Paystack's disable endpoint. Paystack reported the subscription as non-renewing, and Rekordly retained paid access through the paid period. Paystack rejected reactivation for that subscription, which Rekordly now presents as a permanent refusal.
- An isolated Postgres integration test covers checkout initialization, a signed charge event, delayed subscription discovery on webhook redelivery, renewal, duplicate delivery, receipts, cancellation, and plan expiry. Renewal delivery used simulated provider events.
- An actual provider-generated renewal remains unverified. To close that gap, use a test subscription with renewal still enabled and a reachable webhook endpoint, then confirm the real payment extends paid access and creates exactly one transaction and receipt. The sandbox subscription used for the cancellation check is non-renewing.
