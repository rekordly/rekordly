# Antigravity prompt: Quote and invoice section editor, Jobs, People (payroll, contractors, salary, gigs)

Paste everything below the line into Antigravity.

---

You are working on **Rekordly V2**, a bookkeeping, stock and sales app for Nigerian small businesses and individuals.

- **API:** Go, Gin, pgx and sqlc, in `implementation/api`.
- **Web:** Next.js 16, HeroUI v3 and Tailwind v4, in `implementation/web`.

**Read first, in this order:**
1. `planning/45-agent-build-standards.md`: the frontend, backend, git and **no-test** rules. Follow it exactly.
2. `AGENT_RULES.md`: the project rules. It overrides everything except the testing rule in doc 45 §0.
3. `planning/43-quotes-jobs-and-income-expense-classification.md`, **sections A and B**: how a quote relates to sales and income, pass-through money, deposits and jobs.
4. `planning/44-money-modules-line-items-and-production.md`, **§2b** (the line item design) and the People rows of §2.

**Your setup:**
- **Branch:** `antigravity/quotes-jobs-people`, from `feat/product-variants-stock`.
- **Migration numbers:** **`000090`–`000099` only.** Another agent uses `000080`–`000089`, and the owner uses `000100` and up.
- **No-test mode:** don't run Go, sqlc, Docker, tests or servers. Write the code and the tests, and hand-write the sqlc output (doc 45 §0).
- **Out of scope:** other agents are building Assets, Bills & subscriptions, Budgets and targets, payment charges, taxes and category changes. **Don't touch** `personal_investments_assets_service.go`, `budgets_tax_service.go`, `personal_budgets_service.go`, `money-record-workflow.tsx`, `money-capture-form.tsx`, the dashboards, nor the categories code, beyond reading them.
- **Taxes:** keep the current tax handling on invoices and estimates (`tax_amount_minor`, `invoice_tax_lines`, `estimate_tax_lines`) working as it is. **Don't add tax pickers to lines.** The owner adds those later, on top of your editor.

There are three sections. Make one commit per section, in this order.

---

## Section 1: Quote and invoice section editor

**Goal.** Quotes (estimates) and invoices share one **clean, compact editor** with **sections** instead of a "type" column. Each line can carry a **private "your cost"**, the user sees a live **estimated profit**, chooses **what the customer sees**, can **save templates**, and can **ask for a deposit**. Simple shops still get a plain list. The full design is in doc 44 §2b. Read it.

**What exists (read it all first):**
- **Tables:**
  - `estimates` and `estimate_items` (`000040`), `estimate_tax_lines` (`000046`), `estimate_shares`
  - `invoices` and `invoice_items` (`000009`, altered in `000044` and `000059`; lines have `description`, `quantity`, `unit_price`, `product_id`, `variant_id`), `invoice_tax_lines`
- **API:**
  - `internal/finance/estimate_service.go`: `CreateEstimate`, `GetEstimate`, `UpdateEstimateStatus`, `ConvertEstimateToInvoice`
  - `invoices_wallets_service.go`: invoice create and finalise. **Finalising posts every line as sales income and moves stock.**
- **Web:** quotes and invoices are created in `FormDrawer`s inside `components/features/finance/invoices-page.tsx` (about 1,900 lines). The route `/invoices/new` currently only redirects to `/invoices`, and the "Sent an invoice" tile in New record points there.

**Build:**

1. **Data** (one migration):
   - On `estimate_items` and `invoice_items`:
     - `section TEXT NOT NULL DEFAULT 'items' CHECK (section IN ('items','materials','workmanship','other_costs','customer_funded'))`
     - `cost_minor BIGINT` (nullable, private), `position INTEGER NOT NULL DEFAULT 0`
   - On `estimates` and `invoices`:
     - `use_sections BOOLEAN NOT NULL DEFAULT false`
     - `customer_view TEXT NOT NULL DEFAULT 'full' CHECK (customer_view IN ('full','section_totals','total_only'))`
     - `deposit_type TEXT CHECK (deposit_type IN ('percent','amount'))`, `deposit_value TEXT` (a decimal string for percent, or a minor amount for an amount), `job_id BIGINT` (nullable; added in section 2, so add the column there)
   - `document_templates`:
     - workspace, name, `kind` (`estimate` or `invoice`)
     - `payload JSONB` (sections, lines, customer view, notes, terms; no customer)
     - created and updated fields, idempotency key
