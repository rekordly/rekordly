# What's next: V2 compared with the legacy app (21 Nov 2026)

Compared `rekordly/web`, the legacy Next.js + Prisma app, with V2 (`implementation/`) on `feat/product-variants-stock` at `98540be`, after the checkout, the corrections and the Studio/Market themes were merged.

## 1. What V2 already has

| Area | V2 today |
|---|---|
| Sales (in person) | `/sales/new`: customer, products with **variants**, **"Sold from" outlet**, payment now or later. **Stock leaves the chosen outlet**, overselling is blocked, and cost of goods is posted. |
| Invoices, quotes, sales returns | Invoices, **estimates (quotes) → invoice**, proformas, and **sales returns** (for a sale or an invoice) on the Invoices page. Voiding an invoice returns stock. |
| Purchases | Direct purchases (stock comes in at an outlet), procurement (requests → orders → receipts → bills → payments), supplier returns |
| Income / expenses | **Records → New record**: money in, money out, transfer, with category, customer/supplier, reference and receipt file. Plus "Type what happened" (AI capture) and CSV import. |
| Stock | Products with variants, stock per outlet and variant, add/remove/move/count, price changes |
| Online store | Templates (Essential, Studio, Market), checkout (virtual account, card, manual transfer, pay on delivery), pickup, Shipbubble, shopper order tracking |
| Money | Accounts, wallets, payments, loans, investments, assets, owner transfers, budgets, ledger, periods, tax readiness |

## 2. Gaps compared with the legacy app

| Legacy had | V2 status | Gap |
|---|---|---|
| **Production / recipes** (`ProductRecipe`, `RecipeIngredient`, `Production`, "check materials", "calculate costs") | **Missing** | No way to turn raw materials into finished goods: bakeries, food sellers, soap and cosmetics makers, fashion production. |
| **Purchase types**: stock restock, business expense, **asset purchase**, personal | Partial | A direct purchase is either stock or a categorised money-out. There's no "buy an asset" (laptop, generator) that creates a fixed asset, and no clear "personal, not business" option. |
| **Unpaid / part-paid other income** (e.g. a commission owed) and **unpaid expenses** with partial payments | Partial | Supplier bills cover unpaid supplier costs, but there's no simple **"money owed to me / I owe" for non-sale income and non-supplier expenses** (rent due, commission due). |
| **Tax fields on income/expense** (taxable %, deductible %) | Partial | Tax readiness exists, but records have no deductible / taxable share. |
| **Debtors, creditors and cash flow reports** | Missing as dedicated reports | There's no **"Who owes me" / "Who I owe"** aging list and no cash-flow report page. The dashboard only has a cash-flow card. |
| **Fixed assets, owner equity, business loans** | Present, but only in the personal / "all" navigation | **Business** navigation has no Loans, Assets or Owner money (capital in, drawings). |
| **Sales refunds on the sale page** | API supports returns for a sale | The Return button is only on the Invoices page, not on the **sale detail page**. |
| **POS** | In `TODO.md` | Not built. |

## 3. "Is sales linked to inventory and the physical store?"

**Yes, for recorded sales.** `/sales/new` sells from a chosen outlet, picks variants, moves stock, blocks overselling and posts cost of goods. Online orders become Sales too.

**What a physical shop still lacks is speed at the counter.** Recording a sale is a back-office form today. For a real shop:
1. **POS screen:** a product grid or search with **barcode scan**, quick variant pick, cart, payment (cash, transfer, card, split), change due, and a **receipt** (print, WhatsApp, email). Each sale is a Sale with `source = pos` at the till's outlet.
2. **Till sessions:** open with a cash float, close with a cash count and the difference, plus a daily summary.
3. **Return or exchange at the counter**, from the sale or receipt.
4. **Works offline** (queue sales, sync later). V2 already has an offline sync engine.
5. **Staff and permissions:** cashier versus manager (voids, discounts, refunds).

## 4. Suggested order

1. **POS + returns on the sale page** (counter sales are daily money for most users).
2. **Debtors, creditors and cash-flow reports** (small, high value, data already exists).
3. **Business navigation: Loans, Assets, Owner money**, plus **"Buy an asset"** as a purchase type.
4. **Unpaid other income and expenses** with part payments and tax shares.
5. **Production / recipes** (larger; for makers).
6. The checkout follow-ups listed in `planning/38` (phone/WhatsApp codes, Personal Rekordly upsell, courier cash on delivery).

## 5. Moving to Linux without Docker

Agents so far ran Go, sqlc, Postgres and tests through Docker. Without it, install natively:
- Go 1.22, sqlc 1.31.1
- PostgreSQL 16 (create the `rekordly` user and database, and set `DATABASE_URL`)
- Node for the web app

Then:
- **Migrations:** `go run ./cmd/migrate`
- **API:** `go run ./cmd/api`
- **Tests:** `DATABASE_URL=<throwaway db> go test ./internal/...`

`AGENT_RULES.md` says local development uses Docker Compose. Either update that rule for native Linux, or keep Docker Engine on Linux, which is lighter than Docker Desktop. Agent prompts should then say "run natively" instead of `docker run`.
