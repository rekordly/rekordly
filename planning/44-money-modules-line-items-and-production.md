# Money modules, quote line items, and production

Plan, 21 Nov 2026. This replaces the classification in section C of `planning/43-…` with a **module-first** design. Sections A and B of 43 (quotes are not sales, jobs, deposits, pass-through) still apply.

---

## 1. The idea: every kind of money event has its own home

V1 (and V2 today) pushes almost everything through "income / expense + a category". So "Other business income" becomes a dumping ground, and buying a generator means going through Purchases.

Instead, **each kind of event is its own module**, with its own screen, fields and accounting rules. **Categories only describe ordinary spending and earning inside a module**; they never decide *what kind of event* it is.

That gives:
- **Clear screens:** "Add asset" lives in Assets, not in Purchases.
- **Correct books automatically:** each module knows its accounting rule (an asset is not an expense, a loan is not income).
- **Simpler AI:** the AI first picks the **module** (what happened), then the category (what for). "I bought a generator" → Assets. "Paid Tunde for helping on the Lekki job" → Contractor payout linked to that job. "Netflix" → Subscriptions.

## 2. Module map

### Business workspace

| Module | What it covers | Money effect | Lives in nav |
|---|---|---|---|
| **Sales** | POS, Sales, Invoices, **Quotes**, Online store orders, Returns | Income from customers, owed to me | Sales |
| **Jobs** (service businesses) | Accepted quote → deposits, invoices, linked costs, **job profit** | Groups the above | Sales → Jobs |
| **Customers** | People and businesses who buy | – | Customers |
| **Purchases & stock** | Direct purchases, procurement, bills, supplier returns, products, inventory | Stock in, owed to suppliers | Purchases, Products |
| **Expenses** | Day-to-day running costs (categorised, see §3) | Expense | Money → Expenses |
| **Bills & subscriptions** | Recurring costs: rent, internet, power, software, DSTV, insurance | Expense when paid, with due tracking | Money → Bills & subscriptions |
| **People: Payroll** | Staff, monthly pay runs, PAYE/pension/NHF | Salary expense, plus tax and pension owed | People → Payroll |
| **People: Contractors & gigs paid** | Freelancers, helpers, artisans paid per job | Expense (cost of the job when linked) plus withholding tax | People → Contractors |
| **Assets** | Equipment, vehicles, furniture, computers, buildings, land: **buy, depreciate, rent out, sell or dispose** | Asset (not expense); depreciation; gain or loss on sale; **rental income from the asset** | Assets |
| **Loans & financing** | Money borrowed (bank, cooperative, family) or lent: schedule, repayments | Liability or receivable; **interest** is expense or income | Finance → Loans |
| **Owner money** | Capital in, drawings out, profit share | Equity (never income or expense) | Finance → Owner money |
| **Taxes** | VAT collected and paid, PAYE and WHT remitted, company income tax | Clears tax liabilities | Finance → Taxes |
| **Other income** | Income that isn't from sales and isn't covered above (categorised, §3) | Income | Money → Other income |
| **Accounts & transfers** | Bank, cash, wallets, POS terminal, moving money | Not income or expense | Money → Accounts |

### Personal workspace

| Module | What it covers |
|---|---|
| **Salary** | Employers, monthly pay slips (gross, deductions, net) |
| **Gigs & side work** | Clients, gigs, platforms, rate, hours, fees, paid / unpaid |
| **Spending** | Day-to-day expenses (categorised) |
| **Bills & subscriptions** | Rent, internet, data, DSTV, school fees, insurance, with due dates |
| **Assets** | Car, land, house, gadgets (value over time; rent from property) |
| **Loans** | Borrowed or lent, repayments, interest |
| **Savings & investments** | Savings goals, investments, returns |
| **Family & giving** | Support given and received, donations (categorised) |
| **Accounts & transfers** | Same as business |
| **Store purchases** (later) | Purchases from Rekordly stores, auto-imported |

### "Does a business earn rental income?"