2. **Accounting on finalising an invoice** (change the finalise path carefully):
   - Lines in `items`, `materials`, `workmanship` and `other_costs` are **sales income**, as today.
   - **Lines in `customer_funded` are NOT income.** Post them as credit **liability "Money held for customers"** instead of revenue. Debit is accounts receivable, as for the rest of the invoice.
   - **Stock still moves** for lines with a `product_id` that tracks stock, in any section.
   - `cost_minor` **never posts** anything. It's only for the profit estimate.
3. **Converting a quote to an invoice** copies `section`, `cost_minor`, `position`, `use_sections`, `customer_view` and the deposit settings.
4. **API changes:**
   - Create and update for estimates and invoices accept the new line fields, `use_sections`, `customer_view` and deposit.
   - Detail responses include them, **plus** `estimated_cost_minor` and `estimated_profit_minor` (total − customer_funded − sum of `cost_minor` × quantity, counting only lines that have a cost), and `section_totals`.
   - **Public share responses** (estimate and invoice share pages, `invoice_share_service.go` and its estimate equivalent) must **never include `cost_minor` or profit**. Apply `customer_view`:
     - `full`: lines as today
     - `section_totals`: one row per section with its total
     - `total_only`: one row, "Total for the work"
   - **Templates:** `GET /document-templates?kind=`, `POST /document-templates`, `DELETE /document-templates/{id}`.
