# Prompt: complete Jobs, and give sales, invoices and quotations full statuses

Copy everything below the line to the agent.

---

You are working on Rekordly V2, a bookkeeping, stock and sales app for Nigerian small businesses.

- Repo: `/home/emperortech/Documents/Code/rekordly`.
- API: Go + Gin + pgx + sqlc v1.31.1 in `implementation/api`.
- Web: Next.js 16 + HeroUI v3 + Tailwind v4 in `implementation/web`.
- Docker runs Postgres, the API (:8080) and the worker. Go 1.22, sqlc and Node are installed natively.

## Before you start

1. Branch from `master`: `git checkout master && git checkout -b work/<your-name>-jobs-status`.
2. Read these, and follow them:
   - `AGENT_RULES.md`
   - `planning/45-agent-build-standards.md` (the backend section; ignore its "no-test mode", because tests now run)
   - `planning/frontend-page-standard.md`, `planning/frontend-form-standard.md`
   - `planning/frontend-ui-consistency-standard.md`: headers, drawers, detail pages, word limits
   - `planning/43-quotes-jobs-and-income-expense-classification.md` (sections A and B) and `planning/44-money-modules-line-items-and-production.md` (the Jobs parts)
3. Read the code before you call it: `internal/finance/jobs_service.go`, `jobs_handler.go`, `sqlc/queries/jobs.sql`, `web/src/lib/jobs.ts`, and `web/src/components/features/jobs/*`.

## Part A: make Jobs complete

**What a job is.** One piece of work for one customer that takes time and has its own costs (installation, building, tailoring order, event, repair). A job answers one question: *did this client's work make money?* That's invoiced income minus linked costs, with customer deposits held as a liability until invoiced.

The module is on by default for service, maker and rental businesses (`businessTypeModules`). Keep it off for retail.

**The gap today.** Costs can only be added by recording an expense, purchase or bill somewhere else, then linking it from the job by picking it or typing its record number. Only "Pay a helper" lets you choose a job while you fill in the form.

**Build this:**

1. **Job page (`/jobs/[id]`) is where you record everything for the job.**
   - Primary button: **New invoice**.
   - Actions: Add cost, Record deposit, Link an existing cost, Mark in progress / completed / reopen / cancel. Every item has an icon.
   - **Add cost** opens a small chooser with three options: Expense, Purchase, Pay a helper. Each goes to the normal create page with `?job_id=<id>` (`/expenses/new`, `/purchases/new`, `/people/contractors/new`). After saving, the user returns to the job and the cost is linked.
   - Keep "Link an existing cost" as the secondary option. Replace the "Record ID" text box with a search picker (`PickerDrawer`) over that job customer's recent expenses, purchases, bills and payouts.
2. **"For a job" on cost forms.** Add an optional job picker to the expense form (`money-capture-form` / `/expenses/new`), purchases and bills (`trade-form-page`, `procurement-flow-form`).
   - It's prefilled from `?job_id`, and shown only when the `jobs` module is on.
   - On save, link the new record to the job: either call the existing link endpoint right after create, in the same user action, or add `job_id` to the create request and link inside the same database transaction (preferred).
   - Re-posting a link must be idempotent.
3. **Job from a quote.** "Start job" on an accepted quote already exists (`StartJobFromEstimate`).
   - Make sure the job keeps the quote as its estimate.
   - The job page side column shows **estimate vs actual**: income, costs and profit, each estimated vs actual.
   - The quote's sections (materials, workmanship, other costs, customer-funded) become the estimated cost lines.
4. **New job form (`/jobs/new`).** Customer (`ContactPicker`), title, optional quote, start date, due date, notes.
   - Use `FormPage` with two steps at most.
   - No long descriptions.
5. **Statuses.** Keep `open`, `in_progress`, `completed`, `cancelled`, and add `on_hold`. That needs a migration in your range that drops and re-adds the CHECK constraint.
   - Completing a job with unapplied deposits shows a warning.
6. **Jobs list.** Four KPIs: Open jobs, Profit this month (completed jobs), Deposits held, Past due date. Row menu: View job first, then Add cost and New invoice.

## Part B: full statuses for sales, invoices and quotations

**Today:**
- invoices: `draft, finalized, partially_paid, paid, voided` (plus `document_kind` proforma)
- sales: `draft, unpaid, partially_paid, paid, voided`
- quotes: `draft, sent, accepted, declined, converted, expired`

The legacy app (`web/prisma/schema.prisma`) also had **sent, overdue, converted, cancelled, refunded, partially_refunded**.

