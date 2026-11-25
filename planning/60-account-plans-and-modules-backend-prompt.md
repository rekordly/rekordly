# Backend prompt: one plan per account, modules unlocked by tier

The web app already shows this model (Pricing, Plan features, Settings → Features). Give the block below to the backend AI.

## The model (why)

- **One plan covers the whole account:** the owner's personal space and every business they own. Nobody buys "personal" and "business" separately. Staff working in someone else's business use that owner's plan.
- **Higher plans unlock more of the app**, not just bigger numbers. A hairdresser needs sales and invoices; a distributor needs stock, purchase orders and accounting. Each tier adds the modules the next kind of business needs.
- **Modest limits:** Free is genuinely useful for a one-person business; you upgrade when you take on stock, staff or a team process.

| | Free | Plus | Business (popular) | Pro |
|---|---|---|---|---|
| Monthly (NGN) | 0 | 3,000 | 8,000 | 20,000 |
| Records a month (whole account) | 100 | 1,500 | 5,000 | Unlimited |
| AI credits a month | 10 | 150 | 500 | 2,000 |
| Staff logins (owner free) | 0 | 1 | 3 | 10 |
| Businesses | 1 | 1 | 1 | 3 |
| Outlets per business | 1 | 1 | 2 | 10 |
| Storage | 100 MB | 2 GB | 10 GB | 50 GB |
| Personal: money, salary, gigs, bills | ✓ | ✓ | ✓ | ✓ |
| Personal: budgets, loans, investments, insights, advanced reports | — | ✓ | ✓ | ✓ |
| Business core: sales, invoices, receipts, customers, expenses, quotations | ✓ | ✓ | ✓ | ✓ |
| Jobs, contractors, budgets, bills & subscriptions, assets, CSV import | — | ✓ | ✓ | ✓ |
| POS, products & stock, purchases & bills, online store, payroll, wallets, automation | — | — | ✓ | ✓ |
| Purchase orders & approvals (procurement), accounting (ledger, period close), tax & VAT, custom domain (1) | — | — | — | ✓ |

Longer periods: quarterly −5%, 6 months −10%, yearly −20% (same as now). Add-ons: extra staff login ₦1,000/mo, extra outlet ₦1,500/mo, extra business ₦3,000/mo, extra custom domain ₦1,000/mo, 10 GB storage ₦1,000/mo, 100 AI credits ₦1,000 once. Prices are proposals for the owner to confirm.

---

