# Codex prompt: finish and merge the Studio and Market themes

Paste everything below the line into Codex.

---

Finish your Studio and Market theme work and merge it into the main branch. The checkout fixes have landed since you paused, so merge them into your branch first, test everything together, then bring the result into `feat/product-variants-stock`.

## Where things stand

**Your branch:** `codex/storefront-premium-themes` in your worktree `C:\Users\Emperor\.codex\worktrees\storefront-premium-themes\rekordly`.
- Commits: `22f1864` (Studio and Market templates), `cf59d99` (removed cart items stay removed), `d882cf3` (premium search filters and sorting).
- **Uncommitted:** `implementation/api/internal/finance/storefront_theme_drafts_integration_test.go`, your passing test.
- It adds migration `000080_storefront_theme_drafts.sql`.
- It branched from `5a302d9`, in the middle of the checkout work.

**The main branch:** `feat/product-variants-stock` is now at `745bef1`. Since you branched it has gained:
- the checkout launch (`6d24f29`…`d008c1a`): delivery areas and pickup points, the Squad provider, Shipbubble, shopper sign-in and order tracking
- the checkout corrections (`95c6e14`…`745bef1`):
  - **one Paystack webhook URL** at `/api/v1/webhooks/paystack`
  - payment records saved in the same transaction as the order
  - wrong-amount and paid-twice handling (`paid_needs_attention`)
  - pay-on-delivery orders start as `request_received` and wait for the merchant's Confirm
  - confirm respects variants
  - `DATA_ENCRYPTION_KEY`
  - **shopper sign-in through same-origin Next.js routes** (`web/src/app/s/[slug]/api/shopper/[...path]/route.ts`, `web/src/app/orders/api/[...path]/route.ts`, `web/src/lib/shopper-proxy.ts`)
  - a workspace-scoped Shipbubble webhook URL (`/api/v1/webhooks/shipbubble/:token`)
- **Migrations on main now go up to `000075_shipbubble_webhook_token.sql`.** The local dev database is at 75.

**Files both branches changed** (expect conflicts here):
- generated database code: `api/internal/db/finance_storefront.sql.go`, `finance_storefront_design.sql.go`, `finance_storefront_payments.sql.go`, `models.go`
- `web/src/app/s/[slug]/[page]/page.tsx`
- `web/src/components/features/store/public-storefront-client.tsx`
- `web/src/lib/store-themes/simple/renderer.tsx`
- `web/src/lib/store-themes/types.ts`
- `web/src/types/finance.ts`

## Steps

1. **Commit your test** on `codex/storefront-premium-themes` (`test(store): theme drafts, orders and tracking across themes`).

2. **Renumber your migration.** Rename `000080_storefront_theme_drafts.sql` to **`000076_storefront_theme_drafts.sql`**, the next free number after main's `000075`, so there's no gap. It isn't applied to the shared dev database, so renaming is safe. If you applied it to a throwaway database, drop that database.

3. **Merge main into your branch** (in your worktree): `git merge feat/product-variants-stock`.
   - **Generated database code (`internal/db/*`): don't hand-merge.** Take either side, then regenerate with the project's sqlc version: `docker run --rm --network none -v "<api dir>:/src" -w /src sqlc/sqlc:1.31.1 generate`. Every file header must say `sqlc v1.31.1`.
   - **`public-storefront-client.tsx`:** keep **both** sides.
     - From main, keep:
       - the launch checkout (contact, delivery method with pickup points, areas and courier rates, payment method, the virtual-account payment screen with countdown and "I've sent it")
       - cart count and `onCartClick` on the renderer
       - the shopper prefill and "Save my details"
       - the "Track my order" links
     - From your branch, keep: theme switching to Studio and Market, and your cart fixes (removed items stay removed).
     - If the same logic exists twice, keep one copy.
   - **`simple/renderer.tsx` (Essential) and `types.ts`:** keep main's Essential layout, including `cartCount`, `onCartClick` and the "Track my order" link. Add only what your themes need in `types.ts`, and keep the renderer props the same for all three themes so the checkout works with any of them.
   - **`[page]/page.tsx` and `types/finance.ts`:** keep both sides' additions.
   - **Studio and Market must follow the same checkout and tracking as Essential:** the cart button and count, the "Track my order" link, and the same checkout and payment screens (they come from the shared client, not the theme). If either theme has its own header or footer, add the "Track my order" link and the cart count there too.

4. **Run everything together.**
   - **Go** (offline): `gofmt -l` on the files you touched, `go build ./...`, `go vet ./internal/...`, `go test ./internal/...`.
     - Integration tests run on a **throwaway database**: create it with `docker exec rekordly-postgres sh -c 'createdb -U "$POSTGRES_USER" rekordly_test_themes'`, run `go run ./cmd/migrate` with the env from `api/.env.local` and `DATABASE_URL` pointing at it, run the tests, then drop it.
     - Three tests already fail on main and aren't yours: `TestBlueprint12_CSVImport…`, `TestBlueprint16_Settings…` and `TestBP19_G0_…`. Mention them, don't fix them.
   - **Web:** `npx tsc --noEmit`, `npx eslint` on the changed files, and `node --test tests/shopper-proxy.test.ts`.
   - **Your theme test, extended so that for each of Essential, Studio and Market:**
     - a checkout with **bank transfer (virtual account)** creates a 15-minute payment hold, and a mocked Paystack `charge.success` on `/api/v1/webhooks/paystack` marks it paid exactly once
     - a **pickup** order gets a pickup code
     - a **pay-on-delivery** order is `request_received` until confirmed
     - the private tracking link opens
     - the saved cart survives switching themes

5. **Check it in the browser** (dev server on `localhost:3000`) at **375px and 1280px**, switching the published theme between Essential, Studio and Market. On each: shop page, product page with variants, cart, checkout, the payment screen and "Track my order". Nothing should scroll sideways, and the brand colours, fonts and logo should apply.

6. **Merge into main.** When everything passes, from the main folder (`C:\Users\Emperor\Documents\Code\rekordly`) run `git merge --ff-only codex/storefront-premium-themes`. If a fast-forward isn't possible, stop and report instead of forcing it.
   - Don't push.
   - Don't commit `implementation/api/cmd/seed-emperor/`.
   - Leave the untracked `planning/40-…` and `planning/41-…` files alone.

## Rules

- Follow `AGENT_RULES.md`: sqlc only, migrations only add (apart from the one rename in step 2, which is allowed because it was never applied to the shared database), and plain words in the UI.
- Use shared components (`SideSheet`, `AppSwitch`, `AppComboBox`, `ListAddRow`/`ListItemRow` and the rest), and the shared store width and helpers in `web/src/lib/store-themes/layout.ts` (`STORE_WRAP`, `readableOn`).
- Don't change the checkout, payment, webhook or shopper back-end logic from main. If the merge forces a change there, keep it minimal and list it in your report.

## Report when done

1. the final commit hash on `feat/product-variants-stock`
2. how you resolved each conflicting file
3. the migration number used
4. the Go and web test output, pasted
5. what you checked in the browser for each theme, at both widths
6. anything left undone