**Yes.** For example renting out a generator, scaffolding, a canopy, a car, a hall or spare shop space. In this design **rental income belongs to the Asset that earns it** (Assets → the generator → "Record rent received"). The books then show income per asset, and the AI maps "Mr Ade paid for the canopy hire" to that asset. A business whose main trade is renting (an equipment-hire company) records rentals as **Sales** (a service item), because that's its trade.

The same principle applies everywhere: **interest received** comes from the **Loans** module (money you lent) or from a savings account, not from "other income". **Gain on selling equipment** comes from **Assets → Sell**.

### What's left for "Other income" and "Expenses" categories

**Other income (business):** Commission earned (as agent), Grants & support, Insurance claims received, Discounts and rebates received, Sponsorship, Refunds of past expenses.
It deliberately excludes sales, rent from assets, loan interest, gains on assets and owner money, because those have their own modules.

**Expense categories (business), short and clear:**

| Group | Categories |
|---|---|
| Transport | Fuel, Fares & logistics, Vehicle repairs |
| Marketing | Adverts, Printing & branding, Promotions & samples |
| Office & shop | Office supplies, Repairs & maintenance, Cleaning & security, Small tools (under the asset threshold) |
| Professional | Accounting, Legal, Consulting, Licences & permits |
| Bank & payment | Bank charges, Payment processing fees, POS terminal fees |
| Staff welfare | Meals, Training, Uniforms (salaries are in Payroll) |
| Hospitality | Client entertainment, Travel & hotels |
| Giving | Donations, Corporate social responsibility |
| Penalties | Fines & penalties (not tax-deductible) |

Rent, internet, power and software live in **Bills & subscriptions** (with due dates). Salaries live in **Payroll**. Contractors live in **People**. Job materials are **Purchases linked to a Job**. Equipment goes in **Assets**.

**Every category still carries tax treatment** (deductible, partly deductible or not), and users can add their own categories inside a group.

### How the AI uses it

Two steps, both from fixed lists the server checks:
1. **Module (intent):** Sales, Purchase, Expense, Bill payment, Payroll, Contractor payout, Gig income, Salary received, Asset buy / sell / rent, Loan (borrow, repay, lend, receive), Owner money, Tax payment, Transfer, Other income.
2. **Details:** the category (if the module uses categories), the counterparty, the linked job, asset or loan, and the amount.

The capture draft then opens **that module's form**, pre-filled, so the user confirms the right kind of record.

### Shortcuts so modules don't feel separate

- **"New record"** (the existing button) asks *"What happened?"* with module tiles: Sold something, Bought stock, Paid a bill, Paid staff, Paid a helper, Bought equipment, Borrowed / repaid, Owner money, Other income, Other expense. Each opens the right form.
- **A purchase line can still say "This is equipment".** That creates the asset in Assets automatically, so someone who starts in Purchases isn't blocked. The reverse also works: **"Add asset" in Assets can record the payment directly**, with no Purchases trip needed.

---

## 2b. Line items on quotes and invoices: a lighter design

V1 used a plain table of lines. Asking for a "type" on every row would make it heavier. Instead:

### Sections, not a type column

The quote editor has **sections** the user can add. Each section *is* the type, so there's no extra field per line:

```
┌ Quote QT-0012 · Lekki office wiring ─────────────────────────────┐
│ Materials                                   ₦300,000   ⌄          │
│   Cable 2.5mm × 4 rolls          ₦45,000   ₦180,000               │
│   Breaker 32A × 10               ₦12,000   ₦120,000               │
│   + Add material   (search stock or type a new item)              │
│ Workmanship                                 ₦150,000   ⌄          │
│   Installation (fixed)                     ₦150,000               │
│   + Add labour                                                    │
│ Other costs                                  ₦20,000   ⌄          │
│   Transportation                            ₦20,000               │
│   + Add cost                                                      │
│ + Add section ▾  (Materials · Workmanship · Other costs ·         │
│                   Customer-funded items)                          │
├───────────────────────────────────────────────────────────────────┤
│ Total ₦470,000        Your estimated profit ₦172,000  (only you)  │
└───────────────────────────────────────────────────────────────────┘
```

