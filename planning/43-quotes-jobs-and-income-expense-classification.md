# Quotes, jobs and income/expense classification

Plan, 21 Nov 2026. Nothing is built yet. Covers:
- **A.** How a quotation becomes a sale, and what is really income.
- **B.** How quotes, invoices, sales, deposits and job costs connect.
- **C.** A full classification of income and expenses (business and personal), including salary, gigs and itemised bills.
- **D.** What to build.

---

## A. A quotation is not a sale

A **quotation (estimate) is a promise of price**, not income. Nothing goes into the books when you send one: no income, no stock movement, no debt.

It becomes money in the books only when the job is **agreed and invoiced** (or paid on the spot):

```
Quotation ──(customer accepts)──► Invoice ──(customer pays)──► Payment
   no books                          SALE recorded             money received
                                      (income + "owed to me")   ("owed to me" cleared)
```

### Is all the quoted money my income?

**When you invoice, the whole invoice amount is your sales income. Your real profit is that income minus what the job cost you.** The costs are recorded as **expenses**, called **cost of the job**.

**Example: an engineer's quote for an installation**

| Quote line | Amount |
|---|---|
| Materials (cables, breakers, conduit) | ₦300,000 |
| Workmanship | ₦150,000 |
| Transportation | ₦20,000 |
| **Total quoted** | **₦470,000** |

The customer accepts, you invoice ₦470,000 and they pay.

| | Income | Cost of the job | Profit |
|---|---|---|---|
| Invoice | ₦470,000 sales | | |
| You bought the materials | | ₦280,000 (you paid less than you charged) | |
| Fuel and bike for transport | | ₦18,000 | |
| **The job** | **₦470,000** | **₦298,000** | **₦172,000** |

So the ₦470,000 *is* sales, which is correct because that is what the customer paid you. Your **earnings from the job are ₦172,000**: your workmanship (₦150,000), plus ₦20,000 profit on materials, plus ₦2,000 saved on transport.

**How do you say what is an expense?** You don't mark parts of the *quote* as expenses. You **record what you actually spent** (the materials purchase, the fuel) as expenses and **link them to the job**. The app then shows the job's profit. This matches how accountants do it, and how tax works: tax is on profit, not on the invoice total.

### The one real exception: money that isn't yours (pass-through)

Sometimes the customer gives you money **to spend on their behalf**, and you hand it over at cost with no markup or risk. For example, they pay ₦300,000 and you buy the materials *in their name* with exactly that. That money is **not your income** and not your expense. It's the customer's money you're holding (a **customer advance** or **reimbursable**).

Rule of thumb:
- **You choose the supplier, carry the risk and can mark up:** it's your sale (income) plus your cost (expense).
- **You just buy at the exact cost for the customer and they reimburse you:** it's a **pass-through**, kept out of income and expenses.

### What this means for the app

Give each quote and invoice line a **line type**:

