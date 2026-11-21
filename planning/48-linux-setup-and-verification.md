# Linux setup and verification (for any agent: Claude, Codex or Antigravity)

Written 21 Nov 2026. The project is moving to a Linux machine without Docker. A lot of code was written on Windows with **no way to compile or run it**:
- POS and returns
- payment charges and taxes
- quote sections, jobs and people
- assets, bills & subscriptions, budget plans and targets

Your job is to install the tools, get it building, fix what breaks, and report back.

Read `AGENT_RULES.md` first. **Local development is native on Linux now, not Docker Compose.** Where `AGENT_RULES.md` or older prompts say `docker run …`, run the same command natively.

---

## 1. Which branch has the complete project

| Branch | State |
|---|---|
| **`feat/product-variants-stock`** | **The complete project.** All work is merged here (last commit `d74769b` or later). **Use this branch.** |
| `master` | Behind: stops at `98540be` (storefront themes), 18+ commits behind `feat/product-variants-stock`. Merge `feat/product-variants-stock` into `master` only after section 6 passes. |

The owner **copies the `rekordly` folder from Windows to Linux**; nothing is pushed to GitHub. The copied folder is already on `feat/product-variants-stock`. Check it with `git branch --show-current` and `git log --oneline -1` (expect `d74769b` or later). Don't use `origin/…`: GitHub is behind.

### Every branch and where it lives on the Windows machine

All of these are already merged into `feat/product-variants-stock` unless the table says otherwise. They're for reference only; work on `feat/product-variants-stock`.

| Branch | Windows folder (git worktree) | Merged into feat? |
|---|---|---|
| **`feat/product-variants-stock`** | **`C:\Users\Emperor\Documents\Code\rekordly`** (the main folder: **copy this one**) | is the target |
| `codex/assets-bills-budgets` | no folder (branch only) | yes |
| `antigravity/quotes-jobs-people` | `C:\Users\Emperor\Documents\Code\rekordly-quotes-jobs-people` | yes |
| `claude/pos-and-returns-3d41c1` | `C:\Users\Emperor\Documents\Code\rekordly\.claude\worktrees\pos-and-returns-3d41c1` | yes |
| `claude/charges-taxes` | no folder (branch only) | yes |
| `codex/storefront-premium-themes` | `C:\Users\Emperor\.codex\worktrees\storefront-premium-themes\rekordly` | yes |
| `antigravity/checkout-fixes` | `C:\Users\Emperor\Documents\Code\rekordly-checkout-fixes` | yes |
| `antigravity/attach-file-fixes` | `C:\Users\Emperor\Documents\Code\rekordly-attach-fix` | yes |
| `antigravity/feature-map-frontend-03` | `C:\Users\Emperor\Documents\Code\rekordly-feature-map-fe` | yes |
| `antigravity/finance-backend-foundation` | `C:\Users\Emperor\Documents\Code\rekordly-finance-be` | yes |
| `antigravity/blueprint-07-inventory`, `feat/ui-redesign-and-products`, `feature/blueprint-08-procurement-controls` | no folder | yes |
| `antigravity/auth-fe-01-functional` | `C:\Users\Emperor\Documents\Code\rekordly-auth-fe-01-functional` | **no**, 2 old auth commits from 8 Nov, probably replaced by later auth work. Don't merge without asking. |
| `gemini/auth-frontend-heroui-v3` | `C:\Users\Emperor\Documents\Code\rekordly-auth-fe` | **no**, 2 old auth commits, same as above. |

On Linux you only need the copied `rekordly` folder. Every branch is inside its `.git`. The other folders in the table are separate git worktrees and don't need copying.

---

## 1b. After copying the folder from Windows (do this first)

The folder was copied as-is, so a few Windows leftovers need cleaning before anything else.

```bash
cd ~/path/to/rekordly          # wherever the folder was copied

# 1. Git: forget worktrees that pointed at Windows paths (C:/Users/…), and ignore permission-bit noise.
git worktree prune
git config core.fileMode false
git status --short             # expect only: ?? implementation/api/cmd/seed-emperor/
git branch --show-current      # feat/product-variants-stock
```

- **Line endings:** files are stored and checked out with plain LF (`core.autocrlf=false`), so there's nothing to convert. If `git status` still lists almost every file as modified, stop and tell the owner; don't commit that.
- **`node_modules` from Windows won't work on Linux.** It contains Windows-only native packages (SWC, esbuild, lightningcss). Delete it and reinstall:
  ```bash
  rm -rf implementation/web/node_modules implementation/web/.next
  cd implementation/web && npm ci
  ```
