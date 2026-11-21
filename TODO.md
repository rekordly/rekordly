# Rekordly Project Todo List

## 1. Document Sharing & URL Shortener Service
- [ ] **Link Reuse (No Regenerating Every Time)**:
  - In `CreatePurchaseOrderShare`, check if an active, unexpired share link already exists for the given purchase order (`status = 'active'`, `expires_at > NOW()`).
  - If an active link exists, return the existing token instead of creating a brand new row/token each time the user clicks "Share" or "Issue to supplier".
  - Add optional `force_regenerate` parameter if the user explicitly wants to revoke and regenerate a new link.
- [ ] **Short URL Service (`/s/:code`)**:
  - Implement a lightweight internal short link service in the API (e.g. `short_links` table with `id`, `code` (6–8 char alphanumeric slug, e.g. `po-7x9k2`), `target_url`, `resource_type`, `resource_id`, `created_at`, `expires_at`, `click_count`, `last_clicked_at`).
  - Expose a clean public endpoint `/s/:code` that resolves the slug and performs an HTTP redirect or serves the shared document directly.
  - Generates compact, clean links (e.g. `rekord.ly/s/po-7x9k2` or `app.rekordly.com/s/po-7x9k2`) for WhatsApp, SMS, and email sharing.
  - Tracks basic click analytics (view count, timestamp of last view, referring agent).

---

## 2. Procurement & Purchasing Notifications
*Full detailed breakdown tracked in [NOTIFICATIONS_TODO.md](file:///c:/Users/Emperor/Documents/Code/rekordly/NOTIFICATIONS_TODO.md)*.
- [x] Supplier Acknowledged PO
- [x] Supplier Updated Prices / Requested Changes on PO
- [x] Supplier Declined PO
- [x] Supplier Sent Message on PO Portal
- [x] Supplier Claimed Merchant Link
- [ ] PO Submitted for Internal Approval
- [ ] PO Approved Internally
- [ ] PO Expected Delivery Due / Overdue
- [ ] Supplier Linked Account Auto-Delivery
- [ ] Purchase Requests Submitted & Approvals
- [ ] Goods Received into Stock & PO Variance
- [ ] Supplier Bills & Payments

---

## 3. End-to-End Procurement Flow (Next Review)
- [ ] Complete end-to-end integration across Purchase Requests $\rightarrow$ Purchase Orders $\rightarrow$ Goods Receipts / Procurement $\rightarrow$ Supplier Bills.

---

## 4. Store: Point of sale (POS)
- [ ] **POS for in-person selling**: a fast checkout screen (Store → Orders → "Open POS") that sells from the same catalogue and stock as the online store: search or scan a product, pick the variant, take payment (cash, transfer, card), print or share a receipt, and record it as a Sale with `source = pos`.
- [ ] Works on a phone or tablet, tolerates going offline (queues sales and syncs later), and is per outlet (stock comes from the chosen outlet).
- [ ] Shift open/close with a cash count, and a daily POS summary in Reports.

### POS branch: fixed and merged into `feat/product-variants-stock` (21 Nov 2026)
The till, counter sales, receipts and returns from the sale page are merged. The Go code has never been compiled, the sqlc files were hand-written, and nothing has been tried in a browser.

- [x] **Cash must go to the till's cash account.**
  - **Problem:** a split payment can send its cash part to any account, and so can a refund marked "cash". The till still counts that money as drawer cash, so at closing it expects too much and books a false shortage.
  - **Fix:**
    - API, `preparePosPayments` in `pos_service.go`: reject, or force onto the till's account, any cash payment whose account isn't `session.CashAccountID`.
    - API, `payReturnRefund` in `sale_returns_service.go`: give a cash refund linked to a till the same rule.
    - Web, `pos-checkout-sheet.tsx`: lock the account picker to the till's cash account for cash rows in split mode.
- [x] **Store credit on an unpaid or part-paid sale.**
  - **Problem:** in `createReturnForSale`, a customer-credit return doesn't reduce what the customer still owes on the sale. They keep the debt and also get credit.
  - **Fix:**
    - Allow credit only up to `paid − refunded`.
    - Take any amount above that off the sale's unpaid balance, posted as revenue down and money owed by the customer down.
    - Show both parts in `sale-return-sheet.tsx`.
- [x] **A double-tap can create the same return twice.**
  - **Problem:** `createReturnForSale` checks the repeat-request key before `LockSaleForReturn`, and `sales_returns.idempotency_key` isn't unique. Two identical requests for a partial return both create a return and both pay the refund.
  - **Fix:**
    - Check the key again inside the transaction, after the lock.
    - Add a unique partial index on `(workspace_id, idempotency_key)` in the migration.
- [x] **Till permissions.**
  - **Problem:** anyone allowed to make sales can close another cashier's till (`ClosePosSession`), and `pos_session_id` on a refund isn't checked to belong to that cashier or the sale's outlet.
  - **Fix:**
    - Only the cashier who opened the till, or a manager, can close it.
    - Check that the till on a refund belongs to that cashier or the sale's outlet.
- [ ] **Verify the branch:** on a machine with Go, sqlc 1.31.1 and Postgres:
  - Regenerate the sqlc files and compare them with the hand-written `finance_pos.sql.go` and `models.go`.
  - Run `go build ./...` and `go test ./internal/finance -run Pos`.
  - Try `/pos` and the sale page's Return button in a browser.
- [x] When merging, add `module: "pos"` to the branch's POS link in `web/src/components/layout/navigation.ts`, and add a "Sold at the counter" tile (`href: "/pos"`, `module: "pos"`) to `BUSINESS_ADD_ACTIONS`, so POS follows Settings → Features. Its migration is `000078`; the features migration is `000079`.
- [x] Merged into `feat/product-variants-stock` with the charges and taxes branch. Still to do: the "Verify the branch" step above, and merging into `master`.
