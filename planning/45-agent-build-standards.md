# Build standards for agents (frontend, backend, no-test mode)

Shared by every agent prompt from 21 Nov 2026 onward. Read `AGENT_RULES.md` too: it overrides this file where they differ, **except for testing (§0), which this file changes for now.**

The product plan these prompts build: `planning/44-money-modules-line-items-and-production.md`. Background on quotes, jobs and pass-through money: `planning/43-quotes-jobs-and-income-expense-classification.md`, sections A and B.

---

## 0. No-test mode (temporary)

There is **no working environment** right now: no Go toolchain, no sqlc, no Docker, no Postgres.

- **Don't run** tests, builds, servers, Docker, `go`, `sqlc`, migrations, `npm run dev` or the browser. **Just write the code**, carefully.
- **Still write tests** in the existing style (`*_integration_test.go`, plus pure unit tests for calculations). They'll be run later.
- **sqlc:** write the SQL in `api/sqlc/queries/<area>.sql` **and** hand-write the matching generated Go in `api/internal/db/<area>.sql.go`, plus any new structs in `api/internal/db/models.go`. Match sqlc 1.31.1 output exactly:
  - header comment
  - `const` with the SQL text
  - a `Params` struct when there are more than one argument
  - `Row` structs for partial selects
  - `pgtype` types for nullable columns and `decimal.Decimal` for numeric
  - `emit_empty_slices`

  Copy the style of an existing file such as `internal/db/workspace_modules.sql.go`. **List every hand-written sqlc file in your report** so they can be regenerated.
- **Read before you call.** Before using any existing function, query, struct field, component or prop, open its definition and check its signature. Most bugs in no-test mode are wrong names and wrong argument orders.
- `gofmt` style by hand: tabs, sorted imports (stdlib first).

---

## 1. Git

- **Base branch:** `feat/product-variants-stock` (at `1c02693` or later). **Not** `master`.
- **Work on your own branch** (name given in your prompt). One commit per section, with conventional messages (`feat(assets): …`).
- **Never commit** `implementation/api/cmd/seed-emperor/` or any `.env*` file.
- Don't push and don't merge. The owner reviews and merges.

---

## 2. Backend standard (Go, Gin, pgx, sqlc), in `implementation/api`

### Structure

- **Code:** `internal/finance/<area>_service.go` (logic), `<area>_handler.go` (routes, request binding, error mapping), and `<area>_integration_test.go`.
- **Routes:** register them from the area's `Register…Routes(protected)` and call it from `RegisterRoutes` in `money_handler.go`.
- **Response envelope:** `{"data": …}` on success, and `{"error": {"code": "UPPER_SNAKE", "message": "plain words"}}` on failure. Follow `pos_handler.go` or `workspace_ops_handler.go`.
- **Errors:** map `ErrNotFound` to 404, permission failures to 403, validation to 400, conflicts to 409.

### Data rules

1. **Migrations only add.**
   - Use only your **assigned number range** (in your prompt). Never edit an existing migration.
   - Use `CREATE TABLE IF NOT EXISTS`, add a foreign key to `workspaces(id) ON DELETE CASCADE`, add `CHECK` constraints for enums and non-negative money, and add indexes that start with `workspace_id`.
2. **Workspace scoping:** every query filters by `workspace_id`, including joins (`AND x.workspace_id = y.workspace_id`). Take the workspace from `GetWorkspaceContext(c)`, never from the request body.
3. **Permissions:** check `requirePermission(c, "<code>")` (or `wsCtx.HasPermission`) in every handler. Reuse existing codes (`money.view`, `money.create`, `sales.view`, `sales.create`, `purchases.view`, `purchases.create`, `invoices.view`, `invoices.create`, `settings.manage`, `reports.view_basic`). Add a new code only if no existing one fits, and list it in your report.
4. **Money:**
   - BIGINT minor units, with `currency` (`CHAR(3)`) and `currency_exponent` stored beside each amount.
   - In JSON, amounts are **strings** (`json:"amount_minor,string"`).
   - Parse typed amounts with `ParseMajorToMinor`. Never use floats. Use `decimal.Decimal` for quantities and rates.
