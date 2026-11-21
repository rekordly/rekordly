# Codex prompt: Assets, Bills & subscriptions, Budget plans & targets

Paste everything below the line into Codex.

---

You are working on **Rekordly V2**, a bookkeeping, stock and sales app for Nigerian small businesses and individuals.

- **API:** Go, Gin, pgx and sqlc, in `implementation/api`.
- **Web:** Next.js 16, HeroUI v3 and Tailwind v4, in `implementation/web`.

**Read first, in this order:**
1. `planning/45-agent-build-standards.md`: the frontend, backend, git and **no-test** rules. Follow it exactly.
2. `AGENT_RULES.md`: the project rules. It overrides everything except the testing rule in doc 45 §0.
3. `planning/44-money-modules-line-items-and-production.md`: the product plan. Your work is §2 (Assets, Bills & subscriptions) and §7 (Budgets and business targets).

**Your setup:**
- **Branch:** `codex/assets-bills-budgets`, from `feat/product-variants-stock`.
- **Migration numbers:** **`000080`–`000089` only.** Another agent uses `000090`–`000099`, and the owner uses `000100` and up.
- **No-test mode:** don't run Go, sqlc, Docker, tests or servers. Write the code and the tests, and hand-write the sqlc output (doc 45 §0).
- **Out of scope:** other agents are building the quote and invoice editor, Jobs, People/payroll, payment charges, taxes and category changes. **Don't touch** `estimate_*`, `invoices_*`, `trade-form-page.tsx`, `invoices-page.tsx`, `money-record-workflow.tsx` or `money-capture-form.tsx`, nor the categories code, beyond reading them.

There are three sections. Make one commit per section, in this order.

---

## Section 1: Assets module (business and personal)

**Goal.** Anything a business or person owns for long-term use (generator, laptop, car, freezer, canopy, building, land) lives in **Assets**, not in Purchases or Expenses. **An asset is not an expense when bought.** It loses value over time (depreciation), can **earn rent**, and can be sold or written off.

**What exists (read it all first):**
- **Tables:** `assets`, `asset_events` and `asset_valuations` (migration `000049_blueprint_10_personal_finance.sql`, section 9). `asset_type` is one of `vehicle`, `property`, `electronics_equipment`, `personal_item` or `other`. Event types are `acquisition`, `opening`, `disposal` or `reversal`.
- **Service:** `internal/finance/personal_investments_assets_service.go`: `CreatePersonalAsset`, `AcquirePersonalAsset`, `DisposePersonalAsset`, `RecordAssetValuation`, `ListPersonalAssets`, `GetPersonalAssetDetail`.
- **Routes:** in `personal_finance_handler.go` under `/personal/assets`, guarded by `requirePersonalWorkspace`, which allows **personal only, owner only**.
- **Web:** `web/src/components/features/personal/assets-page.tsx`, at route `/assets`.

**Build:**

1. **One asset model for both kinds of workspace.**
   - Extend the existing tables (new migration). Don't create a parallel table.
   - **Asset types** (add to the check): `equipment_machinery`, `furniture_fittings`, `computers_phones`, `vehicle`, `building`, `land`, `tools`, `electronics_equipment`, `personal_item`, `other`. Keep the old values valid.
   - **New columns on `assets`:**
     - `useful_life_months INTEGER` (nullable)
     - `residual_value_minor BIGINT NOT NULL DEFAULT 0`
     - `depreciation_method TEXT NOT NULL DEFAULT 'none' CHECK (depreciation_method IN ('none','straight_line'))`
     - `depreciation_start_date DATE`
     - `accumulated_depreciation_minor BIGINT NOT NULL DEFAULT 0`
     - `location_id BIGINT` (outlet, nullable), `serial_number TEXT`, `supplier_id BIGINT` (nullable, references parties or counterparties, whichever the purchases code uses for suppliers)
   - **New event types:** `depreciation`, `rent_income`, `write_off`, `valuation_change`.
   - **Business routes:** add `internal/finance/assets_handler.go` with routes under **`/assets`** that work for **business** workspaces with permissions (`money.view` to read, `money.create` to write). Keep `/personal/assets` working unchanged. Share the service code, and rename internals only where it's safe.
2. **Add asset** (`POST /assets`). Name, type, date, cost, paid how (one of three):
   - **paid now:** a money account. Debit fixed asset, credit money account.
   - **owed to a supplier:** debit fixed asset, credit liability (owed to supplier). Show it in what the business owes.
   - **already owned:** opening asset, with no money moving. Debit fixed asset, credit equity (owner money).

   Optional: useful life (with suggestions by type: computers 36 months, vehicles 48, furniture 60, machinery 60, buildings 240; land never depreciates), residual value, outlet, serial number, supplier, receipt file (existing evidence upload), notes. Balanced ledger, idempotency, in one transaction.
