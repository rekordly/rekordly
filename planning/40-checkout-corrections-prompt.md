# Antigravity prompt: checkout launch corrections

Paste everything below the line into Antigravity. This fixes problems found when reviewing the checkout launch work (`63fa8d4`…`d008c1a`) against the code on 19 Nov 2026.

---

You built the storefront checkout launch (`planning/39-storefront-checkout-launch-prompt.md`). A code review found duplicate endpoints, money-safety bugs and logic gaps that the tests don't cover. Fix them all.

**Where to work:**
- Use your own git worktree on a new branch from the **current** `feat/product-variants-stock` HEAD: `git worktree add ../rekordly-checkout-fixes -b antigravity/checkout-fixes feat/product-variants-stock`.
- Don't edit files in the main folder.
- **Don't touch the storefront theme files:** `web/src/lib/store-themes/**`, the theme renderers and `public-storefront-client.tsx`, unless a fix truly needs them. If it does, keep the change small and list it in your report. The `codex/storefront-premium-themes` branch (Studio and Market themes) will be merged **after** your fixes, so fewer overlaps means an easier merge.

**Rules:** follow `AGENT_RULES.md`, sqlc for every query (no new raw `tx.Exec`/`QueryRow` SQL), migrations only add, ledger debits = credits, workspace scoping, idempotency, and integration tests on a **throwaway database** (create it, migrate it, test, drop it). Don't commit `implementation/api/cmd/seed-emperor/`.

## A. Duplicate endpoints and code (will break in production)

**1. One Paystack webhook URL.**
- **The problem:** there are two endpoints, `/api/v1/webhooks/paystack` (Rekordly subscriptions, `blueprint13_handler.go`) and `/api/v1/webhooks/payments/paystack` (store orders). **A Paystack business account sends webhooks to only one URL**, so one of the two will never receive events.
- **The fix:**
  - Keep **one** route, `/api/v1/webhooks/paystack`. Verify the signature once, then route the event by its metadata.
  - Set `metadata.kind = "storefront_order"` (plus `storefront_order_id`/attempt reference) when creating store payments, and `"subscription"` for billing.
  - Fall back to looking up the reference in `storefront_payment_attempts` first, then billing.
  - Delete `/webhooks/payments/paystack`.
  - Do the same for Squad if billing ever uses Squad. For now Squad has one route, which is fine.

**2. One Paystack signature check.**
- **Paystack signs webhooks with your secret key** (HMAC-SHA512 of the raw body, `x-paystack-signature`). There is no separate webhook secret.
- `payments/paystack.go` and `billing/paystack.go` both use `PAYSTACK_WEBHOOK_SECRET`, so real webhooks fail unless that variable happens to equal the secret key.
- Verify with `PAYSTACK_SECRET_KEY`. Keep `PAYSTACK_WEBHOOK_SECRET` only as a deprecated alias that defaults to the secret key. Update the config validation.
- Share one small Paystack HTTP and signature helper between `billing` and `payments` instead of two copies.

**3. Merchant order commands on one prefix.** Move `POST /storefront/orders/:id/commands/retry-courier-booking` to `POST /orders/:id/commands/retry-courier-booking`, next to the other order commands, and update the web client.

**4. Merge the earlier file-attach fix branch.** `antigravity/attach-file-fixes` (`50f6af6`: document-exists 404 check, retry records, `ON CONFLICT` insert) was reviewed and approved but **never merged**. Merge it into your branch, run `gofmt` on `blueprints_05_06_service.go`, regenerate sqlc, and run its test.

## B. Money and webhook safety

**5. Never lose a payment when processing fails.**
- **The problem:** `HandlePaymentWebhook` inserts the `payment_webhook_events` row as "processed" **before** `MarkStorefrontOrderPaid` runs, and in a separate statement. If marking paid fails, the provider's retry is ignored as "already processed" and the payment is lost.
- **The fix:** record the event **in the same transaction** as the order update. Pass the transaction into `MarkStorefrontOrderPaid`, or have it insert the event row itself, so a failure rolls both back and the provider's retry works.