| Line type | Example | When invoiced | When you spend on it |
|---|---|---|---|
| **Product** (stock item) | Breaker from your stock | Sales income; **stock leaves** and its cost is posted automatically | (already in stock) |
| **Material** (bought for the job) | Cable bought for this job | Sales income | The purchase is an expense **linked to the job** |
| **Workmanship / labour** | Installation labour | Sales income (pure service) | Helpers you pay are an expense linked to the job |
| **Recharged cost** | Transportation, delivery, logistics | Sales income | Fuel or transport is an expense linked to the job |
| **Pass-through** (customer's money) | Materials bought at cost in the customer's name | **Not income**: it goes to "money held for customers" | Paid from that held money, **not an expense** |

The quote still shows the customer a clean breakdown. The books stay correct.

---

## B. How quotes, invoices, sales, deposits and jobs connect

```
                ┌────────────── Job (optional, groups everything) ──────────────┐
Quotation ─► accepted ─► [Deposit / mobilisation] ─► Invoice(s) ─► Payment(s)  │
   │                          (customer advance)       (sale)                    │
   └── linked costs: purchases, expenses, staff/gig payouts, stock used ──────────┘
                                         Job profit = invoiced − linked costs
```

1. **Quotation:** draft → sent → accepted, declined or expired. No books. It can be revised (versions).
2. **Accepted quote → job:** optional, on by default for service businesses. A job holds the quote, deposits, invoices and **linked costs**, and shows **profit so far**.
3. **Deposit (mobilisation):** very common in Nigeria (for example 60% upfront). Recorded as **money held for the customer** (a liability), **not income yet**. It's applied to the invoice when the work is invoiced.
4. **Invoice from the quote:** copies the lines with their types. Finalising records the **sale** (income) and "owed to me" (receivable), and stock leaves for Product lines. **Part invoicing** is allowed (stage 1: 50%, stage 2: 50%).
5. **Payment:** clears "owed to me". The deposit is applied first.
6. **Linked costs:** when recording a purchase, expense or gig/contractor payout, choose **"For job: …"**. Materials bought in advance go to the job too.
7. **Instant sale (POS or Sales):** no quote or invoice. A sale paid on the spot.
8. **Returns:** sales returns reverse income and restock. A credit note reverses part of an invoice.

**Today's code:**
- `estimates` → `convert-to-invoice` exists.
- Invoice and estimate lines are `description / quantity / unit_price` plus optional `product_id`/`variant_id`, with **no line type**.
- Finalising an invoice posts **everything to sales income** and moves stock for product lines.
- There are **no jobs, no deposits as liabilities and no cost linking.**

---

## C. Income and expense classification

The legacy app had **main and sub categories with tax treatment**. V2 has ~12 flat categories. The plan below goes back to two levels (Group → Category), with **tax treatment** and a **form type** that decides which fields the record asks for.

### C1. Form types (what the record screen asks for)

| Form type | Used for | Extra fields |
|---|---|---|
| **Simple** | Most one-off money in/out | Category, amount, date, account, note, receipt |
| **Itemised** | Bills with several items, materials, groceries | Line items (item, qty, unit price) and an optional supplier |
| **Subscription / recurring bill** | Internet, rent, DSTV, software, data, electricity | Provider, plan, period covered (from–to), repeat (monthly, quarterly, yearly), next due date, reminder. Each payment is a record, and the subscription shows paid / due / overdue. |
| **Salary (received)**, personal | Your pay slip | Employer, period, **gross**, deductions (PAYE tax, pension, NHF, health, loan), **net received**. Net goes to the account; gross and tax are kept for the tax report. |
| **Payroll (paid)**, business | Paying staff | Employee, period, gross, deductions (PAYE, pension employee and employer, NHF), net paid. Posts salary expense, and liabilities for the tax and pension to remit. |
| **Gig / freelance income** | Jobs for clients outside a salary | Client, gig or project name, platform (Upwork, Fiverr, direct and so on), rate type (fixed / hourly / per item), hours or quantity, **platform fee**, status (agreed → done → paid), due date. Net received goes to the account, and the fee is an expense. |
| **Contractor / gig payout**, business | Paying freelancers or helpers | Person, job (optional link), amount, withholding tax if any |
| **Asset purchase** | Laptop, generator, vehicle, machine | Asset name, category, cost, date, useful life. Creates a **fixed asset, not an expense** (depreciation later). |
| **Owner money** | Capital in, drawings out | Not income or expense: goes to the owner's equity |
| **Loan** | Borrowing, repaying | Principal isn't income or expense; **interest is an expense** (or income if you lend) |
| **Transfer** | Between your accounts | Not income or expense |
| **Refund** | Money returned to or from you | Linked to the original record, and reverses it |

### C2. Business categories

**Money in (income):**

| Group | Categories | Tax |
|---|---|---|
| Sales | Product sales, Service income, Workmanship / labour, Online store sales, POS sales | Taxable; VAT may apply |
| Other business income | Commission earned, Delivery charges collected, Rental income (equipment or space), Interest received, Discounts received, Grants & support, Insurance proceeds, Scrap / asset disposal | Taxable unless marked exempt |
| Not income (shown here so users pick correctly) | Customer deposit (held), Loan received, Owner capital, Refund received | Not taxable |

**Money out (expenses):**

| Group | Categories | Default form | Tax |
|---|---|---|---|
| Cost of sales | Materials for jobs, Stock purchases (via Purchases), Direct labour / helpers, Delivery & logistics for orders, Packaging | Itemised / Contractor | Deductible |
| Staff | Salaries & wages (payroll), Staff welfare, Pension (employer), Training | Payroll / Simple | Deductible |
| Premises | Rent, Shop / office maintenance, Security, Cleaning | Subscription / Simple | Deductible |
| Utilities & services | Electricity (prepaid / NEPA), **Internet & data**, Phone & airtime, Water, Diesel / generator fuel, Software & subscriptions | **Subscription** | Deductible |
| Transport | Fuel, Vehicle repairs, Transport fares, Logistics | Simple | Deductible |
| Marketing | Adverts (social, radio), Printing & branding, Promotions | Simple | Deductible |
| Professional & admin | Accounting, Legal, Bank charges, Payment processing fees, Licences & permits, Office supplies, Insurance | Simple / Subscription | Deductible |
| Finance | Loan interest, Penalties & fines | Simple | Interest deductible; fines are not |
| Taxes paid | VAT remitted, PAYE remitted, Withholding tax, Company income tax | Simple | Not an expense line for income tax |
| Not expenses (shown for clarity) | Asset purchase, Loan repayment (principal), Owner drawings, Transfer | Their own forms | – |

### C3. Personal categories

**Money in:**

| Group | Categories | Default form | Tax |
|---|---|---|---|
| Work | **Salary** (pay slip), Bonus, Allowances, Overtime | Salary | Taxable (PAYE is usually deducted already) |
| Gigs & side income | Freelance / gig, Small business profit drawn, Commission, Tutoring, Ride-hailing / delivery gigs | **Gig** | Taxable |
| Investment | Interest, Dividends, Rental income, Investment gains, Crypto gains | Simple | Taxable (some exempt) |
| Support & gifts | Gifts received, Family support, Grants, Prizes | Simple | Usually exempt |
| Not income | Loan received, Transfer in, Refund | Their own forms | – |

**Money out:**

| Group | Categories | Default form |
|---|---|---|
| Home | Rent, Electricity, Water, Repairs, Household items | Subscription / Simple |
| Food | Groceries, Eating out | Itemised / Simple |
| Transport | Fuel, Fares, Ride-hailing, Vehicle maintenance | Simple |
| **Bills & subscriptions** | **Internet & data**, Airtime, TV (DSTV/GOtv), Streaming, Software, Gym | **Subscription** |
| Health | Hospital, Drugs, Health insurance | Simple |
| Education | School fees, Books, Courses | Simple |
| Family & giving | Family support, Church / mosque, Donations, Gifts given | Simple |
| Personal | Clothing, Personal care, Entertainment | Simple |
| Finance | Bank charges, Loan interest, Insurance | Simple |
| Gig costs | Platform fees, Tools & equipment for gigs, Data for work | Simple (marked "work cost", deductible against gig income) |
| Not expenses | Savings / investment, Loan repayment (principal), Transfer out | Their own forms |

### C4. Rules
- **Every category has:** group, direction, scope (business / personal / both), account class, **form type**, and **tax treatment** (taxable or exempt for income; deductible, non-deductible or partly deductible with a % for expenses).
- **Users can add their own categories** inside a group. They inherit the group's form type and tax treatment.
- **Defaults depend on the business sector** chosen at onboarding: engineering and services get Workmanship, Materials for jobs and Jobs on by default. Retail gets Stock and POS.
- **Old categories map to the new ones** (e.g. "Utilities & Internet" → Utilities & services → Internet & data).

---

## D. What to build (in order)

1. **Line types on quotes and invoices** (Product, Material, Workmanship, Recharged cost, Pass-through), plus posting rules (pass-through goes to "money held for customers").
2. **Deposits:** record a customer deposit against a quote or invoice (liability), and apply it on invoicing or payment.
3. **Jobs:** an accepted quote creates a job. Purchases, expenses and payouts can be linked to a job. The job page shows invoiced, costs, profit and deposits.
4. **Two-level categories with form type and tax treatment**, plus seeds for business (by sector) and personal, and a migration from the current flat categories.
5. **Forms:** Subscription / recurring bill (with due reminders), Salary (pay slip), Payroll, Gig income, Contractor payout, Asset purchase.
6. **Reports:** job profit, "Who owes me / Who I owe", income by group, deductible expenses (tax readiness uses the tax treatment).