**How it behaves:**
- **Add an item:** "+ Add material" opens the existing item picker (search stock, or type a new item), the same picker as sales.
- **Lines:** each line is one compact row (item, qty × price, amount). Tap it to edit in a side drawer (desktop) or bottom sheet (phone), like the variant and FAQ editors. There are no wide tables, so nothing scrolls sideways on a phone.
- **Your cost (optional, private):** each material or cost line can carry **"Your cost"**. It's **never shown to the customer** and drives the live **"Your estimated profit"** line. Actual costs come later from expenses linked to the job.
- **Customer-funded items section:** this is the pass-through case. Its lines show on the quote but aren't counted as your income when invoiced. It has a one-line label so it's obvious: "Customer's money you'll spend for them, not your income".
- **Customer view options:** a switch decides what the customer sees: **Full breakdown**, **Section totals only**, or **Total only**. Many artisans prefer not to show their material prices.
- **Templates:** "Save as template" for repeat jobs (e.g. "1HP AC installation", "Bridal gown"). A new quote can start from a template.
- **Deposit request** on the quote: a percentage or amount, which becomes a deposit when accepted (see 43 §B).

**Mapping to accounting:**

| Section | Invoiced as |
|---|---|
| Materials | Sales income. Stock lines move stock, and non-stock lines expect a purchase linked to the job. |
| Workmanship | Sales income (service) |
| Other costs | Sales income. The actual spend is an expense linked to the job. |
| Customer-funded items | "Money held for customers" (liability), not income |

Invoices use the **same editor**, so converting a quote keeps its sections. Simple shops never see sections: **a quick sale or invoice is just a flat list** (sections are an optional feature, on by default for service sectors).

---

## 3. Modules switched on per business type (production comes later)

**Decision:** we don't build a flow for each trade (tailor today, baker tomorrow, shoemaker next). Every feature is a **module** that can be turned on or off per workspace. At onboarding, the business type picks a **starting set of modules**. The owner can turn any module on or off later in Settings → Features.

| Business type (onboarding) | Modules on at the start |
|---|---|
| Shop / retail | Sales, POS, Products & stock, Purchases, Expenses, Bills |
| Online seller | Sales, Online store, **POS** (pop-up stalls, walk-in pickups, markets), Products & stock, Purchases, Expenses |
| Service / artisan (tailor, electrician, mechanic, designer) | Quotes with sections, Jobs, Invoices, Expenses, Contractors (POS off) |
| Maker (baker, soap, shoes, food) | Sales, Products & stock, Purchases, **Production** (once built), Expenses |
| Rental / hire | Sales (service items), Assets, Bills |
| Personal | Salary, Gigs, Spending, Bills, Budgets, Savings, Loans |

- **Navigation shows only the modules that are on.** A tailor never sees POS unless they turn it on.
- **This is the same as the entitlements idea**: plan entitlements decide what you *can* use, and module toggles decide what you *see*. They live together as one `workspace_modules` list (module key, enabled, source = onboarding / owner / plan).
- **The AI only suggests modules that are on.** If it detects something from a module that's off ("Bought equipment" when Assets is off), it offers to turn the module on.
- **We add more business types later** just by mapping a type to a set of modules. No new code per trade.

**Production: later.** It will be one shared module (recipes, production runs, wastage) for any maker, not a baker-only flow. A tailor's made-to-order work is already covered by Jobs. V2 has no production code, so there's nothing to remove.

---

## 5. Bank charges and other charges on payments

### What the user enters

Every payment form (money in or out, bill payment, supplier payment, payroll, transfer, sale payment) gets an optional **"Charges"** row under the amount:

```
Amount              ₦1,000.00
Charges   ▾         ₦10.75     (Transfer fee ₦10 + VAT ₦0.75)   [edit]
Leaves your account ₦1,010.75
```