- **`.env.local` files** (`implementation/api/.env.local`, `implementation/web/.env.local`) came across with the copy. Keep them, but change `DATABASE_URL` to the native Postgres from section 2. Keep `DATA_ENCRYPTION_KEY` exactly as it is: secrets saved in a database are encrypted with it. The old database lived in a Windows Docker container and isn't copied, so you start with an empty database.
- **`implementation/api/cmd/seed-emperor/`** holds a personal email. It stays untracked: never commit it, and never show its contents.
- **Leftover Windows folders** (`.claude/worktrees/…`) may still be inside the copy. They're old worktrees, so ignore them and don't commit them. `git worktree prune` already detached them.

---

## 2. Install (Ubuntu/Debian; adjust for your distro)

| Tool | Version | Notes |
|---|---|---|
| Go | **1.22** (`go.mod` says `go 1.22`) | from go.dev/dl; put `/usr/local/go/bin` and `$(go env GOPATH)/bin` on `PATH` |
| sqlc | **exactly 1.31.1** | `go install github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1`. Other versions produce different code; the committed files claim 1.31.1. |
| PostgreSQL | **16** | `sudo apt install postgresql-16` (or the PGDG repo) |
| Node.js | 24.x (24.18 used on Windows) | from nodejs.org or nvm |

```bash
go version          # go1.22.x
sqlc version        # v1.31.1
psql --version      # 16.x
node --version      # v24.x
```

### Database

```bash
sudo -u postgres psql -c "CREATE ROLE rekordly LOGIN PASSWORD 'rekordly';"
sudo -u postgres psql -c "CREATE DATABASE rekordly OWNER rekordly;"
sudo -u postgres psql -c "CREATE DATABASE rekordly_test OWNER rekordly;"   # throwaway, for tests
```

### Environment

If `.env.local` files came across with the copy (section 1b), only update `DATABASE_URL` and the `localhost` addresses. Otherwise:

- **API:** copy `implementation/api/.env.local.example` to `implementation/api/.env.local`.
  - Set `DATABASE_URL=postgres://rekordly:rekordly@localhost:5432/rekordly?sslmode=disable`.
  - Set `JWT_SIGNING_SECRET` and `DATA_ENCRYPTION_KEY` to long random values, e.g. `openssl rand -hex 32`.
  - Set `PORT`, `PUBLIC_API_BASE_URL`, `FRONTEND_BASE_URL` and `CORS_ALLOWED_ORIGINS` for `localhost`.
  - Leave the Google, Cloudinary, AI, Paystack and Resend keys empty unless you're testing those features.
- **Web:** copy `implementation/web/.env.local.example` to `implementation/web/.env.local` and set `NEXT_PUBLIC_API_URL` to the API address.
- **Never commit** `.env.local` files, `implementation/api/cmd/seed-emperor/`, or any real key. Never print secrets in your report.

---

## 3. Regenerate sqlc (do this before building)

Many sqlc files were **written by hand** because sqlc couldn't run. Regenerate and look at the difference:

```bash
cd implementation/api
sqlc generate
git status --short internal/db
git diff --stat internal/db
```

- Small differences (spacing, field order, `Row` struct names) are expected. Keep the generated version.
- If sqlc **fails**, the SQL in `sqlc/queries/*.sql` or a migration is wrong. Fix the SQL, not the generated Go.
- If a generated name differs from what the hand-written code called (e.g. a `Row` type name or a param field), fix the **calling code** in `internal/finance`.

**Hand-written sqlc files:**

| Area | Query file → generated file |
|---|---|
| Workspace features | `workspace_modules.sql` → `workspace_modules.sql.go` |
| POS and returns | `finance_pos.sql` → `finance_pos.sql.go` |
| Charges and taxes | `charges_taxes.sql` → `charges_taxes.sql.go`; tax code column changes in `ledger_reports_close.sql.go` |
| Quote sections | `document_templates.sql.go`, plus changes in `finance_estimates.sql.go`, `finance_invoices_wallets.sql.go`, `finance_blueprints_completion.sql.go` |
| Jobs and people | `jobs.sql.go`, `people.sql.go` |
| Assets, bills and budgets | `assets.sql.go`, `recurring_bills.sql.go`, `budget_plans.sql.go`, `budget_plan_lines.sql.go`, `budget_dashboard.sql.go`, `targets.sql.go`, plus changes in `finance_budgets_tax.sql.go`, `personal_finance.sql.go` |
| Shared | `models.go` (new and changed structs from all of the above) |

---

## 4. Build, vet, migrate

```bash
cd implementation/api
gofmt -l ./internal ./cmd     # should print nothing; run gofmt -w on anything listed
go build ./...
go vet ./internal/...
```