5. **Defaults:** `use_sections` defaults to true when the workspace's `business_type` is `service`, `maker` or `rental` (read it from the workspace profile). Otherwise it defaults to false.
6. **Web: the editor.** It's a new `FormPage` at `/quotes/new`, `/quotes/[id]/edit`, `/invoices/new` and `/invoices/[id]/edit`, in `components/features/documents-editor/` (or a similar new folder; **don't grow `invoices-page.tsx`**).
   - **Layout** (`FormPage` + `FormSection` + `SummaryPanel`):
     1. **Customer** (`EntityField` + `PickerDrawer`, with inline add)
     2. **Dates** (issue date, valid until or due date)
     3. **Lines**
     4. **Notes & terms** (`AppTextarea`, collapsed by default)
     5. **Deposit** (quotes only: off / percent / amount, set with `ChoiceCards` and an input)
   - **Lines without sections:** one flat list.
   - **Lines with sections** (a `use_sections` switch at the top of the Lines section): each section is a small header with its total, then compact rows, then a `ListAddRow` ("Add material", "Add labour", "Add cost", "Add item"). Below the sections is "+ Add section", a small menu of the unused sections. **Customer-funded items** has one line of help under its header: "Customer's money you'll spend for them, not your income".
   - **Each line is one compact row:** name, `qty × price`, amount, using `ListItemRow`. Tapping a row opens a `SideSheet` (bottom sheet on phones) with:
     - the item (search products the same way the sale form does, or type a new name)
     - quantity, unit price (`MoneyInput`)
     - **"Your cost (only you see this)"** (`MoneyInput`, optional; pre-filled from the product's cost when a product is picked, if the API exposes it)
     - a note
     - Remove (danger, with `ConfirmDialog`) and Save

     Reordering can be up and down buttons in the sheet. No drag-and-drop library.
   - **Summary panel:** subtotal by section, total, then a muted divider and **"Your estimated profit ₦x (only you)"**. Show "Add your costs to see profit" when no line has a cost.
   - **Customer view:** `ChoiceCards` with three options (Full breakdown / Section totals / Total only) in the summary column, with a small **preview** of what the customer sees.
   - **Actions:** "Save draft" (ghost) and the primary "Save and send" (quote) or "Save" (invoice). There's also a "Save as template" link, and "Start from template" at the top of a new document (a `SideSheet` list of templates).
   - **Mobile:** sections and rows stack, the summary goes below, and the sticky bar holds the total and the primary button. Nothing scrolls sideways.
7. **Wire it in:**
   - In `invoices-page.tsx`, change only the "New invoice" and "New quote" buttons, and the edit action for drafts, to go to the new routes. Don't remove the old drawers in this commit; mark them `// Replaced by documents-editor; remove after review`.
   - The quote and invoice detail views show sections and the profit line (owner only), with "Convert to invoice" kept.
   - Point the "Sent an invoice" tile in `components/layout/navigation.ts` at `/invoices/new` (it already does). Make sure that page now renders the editor.

**Tests (write, don't run):**
- A customer-funded line posts to liability, not revenue, and the entry balances.
- `cost_minor` is never in public share responses.
- `section_totals` and `total_only` hide line detail publicly.
- Converting a quote copies sections and costs.
- Estimated profit maths.

---

## Section 2: Jobs (service businesses)

**Goal.** Doc 43 §B. A **job** groups the work for one customer:
- the accepted quote
- **deposits** received (a liability until applied)
- invoices
- **costs linked to the job:** purchases, money-out records, contractor payouts from section 3

Each job shows **job profit** = income invoiced − linked costs. This covers tailors, electricians, mechanics, caterers and other businesses that make to order.

**Build:**

1. **Tables:**
   - `jobs`:
     - workspace, `job_number` (`JOB-0001`, per workspace, through a sequence table like `pos_receipt_sequences` on the POS branch), title, customer id and name
     - status (`open`, `in_progress`, `completed`, `cancelled`), start date, due date (fitting date, delivery date), notes
     - `estimate_id` (nullable), idempotency key, created and updated fields
   - `job_deposits`:
     - job, amount minor, currency, date, money account, payment id, ledger entry id
     - `applied_minor BIGINT NOT NULL DEFAULT 0`, idempotency key
   - `job_cost_links`:
     - job, `source_type` (`purchase`, `money_transaction`, `contractor_payout`, `supplier_bill`), `source_id`, `amount_minor`, linked at, linked by
     - unique `(workspace_id, source_type, source_id)`
   - Add `job_id` (nullable) to `invoices` and `estimates`.
2. **Create a job:**
   - from scratch (`POST /jobs`), or
   - **from an accepted quote** (`POST /estimates/{id}/start-job`): it copies the title and customer and links the quote. Accepting a quote that has a deposit request offers "Start job".
3. **Deposits** (`POST /jobs/{id}/deposits`): debit money account, credit liability "Customer deposits". When an invoice for the job is **paid**, the user can **apply deposits** (`POST /invoices/{id}/apply-job-deposit` with an amount up to what's left): debit "Customer deposits", credit accounts receivable, and record the invoice payment through the existing allocation path if there is one. Read `invoice-allocation-drawer.tsx` and the payments code first.
4. **Link costs** (`POST /jobs/{id}/costs` with `source_type` and `source_id`, and `DELETE` to unlink). This only adds a link; it **never re-posts** anything. Amounts come from the source record. Validate that the source belongs to the workspace and isn't linked to another job.
5. **Job detail** (`GET /jobs/{id}`, one request):
   - the job
   - the quote summary (with the quote's estimated profit)
   - deposits (received, applied, left)
   - invoices (total, paid)
   - linked costs, listed and totalled by source type
   - **job profit** = invoiced income (excluding customer-funded lines) − linked costs
   - **estimate vs actual**: quoted cost vs linked costs
6. **List** (`GET /jobs`): status filter, search, pagination. Each row shows customer, due date, invoiced, costs and profit.
7. **Web** (`components/features/jobs/`):
   - **Page `/jobs`:** `DataView` with columns job, customer, status (`StatusPill`), due date, invoiced, profit. On phones it shows cards. On top, `Segmented` status filters (Open / In progress / Completed).
   - **New job:** a `FormDrawer` with title, customer (`EntityField`), due date and notes.
   - **Job detail `/jobs/[id]`:**
     - **Header:** the job number, title, customer and a status `AppSelect`.
     - **`KpiCard`s:** Invoiced, Costs, Profit, Deposit left.
     - **Sections as lists:** Quote, Deposits ("Record deposit" in a `SideSheet`), Invoices ("Create invoice" opens `/invoices/new?job_id=`, pre-filled from the quote's sections), and Costs ("Link a cost" in a `SideSheet` with a searchable list of recent unlinked purchases and money-out records; "Pay a helper" opens the contractor payout from section 3 with the job set).
   - **Elsewhere:** on the editor from section 1, show a "Job" field when `job_id` is set. On the purchase detail page and the money record detail, add a small **"Link to job"** action (a `SideSheet` job picker) **only if** those detail pages are separate files you can change with a small, contained edit. Otherwise list it in your report.
   - **Navigation:** **Sales → "Jobs"**, `module: "jobs"`.
8. **Module key `jobs`** (business): add it at the end of the business section of `moduleCatalog`, and to the `service`, `maker` and `rental` lists in `businessTypeModules`. On the web, add it to `ModuleKey` and `MODULE_TEXT` ("Jobs", "Group a customer's quote, deposits, invoices and costs, and see the profit on each job.").

**Tests (write, don't run):**
- A deposit posts to liability and the entry balances.
- Applying a deposit reduces the liability and the receivable.
- Job profit excludes customer-funded lines and includes only linked costs.
- A cost can't be linked to two jobs.
- Workspace isolation.

---

## Section 3: People: payroll and contractors (business), salary and gigs (personal)

**Goal.** Salaries and gig work get their own forms, so they aren't buried as "other expense" or "other income".
- **A business** pays **staff** monthly (payroll) and **helpers or freelancers** per job (contractors).
- **A person** receives a **salary** from an employer and earns from **gigs**.

### 3a. Payroll (business)

1. **Tables:**
   - `staff_members`:
     - workspace, name, phone, email, role or title, start date
     - `pay_type` (`monthly`, `daily`, `weekly`), base pay minor
     - bank name and account number (store them as given, never log them, and show only the last 4 digits in lists)
     - optional linked `user_id`, status (`active`, `left`)
   - `pay_runs`:
     - workspace, period month (`DATE`, first of the month), pay date, status (`draft`, `paid`, `voided`)
     - totals (gross, deductions, net), money account, ledger entry id, idempotency key
   - `pay_run_lines`:
     - pay run, staff member, gross minor
     - deductions as **separate columns**: `paye_minor`, `pension_minor`, `nhf_minor`, `other_deductions_minor` with an `other_deductions_note`
     - `net_minor`
2. **Deductions are entered by the user,** not calculated. Nigerian PAYE rules change and depend on reliefs. Add an optional helper that pre-fills **pension at 8% of gross** (employee share) when the user turns on "Pension" for that staff member. Leave PAYE and NHF as user-entered fields, with one line of help each.
3. **Paying a pay run** (`POST /pay-runs/{id}/pay`), one balanced entry:
   - debit expense "Salaries and wages" (gross)
   - credit money account (net)
   - credit liability "PAYE to remit" (PAYE)
   - credit liability "Pension to remit" (pension)
   - credit liability "NHF to remit" (NHF)
   - credit liability "Other staff deductions" (other)

   Debits must equal credits. The run is immutable after paying; **void** posts a reversing entry.
4. **Endpoints:**
   - staff: CRUD and leave
   - pay runs: `POST /pay-runs` (draft, pre-filling a line for every active staff member from their base pay), `PATCH` lines while draft, `POST …/pay`, `POST …/void`
   - `GET /pay-runs`, and `GET /pay-runs/{id}`, which includes the lines and totals
5. **Web** (`components/features/people/`):
   - **Staff:** `/people/staff`, a `DataView`. Add or edit in a `FormDrawer` (bank details in a collapsed "Bank details" area).
   - **Pay runs:** `/people/payroll`, a list of runs. **New pay run** is a `FormPage`: pick the month, then a compact row per staff member (name, gross, deductions, net); tapping a row opens a `SideSheet` with gross, PAYE, pension (with an 8% suggestion button), NHF, other and note. The `SummaryPanel` shows totals and "Money leaving your account: ₦net". The primary action is "Pay ₦net", with a `ConfirmDialog`.

### 3b. Contractors and helpers paid (business)

1. **Tables:**
   - `contractor_payouts`:
     - workspace, payee name, optional party id
     - description, amount gross minor
     - `wht_rate_bps` (default 0; 500 or 1000 are common), `wht_minor`, net minor
     - date, money account, `job_id` (nullable, links to section 2), payment and ledger ids, idempotency key, status
2. **Posting** (`POST /contractor-payouts`):
   - debit expense "Contractors and casual labour" (gross)
   - credit money account (net)
   - credit liability "WHT to remit" (WHT, if any)

   When `job_id` is set, also insert the `job_cost_links` row (`source_type='contractor_payout'`).
3. **Web:**
   - `/people/contractors`: a list of payouts.
   - **Pay a helper:** a `FormDrawer` with payee (`AppComboBox`: type a new name or pick), what for, amount, a "Deduct withholding tax" switch with a rate `AppSelect` (5% / 10%), account, job (optional), date. It shows "They receive ₦net".
4. **Navigation:**
   - business gets a top-level **"People"** item (icon `UsersFour`), with children **Payroll** (`module: "payroll"`), **Staff** (`module: "payroll"`) and **Contractors** (`module: "contractors"`)
   - **What happened? tiles:** "Paid staff" (`/people/payroll/new`, `module: "payroll"`) and "Paid a helper" (opens the payout drawer through `/people/contractors?new=1`, `module: "contractors"`)

### 3c. Salary and gigs (personal)

1. **Tables:**
   - `employers`: workspace, name, status.
   - `salary_slips`:
     - employer, period month, pay date
     - gross minor, deductions (PAYE, pension, NHF, other, entered by the user), net minor
     - money account it landed in, money transaction id, ledger entry id, idempotency key
   - `gig_clients`: workspace, name, platform (optional, e.g. Upwork, Fiverr, direct).
   - `gigs`:
     - client, title, rate type (`fixed`, `hourly`, `daily`), rate minor, quantity (hours or days, decimal), amount minor
     - platform fee minor
     - status (`agreed`, `done`, `paid`, `cancelled`), due date, paid date, money account, money transaction id, idempotency key
2. **Recording:**
   - **A salary slip** posts **net** as income to the money account: debit money account (net), credit revenue "Salary".
     - Store gross and deductions on the slip for the personal tax view.
     - **Don't** post deductions as expenses in personal books.
     - Create the money-in record through the existing money transaction path (find it; don't call the money form component), so it shows in Activity.
   - **A gig marked paid** posts debit money account (amount − platform fee), debit expense "Platform fees" (fee), credit revenue "Gig income" (amount).
   - **Unpaid gigs** don't post anything. They show as "money owed to you".
3. **Web:**
   - **Personal "Salary" page** `/salary`: a list of slips by month, plus "Add pay slip" (a `FormDrawer` with employer `AppComboBox`, month, gross, deductions in a collapsed area, net auto-calculated but editable, and the account).
   - **Personal "Gigs" page** `/gigs`: `Segmented` tabs (Owed to you / Paid / All), each gig a compact row. "Add gig" opens a `FormDrawer`. "Mark paid" opens a `SideSheet` with the amount, fee, account and date. On top, `KpiCard`s for "Owed to you" and "Earned this month".
   - **Personal navigation:** a new **"Work & income"** item with **Salary** (`module: "salary"`) and **Gigs** (`module: "gigs"`).
   - **Personal What happened? tiles:** "Got my salary" and "Got paid for a gig".

### Module keys for section 3

- **API (`moduleCatalog`, at the end of each kind's section):** business `payroll` and `contractors`, personal `salary` and `gigs`.
- **API (`businessTypeModules`):** `contractors` goes into `service`, `maker`, `rental` and `retail`. `payroll` goes into `retail` and `wholesale`.
- **Web:** add all four to `ModuleKey` and `MODULE_TEXT`, each with one short line.

**Tests (write, don't run):**
- The pay run entry balances and its liabilities equal the deductions.
- Voiding reverses it.
- A contractor payout with WHT balances and links to the job.
- A salary slip posts net income only.
- A paid gig posts the fee as an expense and the gross as income.
- Unpaid gigs post nothing.
- Workspace isolation.
- Staff bank account numbers are masked in list responses.

---

## Report back

Use the report format in doc 45 §4. Also list:
- every ledger source type you added
- every new route
- the exact lines you added to `navigation.ts` and `workspace_modules.go`, so the owner can resolve merges quickly
- every place in `invoices-page.tsx` you changed