V2 already stores everything needed (due date, payments, `sales_returns`, the invoice's linked sale, refunds, stock pending, debit notes). It just doesn't turn these into a status.

**Rule: don't overload one column.** Keep three ideas apart:

1. **Stage** (stored): invoice `draft → sent → void`. Rename the "finalized" label to **Sent** in the UI; keep the stored value. Quote: `draft → sent → accepted | declined | expired → converted`. Sale: `draft → recorded → void`.
2. **Payment** (computed): `unpaid`, `part_paid`, `paid`, `refunded`, `part_refunded`.
3. **Flags** (computed): `overdue` (due date passed, balance > 0, not void), `converted_to_sale` (invoice), `converted_to_invoice` / `converted_to_job` (quote), `part_returned` / `returned`, `awaiting_delivery`, `has_debit_note`.

**API.**
- Add `display_status` (one value) and `status_tags` (array) to the list and detail responses for invoices, sales and quotations.
- Compute them in Go from the stored fields, with no new stored statuses except where a real transition is missing.
- Priority for `display_status`:
  - invoice: `void > draft > overdue > refunded > part_refunded > paid > part_paid > sent`
  - sale: `void > draft > refunded > part_refunded > paid > part_paid > unpaid`
  - quote: `converted > declined > expired > accepted > sent > draft`
- Lists must filter by these: `?status=overdue`, `part_paid`, `refunded` and so on. Do the filtering in SQL, with indexes starting with `workspace_id`, and no unbounded queries.
- Write integration tests for each status and tag, including refunds and returns after partial payment.

**Web.**
- One shared `RecordStatus` component: the main pill (colour and text) plus small tags.
- Use it on the lists (sales, invoices, quotations), on the detail pages' headers and side column, and on the customer page tables.
- The list filter dropdown (`FilterDropdown`) offers the new values.
- Words: "Sent", "Part paid", "Overdue", "Refunded", "Part refunded", "Returned", "Converted to sale", "Awaiting delivery".

## Rules

- Money: BIGINT minor units in the database and strings in JSON (`json:",string"`); never floats in Go or JavaScript (BigInt in the browser).
- Every query filters by `workspace_id`, including joins. Check permissions in every handler. Create endpoints accept `idempotency_key`.
- Migrations only add. Use the next free numbers after the latest in `implementation/api/migrations` and never edit existing ones. Regenerate sqlc with v1.31.1. Don't hand-edit generated files.
- Ledger postings stay balanced, in the same transaction. Finalized records are corrected by reversing, never by editing amounts.
- UI follows `frontend-ui-consistency-standard.md`:
  - header: Actions ▾ + one primary button
  - every menu item has an icon, and row menus start with View
  - detail pages use `DocumentShell`
  - pickers use `PickerDrawer`, items use `LineItemsField`, payments use `PaymentFields`
  - totals sit at the bottom of drawers
  - one-line descriptions
- Don't commit `.env*` files or `implementation/api/cmd/seed-emperor/`. Don't push.

## Verify

- API: run the tests against the throwaway database only. Build the URL from the container without printing secrets:
  ```bash
  U=$(docker exec rekordly-postgres printenv POSTGRES_USER); P=$(docker exec rekordly-postgres printenv POSTGRES_PASSWORD)
  export DATABASE_URL="postgres://$U:$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=""))' "$P")@localhost:5432/rekordly_test?sslmode=disable"
  go build ./... && go vet ./... && go test ./... -count=1
  ```
  `TestBlueprint16_SettingsLocksOwnershipTransferAndExport` was already failing. List any other failure.
- Web (`implementation/web`): `npm run type-check`, `npm run lint` (0 errors), `npm test`, `npm run build`.
- Rebuild the Docker API (`docker compose up -d --build api worker` in `implementation/`) and click through the flows:
  1. Quote → accept → start job.
  2. Add cost from the job (expense, purchase, helper), then record a deposit.
  3. New invoice from the job, then apply the deposit.
  4. Complete the job and check profit.
  5. An invoice that is part paid then overdue.
  6. A sale that is paid, part returned and refunded.

## Report back

1. Branch and one line per commit.
2. What changed, per part, in plain words.
3. Migrations added, and any new ledger or source types.
4. New API fields and filters.
5. Test results (counts and failures) and the click-through results.
6. Anything skipped or guessed, and why.

Commit in small steps (`feat(jobs): …`, `feat(status): …`). Don't merge. The owner reviews and merges.