- **Money out:** the charge is **added**. ₦10,000 paid, ₦25 transfer fee + ₦1.88 VAT + ₦50 stamp duty, so ₦10,076.88 leaves the account.
- **Money in:** any charge is **deducted** (e.g. a card or processor fee on a Paystack payment, or a POS terminal fee). The income is still the full amount; the fee is a charge.
- **It can be ₦0, the suggested amount, or anything higher.** Banks differ, so the user can always edit it. Several charges can be added ("+ Add charge": SMS alert, card fee, a processor's fee).
- **Charges are never part of the item's cost or the sale.** They post to **Bank & payment charges** (an expense), which is why that group is in the expense list: it's **filled in automatically from payments**, and rarely entered on its own.

### Charge presets: they only pre-fill the form

**The system never deducts or posts a charge on its own.** Charge presets are **editable starting data**. When the user makes a payment, the matching presets **pre-fill the Charges row in the form**. The user can change an amount, remove a charge, or add another before saving. Only what's on the form when saved is recorded.

- **Settings → Charge presets** comes with Rekordly's default presets. The user can edit, switch off, or add their own (per workspace).
- A preset is **flat** (₦), **percentage** (with an optional cap) or **tiered by amount**. It says whether it's for money in, money out or both, and whether 7.5% VAT is added on top.
- It can be limited to **some accounts** (e.g. only the Moniepoint wallet) and to **payment methods** (transfer, card, POS terminal).
- **Exemption categories** on a preset: the form skips the preset when the payment's module or category is exempt (e.g. a payroll payment, or a transfer between your own accounts). The user can still add it back by hand.
- When the system fills charges from a provider (Paystack/Squad webhook fees on store orders), that's the provider's actual fee, not a preset.

### Default presets (Nigeria)

| Preset | When it pre-fills | Default amount | Category |
|---|---|---|---|
| Transfer fee | Money out by transfer | ₦10 up to ₦5,000 · ₦25 up to ₦50,000 · ₦50 above, plus 7.5% VAT | Bank charges |
| **Stamp duty on electronic transfers** | **Money out** by transfer, ₦10,000 and above. **The sender pays** (since 1 Jan 2026, under the Nigeria Tax Act). | ₦50 per transfer, editable. **Exempt:** under ₦10,000, salary payments (Payroll), transfers between your own accounts. | **Stamp duty** (a tax category under Taxes, not a bank charge) |
| Card / processor fee | Money in by card or payment link | % with a cap, from the provider's settings | Payment processing fees |
| POS terminal fee | Money in on a POS terminal account | % with a cap (e.g. 0.5%, capped) | POS terminal fees |

- **Stamp duty has its own category** (Taxes → Stamp duty), so it's reported as a tax paid, not mixed in with bank charges. It's still entered from the same Charges row.
- The stamp duty amount and its exemptions are **data, not code**. If the rate or bands change, we update the default preset, and users can edit their own straight away.

### Is it wired into the current payment system?

**Partly.** Today:
- The **online store** already records processor fees (`fee_minor` on store payments, and `processing_fee_minor` on payouts).
- **Loan repayments** take a fee (`FeeMinor` in the ledger posting engine, posted to interest expense).
- Personal transfers have `fee_minor`.
- **Ordinary money records, sale payments, supplier payments and bills have no charges at all.**

**To build:**
- `charge_presets` (Rekordly defaults plus workspace copies: kind, tiers, VAT, direction, accounts, methods, exemptions, category).
- `payment_charges` (payment or transaction id, preset id (optional), label, amount, VAT part, category): **only what the user saved**.
- A web helper that works out the suggested charges from the presets as the user types the amount. The API stores what the form sends; it never adds charges.
- Every payment posting adds a debit per charge to its category (Bank charges, Stamp duty, Processing fees), with the money account credited by amount + charges (money out) or debited by amount − charges (money in).
- Reconciliation then matches the bank statement exactly, because the charges are in the books.
- Paystack/Squad webhook fees fill the charge automatically.

---

## 6. Taxes: one tax list, applied everywhere

### What exists today

- `workspace_tax_settings`: TIN, VAT registered yes/no, and a default VAT rate (7.5%).
- `tax_codes` table (VAT / WHT / other, taxable / zero-rated / exempt, rate) **exists but nothing uses it**. Sales, purchases and invoices only store a single `tax_amount_minor`, typed in by hand.
- Ledger templates already post to **VAT payable** (sales) and **VAT recoverable** (supplier bills), and tax periods and tax payments exist.

### What we build

**Settings → Taxes** lists the workspace's taxes. Each one has:
- a name and type (VAT, Withholding tax, Stamp duty, Levy, Other)
- **percentage or fixed amount**
- **where it applies:** sales, purchases or both
- **included in the price or added on top**
- default on or off
- for withholding tax: deducted by the customer from what they pay you, or by you from what you pay a contractor

It starts with: **VAT 7.5%** (on for VAT-registered businesses), **WHT 5% / 10%** (off by default), and **Exempt / Zero-rated** choices. The user can add their own (a state levy, a fixed fee).

**On every form that has line items** (POS, sale, invoice, quote, purchase, bill), each line gets a **tax** picker. It's pre-set from the product's default tax, or the workspace's default. The totals show:

```
Subtotal   ₦100,000
VAT 7.5%     ₦7,500
Total      ₦107,500
```

- **Selling:** VAT collected is **owed to the government** (VAT payable), not income.
- **Buying:** VAT paid goes to **VAT recoverable** if VAT-registered. If not registered, it's added to the cost (the expense or stock cost).
- **Withholding tax** on a customer payment: they pay ₦95,000 on a ₦100,000 invoice, and the ₦5,000 becomes a **WHT credit** (a tax asset), not a discount.
- **Products** get a default tax ("VAT 7.5%", "Exempt", e.g. basic food).
- **The Taxes module** (in Finance) then shows: VAT collected − VAT paid = VAT to remit this month, WHT to remit, WHT credits held, and "Record tax payment".

**Small businesses that aren't VAT-registered** see no tax row by default. One switch turns it on.

**Charges vs taxes:** the VAT on a bank fee is part of the **charge** (§5). The taxes in this section are on what you **sell and buy**.

---

## 7. Budgets (business and personal) and business targets

### What exists today

A budget is **one category, one amount, one period**. Its spending is read **automatically** from posted money-out records in that category, so the user doesn't type spending into the budget. But:
- Every category needs its own budget, one by one. There's no "my monthly budget" grouping them.
- It only counts **Records** (`money_transactions`). Purchases, supplier bills, payroll and bill payments aren't counted.
- Nothing warns you when you record spending; you only find out by opening the budget page.

### New design: a budget plan with lines

```
┌ My monthly budget · November 2026 · repeats monthly ──────────────┐
│ Food            ₦80,000    ████████████░░░░  ₦61,200   ₦18,800 left │
│ Transport       ₦40,000    ██████████████▓▓  ₦43,500   ₦3,500 over  │
│ Data & airtime  ₦15,000    █████░░░░░░░░░░░   ₦5,000                │
│ Family & giving ₦30,000    ░░░░░░░░░░░░░░░░       ₦0                │
│ Everything else ₦50,000    ███████░░░░░░░░░  ₦22,000                │
│ Total          ₦215,000                     ₦131,700   61% used      │
└───────────────────────────────────────────────────────────────────┘
```

- **A budget plan has the period:** monthly, weekly, quarterly, yearly or custom dates, and it **repeats** (next month's copy is made automatically, with an option to carry over what's left).
- **Lines are categories or category groups** (e.g. all of "Transport"), with an amount each. There's an optional **"Everything else"** line for uncategorised spending.
- **Quick start:** "Create from last month's spending" fills the lines from actual spending, and the user adjusts the amounts.
- **Spending is read automatically** from **every module** that spends money: records, purchases, bills & subscriptions, payroll, contractor payouts. Each module's posting carries a category or group, so it all lands in the right budget line.
- **Business and personal** use the same feature. A business might have "Operations budget", and a personal workspace "My monthly budget". A plan can also be tied to an **outlet** or a **job**.

### Making budgets visible without opening the budget page

- **While recording:** under the category on any money-out form: "Transport: ₦3,500 left this month", or "This takes Transport ₦2,000 over budget".
- **Dashboard card:** the top 3 budget lines closest to their limit.
- **Alerts:** a notification at 80% and 100% of a line (in-app, plus email or WhatsApp when those are on).
- **AI capture:** after a draft is confirmed, the AI shows the same budget line.

### Business targets

Budgets cap **spending**. Businesses also need **targets** for what they want to **earn**. Same screen, with a "Target" kind:

| Target | Measured from |
|---|---|
| Sales | Sales + invoices (by outlet, product or staff, optional) |
| Gross profit | Sales − cost of goods |
| Net profit | Income − expenses |
| New customers | Customers with a first purchase in the period |
| Job count / job profit | Jobs module |
| Collections | Payments received against invoices |

- A target has a period and amount, and progress is calculated automatically: "Sales: ₦1.2m of ₦2m (60%), 9 days left, ₦89k a day needed".
- It shows on the dashboard, and can be split per outlet or per staff member (useful for POS cashiers and sales staff).
- Personal workspaces use **savings goals** (already in Savings & investments) instead of targets.

### Data changes

- `budget_plans` (period, repeat, scope, outlet or job, carry-over).
- `budget_lines` (plan, category or group, amount).
- `targets` (metric, period, amount, outlet or staff filter).
- Existing `budgets` rows migrate to a plan with one line each.
- Spending is calculated from the ledger by category (expense accounts), not only from `money_transactions`, so every module counts.

---

## 8. Build order (replaces 43 §D)

1. **POS + returns** (in progress on its own branch).
2. **Module switches + onboarding business type → starting modules**, plus the navigation split and "New record → What happened?" tiles.
3. **Charges on payments** (editable charge presets that pre-fill the form, with stamp duty as its own tax category) and **Settings → Taxes** with tax on line items, VAT payable and recoverable, and WHT. These touch every payment and line-item form, so they go before the new modules are built.
4. **Assets module** (buy, depreciate, rent out, sell or dispose), plus "This is equipment" on purchase lines.
5. **Bills & subscriptions** (recurring with due dates and reminders).
6. **Quote and invoice section editor**, private cost and live profit, customer view options, templates, deposits.
7. **Jobs** (link costs, job profit). Made-to-order trades work here.
8. **People:** payroll (business), contractors and gigs paid. **Salary** and **Gigs** (personal).
9. **Category clean-up:** grouped categories with tax treatment, migration from the current flat list, and the AI two-step classification.
10. **Budget plans and business targets** (reading spending from every module, with in-form warnings and alerts).
11. **Production** as one shared module for makers, switched on by business type.
12. **Reports:** job profit, who owes me / who I owe, cash flow, income by module, deductible expenses, VAT and WHT returns.

### Who builds what (from 21 Nov 2026)

Step 2 is done (commit `1c02693`). The shared rules are in `planning/45-agent-build-standards.md`. Every agent works without a test environment for now.

| Who | Steps | Branch | Migrations | Prompt |
|---|---|---|---|---|
| Codex | 4 Assets, 5 Bills & subscriptions, 10 Budget plans & targets | `codex/assets-bills-budgets` | 000080–000089 | `planning/46-…` |
| Antigravity | 6 Quote and invoice section editor, 7 Jobs, 8 People (payroll, contractors, salary, gigs) | `antigravity/quotes-jobs-people` | 000090–000099 | `planning/47-…` |
| Claude (owner session) | POS branch fixes; 3 Charges and Taxes (tax pickers go on lines after the editor lands); 9 Category clean-up and AI two-step; wiring the budget hint into the money form; "This is equipment" on purchase lines; then 12 Reports and 11 Production | `feat/product-variants-stock` and short branches | 000100+ | none |