3. **Depreciation.**
   - `POST /assets/{id}/depreciate` with a `through_date`. It posts straight-line depreciation for the whole months not yet posted, as one entry per run: debit expense "Depreciation", credit a contra-asset line "Accumulated depreciation" (use `AccountClass: "asset"` with a credit). It updates `accumulated_depreciation_minor`.
   - It never goes below the residual value, and it's idempotent per asset and month: store `period_month` on the event, with a unique index on `(workspace_id, asset_id, period_month) WHERE event_type='depreciation'`.
   - `POST /assets/depreciate-all?through_date=` runs it for every active depreciating asset in the workspace, capped at 200 per call, and returns a summary. **Don't add a background job.**
4. **Rent income from an asset** (`POST /assets/{id}/rent-income`): amount, date, money account, customer (optional), note. Debit money account, credit revenue "Rental income". It's stored as an `asset_events` row so each asset shows what it has earned.
5. **Sell or dispose** (extend the existing disposal so it works for business):
   - proceeds and a money account, or **write off** (no proceeds)
   - **gain or loss** = proceeds − (cost − accumulated depreciation)
   - post: remove cost (credit fixed asset), remove accumulated depreciation (debit), money in, then gain (credit revenue "Gain on asset sale") or loss (debit expense "Loss on asset sale")
6. **List and detail.**
   - `GET /assets`: paginated, with a status filter (`active`, `disposed`). Each row has cost, book value (cost − accumulated depreciation), the type and the outlet.
   - `GET /assets/{id}`: one request for the whole page, with the asset, the events timeline, total rent earned, book value, and the depreciation still to post up to today.
7. **Web.**
   - Rework `components/features/personal/assets-page.tsx` into a shared `components/features/assets/` area used by `/assets` for both kinds of workspace.
   - **List:** `DataView` with columns name, type, book value, status, and, for business, rent earned. On top, `KpiCard`s for total cost, total book value and rent earned this year.
   - **Add asset:** a `FormDrawer` (size `lg`). "Paid how?" uses `ChoiceCards` (Paid now / Owe the supplier / Already owned). Useful life is pre-filled from the type, with one line of help: "How long you expect to use it". Amounts use `MoneyInput`.
   - **Detail page** `/assets/[id]`: `PageHeader` with actions "Record rent", "Depreciate", "Sell or write off" (each a `SideSheet` with a short form). `DetailList` for the facts, and a simple events timeline (list rows, not a table).
   - **Navigation:** business gets a top-level item **"Assets"** (icon `Armchair` or `Desk` from Phosphor), `module: "assets"`. Personal keeps the Wealth → Assets link.
   - **What happened? tile** (business): "Bought equipment", `href: "/assets/new"` (or open the add drawer through a query param), `module: "assets"`.
8. **Module key `assets` for business:**
   - **API:** add `{Key: "assets", Kind: "business"}` at the end of the business section of `moduleCatalog`. Add `"assets"` to the `rental`, `service`, `maker` and `wholesale` lists in `businessTypeModules`.
   - **Web:** `assets` is already in `ModuleKey` and `MODULE_TEXT`. Make its description fit both kinds of workspace.
9. **Don't build "This is equipment" on purchase lines.** The owner will add it later, once the purchase form also gets taxes.