Fix every compile error. **Expect some**: none of this round's Go code has ever been compiled.

**Migrations** run in filename order and are tracked by name in `schema_migrations`:

```bash
# Uses DATABASE_URL from api/.env.local
go run ./cmd/migrate
```

New this round, all unapplied anywhere yet:

| Migration | What it adds |
|---|---|
| `000078` | POS tills and sale returns |
| `000079` | Workspace features (modules) |
| `000080`–`000083` | Assets, bills and budgets (Codex) |
| `000090`–`000092` | Quote sections, jobs and people (Antigravity) |
| `000100` | Payment charges and taxes |
| `000101` | One combined list of allowed ledger entry kinds; must run last |

**Migrations only add.** If one fails on a clean database, it's safe to fix that file, because none of these have been applied anywhere. Say so in your report. Never edit a migration below `000078`.

---

## 5. Tests

### API

Run the tests against the throwaway `rekordly_test` database, **never the dev database**:

```bash
cd implementation/api
DATABASE_URL=postgres://rekordly:rekordly@localhost:5432/rekordly_test?sslmode=disable go run ./cmd/migrate
DATABASE_URL=postgres://rekordly:rekordly@localhost:5432/rekordly_test?sslmode=disable go test ./internal/...
```

Start with the new areas:

```bash
go test ./internal/finance/ -run 'Module|Pos|SaleReturn|Charge|Tax|DocumentSection|Job|People|Payroll|Contractor|Salary|Gig|Asset|Recurring|Subscription|Budget|Target' -count=1
```

Three tests were **already failing before this work**. Leave them, and mention them in your report if they still fail:
- `TestBlueprint12_CSVImport…`: it expects "voided" but gets "reversed"
- `TestBlueprint16_Settings…`: no rows
- `TestBP19_G0_…`: a fixtures file is missing

### Web

```bash
cd implementation/web
npm ci
npm run type-check
npm run lint
npm test        # 91 tests passed on Windows
npm run build   # catches Next.js build-only problems that type-check can't
```

---

## 6. Try it in the app (run the API and web, then click through)

```bash
cd implementation/api && go run ./cmd/api      # uses api/.env.local
cd implementation/web && npm run dev           # http://localhost:3000
```

Sign up, create a **business** space (choose "Shop or retail") and a **personal** space, then check each item:

| Area | Check |
|---|---|
| Features | Settings → Features shows switches. Turning one off hides it from the sidebar and from New record. |
| New record | Opens on "What happened?". Money tiles open the money form; the others open the right page. |
| Charges | Settings → Charges has the defaults. A ₦10,000 bank transfer out pre-fills transfer fee + VAT and ₦50 stamp duty. Editing or removing them changes what's saved. Voiding the record returns the charges. |
| Taxes | Settings → Taxes has VAT 7.5%, WHT 5%/10%, Exempt and Zero-rated. The VAT-registered switch saves. |
| POS | Open a till with a float, sell (cash with change, then a split payment), print the receipt, close with a count and check over/short. |
| Returns | On a paid sale, return one item as a refund. On an unpaid sale with a customer, choose "Credit customer" and check that only the paid part becomes credit and the rest reduces what's owed. |
| Quotes | Create a quote with sections and private costs, see the estimated profit, switch the customer view, share it, and check the public page shows no costs. Convert it to an invoice; customer-funded lines must not count as income. |
| Jobs | Start a job from an accepted quote, record a deposit, apply it to an invoice, link a cost, and check job profit. |
| People | Add staff and pay a pay run (check the totals), pay a helper with WHT, add a personal salary slip, and mark a gig paid. |
| Assets | Add an asset paid now, depreciate it, record rent, then sell it and check the gain or loss. |
| Bills | Add a monthly bill, pay it (it shows in Records), and skip the next one. |
| Budgets | Create a monthly plan with lines, check that spending shows, and add a business target. |

For each money action, the ledger (Reports → Ledger & chart) must show balanced entries.

---

## 7. Report back

Reply with:

1. The versions installed and anything you changed in setup.
2. **sqlc:** which generated files differed, and what you changed in calling code.
3. **Build:** each compile error and its fix, grouped by area.
4. **Migrations:** pass or fail, and any migration you had to fix.
5. **Tests:** pass and fail counts for the API and web, with the names of failures and what you fixed.
6. **App check:** each row of section 6 as works, broken (with the reason) or not checked.
7. **Commits:** small commits on `feat/product-variants-stock` (or a branch from it if the owner asks), e.g. `fix(build): …`. Don't push or merge into `master` unless the owner says so.

Problems you can't fix: describe them clearly with the error text and the file and line. Don't guess.