5. **Ledger:**
   - Every money movement posts a balanced entry (debits = credits) **in the same transaction** as the record, using `CreateLedgerEntry` and `CreateLedgerLine` (see `postBalancedPair` on the POS branch, or `ClosePosSession`).
   - Update money account balances with `UpdateMoneyAccountBalance` in the same transaction.
   - Record classes: `asset`, `liability`, `equity`, `revenue`, `expense`.
6. **Ledger source types:** `ledger_entries.source_type` has a CHECK list. If you need new values, put them in **one** migration in your range that drops and re-adds `ledger_entries_source_type_check` with **the full list from the latest migration on your base plus yours**. List the values you added in your report; the owner combines lists when merging. Do the same for `inventory_movements` checks if needed.
7. **Idempotency:** every create or post endpoint accepts `idempotency_key`.
   - Store it with a **unique** partial index `(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
   - Return the existing record on a repeat.
   - Check again **after** taking any row lock inside the transaction.
8. **Finalized records are immutable.** Correct them by voiding or reversing (a reversing ledger entry), never by updating amounts.
9. **Lists:**
   - Cursor or limit pagination, capped (default 25 or 50, max 100).
   - No unbounded `SELECT`.
   - One request per page: the page's main GET returns everything the page needs.
10. **Features (modules):**
    - A new module key goes in **two places**: `moduleCatalog` and, if it starts on for some business types, `businessTypeModules` in `internal/finance/workspace_modules.go`.
    - On the web, it also goes in `ModuleKey` and `MODULE_TEXT` in `web/src/lib/workspace-modules.ts`.
    - Add your entries **at the end of each list** so merges are trivial.
    - The API doesn't need to block requests when a module is off. Hiding is a navigation concern.
11. **Plain-word errors**, written for a shop owner: "Choose the account the money came from", not "money_account_id required".

### Accounting patterns to reuse

| Event | Debit | Credit |
|---|---|---|
| Expense paid now | expense | asset (money account) |
| Expense owed (bill) | expense | liability (owed to supplier) |
| Paying what's owed | liability | asset (money account) |
| Income received | asset (money account) | revenue |
| Customer deposit received | asset (money account) | liability (customer deposits) |
| Asset bought | asset (fixed asset) | asset (money account) or liability |
| Depreciation | expense (depreciation) | asset (accumulated depreciation, a contra line) |
| Money held for a customer (pass-through) | asset (money account) | liability (money held for customers) |

---

## 3. Frontend standard (Next.js 16, HeroUI v3, Tailwind v4), in `implementation/web`

### The feel we've been building

Calm, clean and quick. Few words. One clear primary action per screen. Plenty of white space, no borders around everything, nothing scrolls sideways at 375px, and it looks right in light and dark mode.

### Words

- Write for a Nigerian shop owner: short sentences and everyday words. Say "money you owe", not "accounts payable"; "what's left", not "remaining balance variance".
- **Descriptions are one line at most**, and only where they help. Don't explain what a field obviously is.
- Buttons use verbs: "Add asset", "Record payment", "Save". Never "Submit".
- Empty states say what to do next: "No assets yet. Add the first thing your business owns, like a generator or laptop."
- Use sentence case everywhere ("Add asset", not "Add Asset").

### Layout and shared components (use these; don't build new ones)

| Need | Use | Reference file |
|---|---|---|
| A page | `Page` + `PageHeader` (title, short description, `actions`, `back`) | `components/ui/page.tsx` |
| Tabs on a page | `Segmented` (in-page) or `LinkTabs` (routes) | `page.tsx` |
| A list or table of records | `DataView` (table on desktop, cards on phones, skeletons, empty state, pagination) | `components/ui/data-view.tsx`, used by `features/finance/invoices-page.tsx` |
| A big record (sale, purchase, invoice, quote, pay run) | `FormPage` + `FormSection` + `SummaryPanel` (sticky summary and action bar) | `components/ui/form-kit.tsx`, `features/finance/trade-form-page.tsx` |
| A small or medium form (add asset, record payment) | `FormDrawer` (centred modal on desktop, bottom sheet on phones) | `components/ui/form-drawer.tsx` |
| A focused task beside the page (edit a line, change a price, a list with item forms) | `SideSheet` (right drawer from 768px up, bottom sheet below), with `onBack` when a form opens from a list inside the sheet | `components/ui/side-sheet.tsx`, `features/products/product-price-drawer.tsx`, `features/store/store-faq-drawer.tsx` |
| Rows of items with add and edit | `ListAddRow`, `ListItemRow`, `ListRowIconButton` | `components/ui/list-rows.tsx` |
| Pick one of 2–4 options | `ChoiceCards` | `form-kit.tsx` |
| Pick a customer, supplier or product (search first, add inline) | `PickerDrawer` + `EntityField` | `form-kit.tsx` |
| Select from a fixed list | `AppSelect`; searchable: `AppAutocomplete`; type-or-pick: `AppComboBox` | `planning/design-system-selection-components.md` |
| Category picker | `AppPickerSheet` | same doc |
| Inputs | `AppInput`, `MoneyInput` (amounts), `AppTextarea`, `AppSwitch` (on/off) | `components/ui/*` |
| Buttons | `AppButton` (`variant="ghost"` for secondary) | `components/ui/app-button.tsx` |
| Status | `StatusPill`: colour **and** text | `page.tsx` |
| Numbers on top of a page | the cards in `components/ui/cards` (`KpiCard`, `SummaryRowsCard`, `ProgressListCard`, …) | `components/ui/cards/index.ts` |
| Confirm a destructive action | `ConfirmDialog` | `components/ui/confirm-dialog.tsx` |
| Details as label/value | `DetailList` | `page.tsx` |

### Drawer rules

- **Choosing a container:** a quick edit that keeps the page in view goes in a `SideSheet`. A short create form goes in a `FormDrawer`. Anything with line items or more than about 8 fields gets a full `FormPage` route (`/x/new`, `/x/[id]/edit`).
- **Footer:** sheets and drawers always have Cancel (ghost) and **one** primary button. **The primary button goes on the right.** In wizards, Back goes on the left.
- **No sheet inside a sheet.** Inside a sheet, switch the content (list → item form) and show `onBack`.
- Lines on quotes, invoices and pay runs are **one compact row each**. Tapping a row opens it in a `SideSheet` to edit. No wide editable tables.

### Data and state

- **Server data:** `@tanstack/react-query` only. Put API calls in a `lib/<area>.ts` file (pattern: `lib/workspace-modules.ts`, or `lib/money.ts` `scopedGet`/`scopedPost`/`scopedPut`), with query keys exported from the same file.
- **Workspace headers:** every request sends `workspaceHeaders(workspaceId)`. Take the workspace from `WorkspaceGate` (`components/features/finance/shared.tsx`) or `useActiveWorkspace()`.
- **Repeat-safe writes:** send `createIdempotencyKey(...)` (`lib/utils`). Keep the key for retries of the same attempt, and make a new one after success.
- **Forms:** `react-hook-form` + `zod` for anything with money or more than a few fields.
- **Money in the browser is a string or BigInt, never a `number`.** Show amounts with `formatMinorAmount` (`lib/money`).
- **Types:** put shared types in `types/finance.ts`, or in your `lib/<area>.ts`.
- **Errors:** `toast.danger(error.message)` from `@heroui/react`. **Success:** `toast.success("…")` with a short past-tense message.

### Navigation

- **Pages:** add them under `app/(protected)/<route>/page.tsx` as thin wrappers that render a feature component from `components/features/<area>/`.
- **Navigation:** add links in `components/layout/navigation.ts`, each with its `module` key so Settings → Features can hide it, plus `permission` where needed. Add a "What happened?" tile to `BUSINESS_ADD_ACTIONS` or `PERSONAL_ADD_ACTIONS` when the module records money.

### Don'ts

- Don't add npm packages or Go modules.
- Don't use inline colours. Use theme tokens: `bg-surface`, `bg-surface-secondary`, `text-muted`, `border-border`, `bg-primary`, `bg-primary-soft`, `text-danger` and so on.
- Don't use hover-only information, spinner-only page loading, or colour-only status.
- Don't put long paragraphs on forms.

---

## 4. Report back

When done, reply with:

1. **Branch and commits:** the branch name and one line per commit.
2. **What was built,** per section, in plain words.
3. **Migrations added,** and any ledger or inventory source types added.
4. **Hand-written sqlc files** (to regenerate).
5. **New permissions or module keys.**
6. **Anything skipped or guessed,** and why.
7. **What to check first** once an environment exists.