**Tests (write, don't run):**
- Each posting is balanced.
- Depreciation stops at the residual value and doesn't double-post a month.
- Gain and loss are calculated correctly.
- Rent income is recorded against the asset.
- Another workspace's asset gives 404.

---

## Section 2: Bills & subscriptions (recurring costs, business and personal)

**Goal.** Rent, internet, power, DSTV, software, data plans, school fees and insurance repeat. The user sets them up once, sees **what's due**, and records each payment in one tap. **Supplier bills from procurement are different** and stay at `/bills`. Name this module **"Bills & subscriptions"**, at route **`/subscriptions`**.

**Build:**

1. **Tables** (in your migration range):
   - `recurring_bills`:
     - workspace; name; payee name and optional party id
     - category id (expense category); amount minor, currency and exponent; `amount_varies BOOLEAN`
     - frequency (`weekly`, `monthly`, `quarterly`, `yearly`, `custom_days`) plus `interval_days` for custom
     - `next_due_date`, `remind_days_before INTEGER DEFAULT 3`
     - default money account (optional), `auto_mark` = false
     - status (`active`, `paused`, `ended`), `end_date` (optional), notes
     - idempotency key, plus created and updated fields
   - `recurring_bill_payments`:
     - bill id, due date it settles, paid date, amount minor, money account
     - `money_transaction_id` (the record created), `ledger_entry_id`
     - status (`paid`, `skipped`), idempotency key
     - unique `(recurring_bill_id, due_date)`
2. **Paying a bill** (`POST /subscriptions/{id}/pay`): amount (pre-filled, editable), paid date, money account, note. It creates a normal **money-out record** through the existing money transaction posting path (find how `money_transactions` are created and posted, and reuse it), so it appears in Records and budgets, with the bill's category. It then moves `next_due_date` forward one period. **Skip** (`POST /subscriptions/{id}/skip`) moves the date forward without paying.
3. **Due list:** `GET /subscriptions` returns:
   - `overdue`, `due_soon` (within `remind_days_before`) and `upcoming` groups
   - totals per month for the next 3 months
   - each bill's last payment

   One request for the page.
4. **Notifications:** while the list is read, for bills due within their reminder window or overdue, create one in-app notification per bill and due date, using the existing notifications table (`internal/finance/workspace_ops_handler.go` lists notifications; find the insert query). Make it idempotent per bill and due date. **No background job.**
5. **Web** (`components/features/subscriptions/`):
   - **Page `/subscriptions`:** sections **Overdue** (red `StatusPill`), **Due soon**, **Upcoming**, each a list of `ListItemRow`-style rows showing name, payee, amount, due date and a **"Pay"** button.
   - **On top:** a `SummaryRowsCard` with "Due this month", "Paid this month" and "Next 3 months".
   - **Add or edit bill:** a `FormDrawer`. Fields: name, amount (`MoneyInput`), an "Amount changes each time" switch, how often (`AppSelect`), next due date, category (use the same category picker the money form uses; don't change it), account it's usually paid from, remind days.
   - **Pay:** a `SideSheet` with the amount pre-filled, date, account, and the primary button "Record payment".
   - **Bill detail:** inside the same `SideSheet`, the payment history as a list, plus Pause or End.
   - **Navigation:** business **Money → "Bills & subscriptions"**. Personal **Plan & track → "Bills & subscriptions"**. Both use `module: "subscriptions"`.
   - **What happened? tile:** "Paid a bill", which opens `/subscriptions?pay=1` and lists the due bills to choose from, for both business and personal.
6. **Module key `subscriptions`:**
   - **API:** add business and personal entries at the end of each kind's section in `moduleCatalog`. Add it to every business type list except `wholesale`.
   - **Web:** add it to `ModuleKey` and `MODULE_TEXT` ("Bills & subscriptions", "Rent, internet, power and other costs that repeat, with due dates.").

**Tests (write, don't run):**
- Paying creates a posted money-out record with the bill's category and moves the due date forward.
- Paying the same due date twice is rejected or idempotent.
- Skip moves the date forward.
- Monthly date arithmetic handles month ends (Jan 31 → Feb 28/29 → Mar 31: keep the original day where possible).
- Workspace isolation.

---

## Section 3: Budget plans and business targets

**Goal.** Doc 44 §7. Budgets work as **plans with lines** that repeat, read spending **automatically from every module**, and show up **where money is recorded**. Businesses also get **targets** for what they want to earn.

**What exists (read it all first):**
- **Tables:** `budgets` (`000010_budgets_and_tax.sql`; one category, one amount, one period), extended in `000049` with status, `income_goal_minor`, `alert_thresholds`, version and copy. Plus `budget_lines` (budget, category, limit), `budget_versions` and `budget_alert_events`.
- **Business service:** `internal/finance/budgets_tax_service.go`: `CreateBudget`, `GetBudgetStatus`; spending comes from `CalculateBudgetActualSpending`, which only counts `money_transactions`.
- **Personal service:** `internal/finance/personal_budgets_service.go`, which already has plans with lines, copy and alerts.
- **Web:** `components/features/finance/budgets-page.tsx` at `/budgets`.

**Build:**

1. **One budget plan model for both kinds of workspace,** reusing `budgets` (the plan) and `budget_lines` (lines). Add in a migration:
   - `repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','weekly','monthly','quarterly','yearly'))`
   - `carry_over BOOLEAN NOT NULL DEFAULT false`
   - `outlet_id BIGINT` (nullable)
   - on `budget_lines`: `category_group TEXT` (nullable; a line can cover a group key instead of one category) and `is_everything_else BOOLEAN NOT NULL DEFAULT false`
   - Category groups don't exist yet (the owner adds them later). Store the key and treat it as "no match" for now. **Don't build groups.**
2. **Spending from every module.**
   - Replace the money-transactions-only calculation with a calculation from **posted ledger lines in expense accounts** for the workspace and period, matched to lines by category.
   - Find how a category is carried on money transactions, purchases and supplier bills, and use whichever link exists. Where a module has no category, count it in "Everything else".
   - Write it as one grouped SQL query per plan (by category), not one query per line.
   - **Keep the old single-category budgets working.** They become a plan with one line, through a data migration that inserts a `budget_lines` row for each old budget that has a `category_id` and no lines.
3. **Repeat:** when a repeating plan's period has ended and it's read, create the next period's copy if missing (reuse the personal copy logic), idempotent by `(copied_from_budget_id, start_date)`. If `carry_over` is set, add what's left to each line. No background job.
4. **Quick start:** `POST /budgets/from-last-period` builds a draft plan from the last full period's spending per category, rounded up to the nearest ₦1,000.
5. **Budget hint for forms:** `GET /budgets/hint?category_id=&date=&amount_minor=` returns `{line_name, limit_minor, spent_minor, left_minor, after_minor, over: bool}` for the active plan line that covers the category, or `null`. Make it fast (one query). **The web hook goes in `lib/budgets.ts` as `useBudgetHint(...)`, but don't wire it into the money form.** The owner wires it there to avoid clashing with other work. You may show it on the bill Pay sheet from section 2.
6. **Alerts:** reuse `budget_alert_events` and `alert_thresholds` (default 80 and 100). When a hint or plan status crosses a threshold, create one in-app notification per line, threshold and period (idempotent).
7. **Targets (business only):**
   - **Table `targets`:**
     - workspace, name
     - metric (`sales`, `gross_profit`, `net_profit`, `new_customers`, `collections`)
     - period (start and end) with repeat like budgets
     - target amount minor (or count for `new_customers`)
     - optional `outlet_id`, optional `staff_user_id`, status
     - idempotency key
   - **Progress, worked out on read from existing data:**
     - **sales:** sales + finalized invoices in the period (filtered by outlet or staff where the source has it)
     - **gross profit:** sales − cost of goods posted
     - **net profit:** revenue − expense ledger lines
     - **new customers:** customers whose first sale or invoice falls in the period
     - **collections:** incoming payments linked to invoices and sales

     Return `achieved`, `percent`, `days_left`, and `needed_per_day` (what's left divided by days left, rounded up).
   - **Endpoints:** `GET /targets` (with progress), `POST /targets`, `PATCH /targets/{id}`, `POST /targets/{id}/archive`.
8. **Web:**
   - **`/budgets` page:** a `Segmented` control with **Budgets** and, for business only, **Targets**.
   - **A budget plan** is a card in the plan style of doc 44 §7: the plan name and period on top, then **one row per line** with the category, a progress bar, spent and left (or "₦3,500 over" in `text-danger` with a `StatusPill`), then a total row.
   - **Create or edit plan:** a `FormPage` route (`/budgets/new`, `/budgets/[id]/edit`) because it has lines. Fields: name, period and repeat (`AppSelect`), carry over (`AppSwitch`), outlet (business). Lines are `ListItemRow`s; tapping one opens a `SideSheet` with category and amount, and `ListAddRow` adds "Add a line". There's an "Everything else" line option, and a top action "Start from last month's spending".
   - **Targets:** a list of cards showing name, metric, a progress bar, "₦1.2m of ₦2m", "9 days left, ₦89k a day needed". Add and edit in a `FormDrawer`.
   - **Dashboard:**
     - Add a **"Budgets"** card (`ProgressListCard` from `components/ui/cards`) to the business and personal dashboards, showing the three lines closest to their limit.
     - Add a **"Targets"** card to the business dashboard.
     - Put each card in its own small component file under `components/features/budgets/` and add **one line** to each dashboard to render it, so dashboard merges stay trivial.
9. **Modules:** budgets already have the `budgets` key. Targets use the same key. No new key.

**Tests (write, don't run):**
- Spending counts money records, purchases and supplier bills in the right line.
- An old single-category budget still reports the same spending.
- A repeating plan creates the next period once.
- The hint returns the right "left" and "over" values.
- Target progress for sales and net profit, on fixed data.
- Workspace isolation.

---

## Report back

Use the report format in doc 45 §4. Also list:
- every ledger source type you added
- every new route
- the exact lines you added to `navigation.ts`, `workspace_modules.go` and the two dashboards, so the owner can resolve merges quickly
