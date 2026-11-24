# Prompt: bring the Personal workspace up to the UI standard

Copy everything below the line to the agent.

---

You are working on Rekordly V2, a bookkeeping app for Nigerian individuals and small businesses.

- Web app: Next.js 16 + HeroUI v3 + Tailwind v4 in `implementation/web`.
- Repo: `/home/emperortech/Documents/Code/rekordly`.

The **Personal** workspace (switch to a Personal space in the sidebar) doesn't follow the design standard the Business side now uses. Make every Personal screen follow it. This is frontend only: don't change the API, migrations or the money logic.

## Read first: these are the rules

1. **`planning/frontend-ui-consistency-standard.md`**: the main standard. It covers:
   - headers: Actions ▾ + one primary button, built with `HeaderActions`
   - menus: every item has an icon, and row ⋯ menus start with "View …"
   - detail pages on `DocumentShell`
   - the three drawer types, with totals at the bottom
   - one-line descriptions, with hints in placeholders
   - cards and tables

   Its checklist must pass on every page you touch.
2. `planning/frontend-page-standard.md`: lists and overviews. Products is the reference: four KPI cards, a `DataView` table, the `FilterDropdown` toolbar, and list states kept inside the panel.
3. `planning/frontend-form-standard.md`: create and edit pages (`FormPage`, steps, preview, sticky footer). Payments use `PaymentFields`.
4. `AGENT_RULES.md` and `implementation/web/AGENTS.md`.

Reference implementations to copy from:
- **Lists:** `components/features/products/products-page.tsx`
- **Detail pages:** `components/features/customers/customer-detail-page.tsx`, `components/features/people/pay-run-detail-page.tsx`, `components/features/finance/document-page.tsx`
- **Picker drawer:** `components/pickers/contact-picker.tsx`
- **Item drawer:** `components/pickers/line-items-field.tsx`
- **List drawer with bottom totals:** `components/features/people/pay-breakdown-sheet.tsx`

Shared building blocks:
- `components/ui/actions-menu.tsx` (`HeaderActions`)
- `components/ui/cards` (`KpiRow`, `KpiCard`, `CardFrame`, `CardHeader`)
- `components/ui/data-view.tsx`, `components/ui/app-row-actions.tsx`
- `components/ui/form-drawer.tsx` (with `summary`), `components/ui/side-sheet.tsx`
- `components/ui/form-kit.tsx` (`PickerDrawer`, `FormPage`, `ChoiceCards`)
- `AppInput`, `AppSelect`, `MoneyInput`, `AppSwitch`

## Pages in scope

Personal navigation: Home `/dashboard`, Activity `/transactions`, Expenses `/expenses`, Bills & subscriptions `/subscriptions`, Income `/income`, Salary `/salary`, Gigs `/gigs`, Budgets `/budgets`, Accounts `/accounts`, Categories and Tags `/categories`, `/tags`, Reports `/reports`, Loans `/loans`, Investments `/investments`, Assets `/assets`, Owner transfers `/owner-transfers`. Also their `/new`, `/[id]` and edit routes, and every drawer they open.

Known gaps from a quick audit (`components/features/personal/`), not a complete list:

| File | Gap |
| --- | --- |
| `personal-home.tsx` | Uses the old `StatCard` grids and has no `PageHeader`. Move to `KpiRow` + `KpiCard` (four per row) and `CardFrame` sections. One primary action (e.g. "Record money") plus Actions. |
| `personal-dashboard.tsx` | Check the header, card rows and descriptions against the standard. The 2×2 card block beside the balance card is allowed (`KpiRow layout="bento"`). |
| `personal-activity.tsx` | Plain `<input>` fields (dates): use `AppInput`, and put date range and type in the `DataView` toolbar as `FilterDropdown`s. Row menu: View record (Eye) first, then Void. |
| `loans-page.tsx` | A plain `<input>`; check the header and the loan drawers. Recording a repayment shows balance, paying now and what's left at the bottom (`FormDrawer summary`). A loan should open a detail page (`/loans/[id]` on `DocumentShell`: four KPIs: principal, outstanding, interest paid, next due; repayments as a section) instead of everything happening in drawers. |
| `investments-page.tsx` | No KPI row (add four: total invested, current value, gain or loss, income received). Long descriptions. The drawers need the standard footer, and the valuation form shows the value at the bottom. |
| `owner-transfers-page.tsx` | No KPI row (add four, e.g. put in, taken out, owed to you, transfers this month). Long descriptions. |
| `tags-page.tsx` | A plain `<input>`; no KPI row. Tags are a simple list, so use a `SideSheet` or the picker pattern for add and edit. |
| `personal-reports.tsx` | Check the header (period control + Actions), card rows and descriptions. Raw date inputs become `AppInput type="date"`. |
| Shared pages Personal also uses | `/expenses`, `/income`, `/salary`, `/gigs`, `/subscriptions`, `/budgets`, `/accounts`, `/categories`, `/assets`. Check each in a Personal space. Wording, KPI choice and empty states must suit a person, not a business: "Spent this month", not "Sales". |

## What "done" means for each page

- **Header:** `PageHeader` (lists) or `DocumentShell` (detail), with `HeaderActions`: at most Actions ▾ + one primary button.
- **Cards:** overviews have four `KpiCard`s in `KpiRow` with real numbers, totals summed with `BigInt`. No `StatCard`, and no hand-built `rounded-3xl border p-6` boxes.
- **Lists:** `DataView` with search and `FilterDropdown`s inside the panel. Row ⋯ menu (`AppRowActions`): an icon on every item, "View …" first where a detail page exists, destructive actions last.
- **Detail pages:** `DocumentShell` with four KPIs, the main content, and a side column for details. Sections that are empty aren't rendered; secondary sections use `CollapsibleCard`.
- **Drawers:**
  - one of the three types in the standard
  - picking from a list uses `PickerDrawer` (search → "+ New" → list → clean form with Back + primary at the bottom)
  - totals and balances once, at the bottom, above the buttons
- **Fields:** no plain `<input>`, `<select>` or checkboxes; use `AppInput`, `AppSelect`, `MoneyInput` and `AppSwitch`.
- **Words:** one short line for page and drawer descriptions, hints as placeholders, sentence case, verb buttons. Keep safety, permission and billing notices word for word.
- **Money:** never `Number` for money in the browser; minor units as strings or `BigInt`, displayed with `formatMinorAmount`.
- **Layout:** works at 375px wide and in light and dark mode.

## Rules

- Work on a new branch from `master`: `git checkout master && git checkout -b work/<your-name>-personal-standard`.
- Use small commits, one area each (`feat(personal): …`).
- Don't add npm packages. Use theme tokens (`bg-surface`, `text-muted`, `border-border`…), never hard-coded colours.
- Don't remove features or change API calls, permissions or idempotency keys. If a page needs data the API doesn't return, say so in your report instead of guessing.
- Don't commit `.env*` files or `implementation/api/cmd/seed-emperor/`. Don't push and don't merge.

## Verify

In `implementation/web`:
- `npm run type-check`
- `npm run lint` (0 errors)
- `npm test`
- `npm run build`

Then sign in, switch to a Personal space, and open every page in scope on desktop and at phone width. Try each one with data, empty, and with an error where you can.

## Report back

1. Branch and one line per commit.
2. A table of each Personal route: what changed and how it now meets each checklist item.
3. Any page you left as it is, and why.
4. Any data the API doesn't provide that a page needed.
5. Check results (counts and failures) and anything you couldn't check in the browser.