```txt
You are working in implementation/api (Go, Postgres, sqlc; newest migration is 000118). Read first:
- planning/60-account-plans-and-modules-backend-prompt.md (this file: the table above is the spec)
- implementation/web/src/lib/plan-features.ts (exact entitlement keys the web reads)
- implementation/web/src/components/features/billing/plans-compare-page.tsx, billing-records-page.tsx (Plan features), components/features/settings/workspace-features-panel.tsx
- implementation/api/migrations/000117_plan_tiers_and_periods.sql, internal/auth/workspace_modules_policy.go, internal/finance/billing_entitlements_service.go, billing_checkout_webhooks_service.go, blueprint13_handler.go
Rules: never commit .env* or implementation/api/cmd/seed-emperor/; never print secrets; tests only against rekordly_test; don't push; commit messages end with the repo's Co-Authored-By line; keep every existing subscription working.

PART 1. Account-level billing subject
1. Allow billing_subjects.subject_type = 'account', owned by a user. Each user who owns any workspace gets exactly one account subject (create lazily; backfill in the migration).
2. Entitlements for ANY workspace resolve from the account subject of that workspace's owner (personal and business alike). Staff members never need their own plan.
3. GET /api/v1/workspaces/:id/billing-subject returns the owner's account subject (subject_type "account") and its subscription. Only the owner (or members with billing.view in a workspace they're in) can see it; checkout/cancel still need billing.manage_plan / billing.cancel_resume.
4. Pooled meters: records.confirmed.monthly and ai.draft.monthly count across all the owner's workspaces. business.staff.active.max counts active non-owner memberships + pending invites across the owner's businesses. business.outlets.active.max is per business. business.owned.max limits how many business workspaces the owner can create (block create with 409 PLAN_LIMIT_REACHED).

PART 2. New catalogue (migration 000119_account_plans_and_modules.sql)
5. New plan versions with subject_type 'account' and tier_code free / plus / business / pro (tier_rank 0/10/20/30), each in monthly, quarterly, half_yearly, yearly (free: monthly only), prices from the table with the same discounts. business tier is_popular = true. Short description per tier:
   free "For getting started." · plus "For freelancers and solo businesses." · business "For shops with stock and staff." · pro "For growing teams and branches."
6. Entitlements per tier from the table, with -1 = unlimited. Module entitlements are booleans named module.<key>.enabled for every module key in workspace_modules_policy.go (pos, store, stock, purchases, procurement, budgets, wallets, accounting, ai_capture, automation, jobs, payroll, contractors, assets, subscriptions, quotations, loans, investments, salary, gigs). ai_capture is on for every tier (credits limit usage). Also keep csv.import.enabled, business.tax_readiness.enabled, business.custom_domain.active.max, personal.insights.enabled, reports.personal.advanced, attachments.storage.bytes, history.interactive.months.
7. Mark every old plan version (personal_plus_*, business_*, business_starter_*, business_growth_*, business_pro_*) is_available = false. Map existing subscriptions to the new tier at their CURRENT price until next renewal (grandfather): personal_plus → plus, business_starter/business_monthly/business_yearly → business, business_growth → business, business_pro → pro, free → free. Merge an owner's several old subscriptions into one account subscription, keeping the highest tier and the latest paid_through_at; record what you merged in billing events.
8. New add-on plan versions (subject_type 'account') per the add-on list; the existing addon_staff/outlet/business/custom_domain/storage/ai_pack keep working for current buyers.
9. Paystack: sync new paid recurring plans with the existing SyncPaystackRecurringPlans (half_yearly → biannually).

PART 3. Modules follow the plan
10. GET /api/v1/settings/modules: each module adds "allowed": bool (from module.<key>.enabled on the owner's plan). A module that isn't allowed is always returned enabled = false, and PUT /settings/modules/:key with enabled=true returns 402/409 code PLAN_FEATURE_LOCKED with "Upgrade to use <label>.".
11. Route guards: API endpoints of a module that isn't allowed return 402 PLAN_FEATURE_LOCKED (reads of existing records still work: never block reading or exporting data the user already has).
12. Downgrades keep data: switching to a lower tier turns the locked modules off for new records only.

PART 4. API shape for the web
13. GET /api/v1/plans returns the new account plans (tier fields, description, is_popular, full limits and features as today) plus add-ons.
14. GET /api/v1/billing-subjects/:id/subscription features include every module.<key>.enabled entitlement.

TESTS (rekordly_test only)
- Catalogue: 4 tiers × periods, prices, popular flag, module booleans per tier exactly as the table.
- Account subject: personal and business workspaces of one owner resolve the same plan; a staff member in another owner's business sees that owner's plan.
- Pooled meters: records used in personal + business add up; seat count spans the owner's businesses; creating a 2nd business on Business tier → 409.
- Modules: on Free, PUT pos enabled → PLAN_FEATURE_LOCKED and POST to a POS endpoint → 402; existing POS sales still readable after a downgrade.
- Migration: an owner with personal_plus + business_growth ends with one account subscription on business, grandfathered price, latest paid_through_at.
Run go test ./... and go vet ./..., then in implementation/web: npx tsc --noEmit, npm test, npm run build.

REPORT (exactly this shape)
1. Summary · 2. Migrations · 3. Endpoints changed (method, path, change) · 4. Final catalogue table · 5. How existing subscribers were mapped · 6. Test commands + final pass lines · 7. Manual check in the app (Pricing shows 4 plans, Features shows locks, Plan features page) · 8. Open questions · 9. Commits (not pushed)
```