**6. Webhook idempotency key.** Key events on provider + **event type** + reference (or the provider's event id), not the reference alone. Otherwise a `bank.transfer.rejected` followed by a later `charge.success` for the same reference is skipped.

**7. Wrong amount by bank transfer.**
- **Today:** a mismatch returns an error, so the provider retries forever.
- **The fix:** accept the webhook (200), record the attempt as `paid_wrong_amount` with the amount received, don't post a sale, set the order to `paid_needs_attention`, and notify the merchant ("Customer paid ₦X, order is ₦Y: refund the difference or ask for the rest"). Add a merchant action to resolve it (accept as paid, or cancel with refund note).

**8. Never post revenue twice.**
- **The problem:** if an order is already paid (manual "Mark paid", or another attempt such as card after transfer), `MarkStorefrontOrderPaid` still posts a new ledger entry.
- **The fix:** when the order is already paid by a different attempt, record the new attempt as `duplicate_payment`, post nothing to revenue, flag `paid_needs_attention` ("Paid twice: refund one"), and notify the merchant.

**9. Late payment must not double-reserve.**
- **The problem:** `isExpired` is true when `reservation_expires_at < now` even if the expiry job hasn't released the hold yet, and then the code re-reserves on top of the still-active reservation.
- **The fix:**
  - Re-hold **only** lines whose reservation is no longer active.
  - If the hold is still active, just make it firm.
  - Re-open a cancelled order to `confirmed` when the re-hold succeeds.

**10. Stop ignoring errors in money and stock writes.**
- Replace every `_, _ = q.…` and `_, _ = tx.Exec(…)` in `storefront_payments_service.go`, `storefront_public_service.go` (checkout) and `storefront_order_service.go` that touches stock, reservations, order status, sales or money balances with a checked error that rolls back.
- This includes: making the hold firm, `UPDATE sales SET source`, the clearing balance update, the order status update and every re-hold write.
- Move the raw SQL into sqlc queries.

**11. Commission in the books.**
- When `PLATFORM_COMMISSION_PERCENT > 0`, the clearing account receives amount − fee − commission, so the current entry won't balance.
- Post commission as a separate expense line ("Rekordly commission"), and add a test with commission at 5% that asserts debits = credits.
- Also assert the attempt amount equals the order total before posting (item 7 covers the mismatch case).

**12. The receipt email amount** is divided by 100 by hand. Use `formatMinor` with the order's currency exponent.

## C. Order logic gaps

**13. Pay-on-delivery orders cancel themselves.**
- **The problem:**
  - Checkout sets `commercial_status = 'confirmed'` for **every** order.
  - For `awaiting_confirmation` (pay on delivery), the merchant's Confirm returns "already handled" and nothing clears `reservation_expires_at`.
  - So **every pay-on-delivery delivery order is cancelled by the expiry job after 2 hours.**
- **The fix:**
  - Checkout sets `commercial_status = 'request_received'` for `awaiting_confirmation`, and `confirmed` only where the order is truly committed.
  - `ConfirmStorefrontOrder` on an order that already has a checkout hold **makes the existing hold firm** (clears expiry) instead of reserving again.
  - Pickup orders paid at pickup keep their pickup window until collected; "Ready for pickup" doesn't clear it.
  - "Mark paid" for manual transfers clears the expiry. Check that it does.

**14. Confirm must respect variants.** `ConfirmStorefrontOrder` calls `GetInventoryBalanceForUpdate` **without `VariantID`**, so per-variant stock is ignored. Pass the line's variant, and reserve only for lines without an active reservation. Also delete the dead `_ = s.pool.QueryRow(ctx, "SELECT * FROM storefronts …").Scan()` line.

**15. Merchant UI for the above** (`storefront-order-page.tsx`):
- **Pay-on-delivery order:** a primary **Confirm order** button, and a "Cancels automatically at 3:40 PM if not confirmed" line under the status.
- **Wrong amount and paid twice:** an attention banner with the resolve actions from items 7 and 8.
- Use the existing `DocumentShell`, `Alert` and `AppButton`.

## D. Security

**16. No built-in encryption key.**
- **The problem:** `internal/crypto/secret.go` falls back to a **hard-coded key in the source code** when `SECRET_KEY` is missing, and otherwise reuses `JWT_SIGNING_SECRET`.
- **The fix:**
  - Add a dedicated `DATA_ENCRYPTION_KEY` (32+ bytes, read through `config`, not `os.Getenv`).
  - **Refuse to start** in any non-local environment if it's missing or too short.
  - Allow a dev default only when `ENV=local`.
  - Keep key reuse out: never use the login-token signing secret for encryption.
  - Add a one-off re-encryption path from the old key, for data already saved in dev.
  - Store a key version prefix (`v1:`) on ciphertext so the key can be rotated later.

**17. Shopper sign-in must work on store domains.**
- **The problem:** the `rekordly_shopper_session` cookie is set on the **API domain** with `SameSite=Lax`. Browsers don't send it on cross-site requests from stores on `*.rekordly.shop` or custom domains, so it works on localhost and breaks in production. The API's CORS list is also static, so custom-domain stores can't make credentialed calls.
- **The fix:** put the shopper endpoints behind **same-origin Next.js route handlers** on the store's own host:
  - Add `web/src/app/s/[slug]/api/shopper/*` and `/orders/api/*` (`/orders` on the main app domain).
  - They proxy to the API and set the session cookie **on the store's host** (HttpOnly, Secure in production, SameSite=Lax).
  - The API accepts the session token from a server-to-server header sent by those handlers, not from a browser cookie on the API domain.
  - Each store host and the main domain get their own cookie. The cross-store list at `/orders` uses the main-domain session.
  - Add a CSRF check (Origin header must match the host) on the route handlers' POSTs.
  - Test on `localhost:3000/s/<slug>` and a simulated custom host.

**18. Shipbubble webhook setup.** Each merchant uses their own Shipbubble account, so they must paste our webhook URL into their Shipbubble dashboard. Show the exact URL with a copy button in Store → Settings → Delivery after connecting. Look the order up only within the workspace whose key verified the signature.

## E. Tests (add, in addition to the existing ones)

- **Webhooks:**
  - one Paystack webhook URL handles both a subscription event and a store event
  - the signature is verified with the secret key
  - the old store URL is gone
- **Webhook failure:** make `MarkStorefrontOrderPaid` fail once, then assert the provider retry succeeds and posts exactly once.
- **Idempotency:** `bank.transfer.rejected` then `charge.success` on the same reference: the payment is recorded.
- **Wrong amount:** the order is flagged, no revenue is posted, and the webhook returns 200.
- **Paid twice:** the second payment is flagged, revenue is posted once, and the ledger balances.
- **Late payment:** a payment arriving before the expiry job runs makes the hold firm and doesn't double the reserved quantity.
- **Pay on delivery:** the merchant confirms within 2 h, the order survives the expiry job, and an unconfirmed order is cancelled.
- **Variants:** confirm reserves the right variant at the right outlet.
- **Commission at 5%:** the ledger balances.
- **Encryption:** the app refuses to start without `DATA_ENCRYPTION_KEY` outside local, and the key-version prefix round-trips.
- **Shopper session:** sign-in on a store host sets a host cookie, the API rejects a browser cookie on its own domain, and CSRF blocks a foreign Origin.
- **Workspace isolation** on every new or changed route.

## Order of work and report

Commit in this order: A1–A4, then B5–B12, then C13–C15, then D16–D18. Run `go build`, `go vet`, all storefront, payment, shipping and shopper tests, plus `tsc` and `eslint` on the changed web files.

When you finish, report:
1. the branch and commit hashes
2. the migrations you added
3. the test output, pasted
4. any provider behaviour you couldn't confirm
5. the updated environment variables (`DATA_ENCRYPTION_KEY`, the Paystack secret key used for signatures)

**Don't merge into `feat/product-variants-stock` yourself.**
