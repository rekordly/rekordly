# Backend prompt: plans, billing periods, roles, seats and staff logins

Give this whole file to the backend AI. The frontend is already built and merged. It calls the endpoints below and shows the fields below. Your job is to make the API match, test it, and report back in the format at the end.

---

```txt
You are working in implementation/api (Go, Postgres, sqlc, migrations in implementation/api/migrations, newest is 000116). The web app in implementation/web already uses everything described here. Read these files first:
- implementation/web/src/components/features/settings/team-settings.tsx   (Members, Roles & access, invite drawer)
- implementation/web/src/components/features/billing/plans-compare-page.tsx (Pricing)
- implementation/web/src/components/features/billing/billing-overview-page.tsx (Plan & billing)
- implementation/web/src/lib/money.ts  (search "createWorkspaceRole" for the role/member client calls)
- implementation/web/src/lib/billing-plans.ts and src/types/billing.ts (plan fields and intervals)
- implementation/api/migrations/000052_blueprint_13_plans_billing_entitlements.sql and 000112_paystack_recurring_billing.sql
- implementation/api/internal/finance/blueprint13_handler.go (ListPlans), workspace_ops_handler.go (team), billing_entitlements_service.go

Rules: never commit .env* or implementation/api/cmd/seed-emperor/. Never print secrets. Run tests only against the rekordly_test database. Don't push. Commit messages end with the Co-Authored-By line used in this repo. Keep every existing subscription working.

PART 1. Plan catalogue: 5 tiers, 4 billing periods
1. New migration 000117_plan_tiers_and_periods.sql:
   - Allow billing_interval IN ('monthly','quarterly','half_yearly','yearly','once') on plan_versions.
   - Add columns: tier_code TEXT NOT NULL DEFAULT '', tier_rank INT NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', is_popular BOOLEAN NOT NULL DEFAULT false.
   - Backfill: free → tier free/rank 0; personal_plus_* → personal_plus/rank 10; business_monthly and business_yearly → business_starter/rank 20 (existing subscribers stay on them, renamed "Business Starter").
   - Insert new plan versions (version 1) for these tiers × periods. Prices are monthly × months × (1 − discount): quarterly 5%, half_yearly 10%, yearly 20%. PLACEHOLDER monthly prices (NGN, store in kobo); the owner will confirm:
       personal_plus      ₦1,500   → Q ₦4,275   · H ₦8,100    · Y ₦14,400
       business_starter   ₦5,000   → Q ₦14,250  · H ₦27,000   · Y ₦48,000
       business_growth    ₦12,000  → Q ₦34,200  · H ₦64,800   · Y ₦115,200   (is_popular = true)
       business_pro       ₦25,000  → Q ₦71,250  · H ₦135,000  · Y ₦240,000
     plan_code pattern: <tier>_<interval>, e.g. business_growth_half_yearly. Skip rows that already exist.
   - Entitlements: copy the business_monthly set for each business tier, then override:
       starter: business.staff.active.max 2, business.outlets.active.max 1, ai.draft.monthly 300, records.confirmed.monthly 25000
       growth:  staff 5, outlets 3, ai 1000, records 75000, business.custom_domain.active.max 1
       pro:     staff 15, outlets 10, ai 3000, records -1 (unlimited), business.owned.max 3, custom_domain 3
     Personal Plus periods copy personal_plus_monthly. Use -1 for "unlimited" everywhere and make every limit check treat -1 as no limit.
2. Paystack: every paid non-once plan needs a Paystack plan. Map intervals monthly→monthly, quarterly→quarterly, half_yearly→biannually, yearly→annually. Use the existing plan sync path; add a test that each new plan version gets mapped.
3. Subscription periods: paid_through_at after checkout or renewal = start + 1/3/6/12 months for monthly/quarterly/half_yearly/yearly. Fix every switch on billing_interval (renewal, proration or downgrade preview, webhook reconciliation).
4. GET /api/v1/billing/plans (ListPlans) must return, per plan:
   - limits: every integer/metered/config entitlement as a number (not just the 4 keys it returns today)
   - features: every boolean entitlement, e.g. {"business.inventory.enabled": true}
   - tier_code, tier_rank, description, is_popular
   Order by tier_rank, then price.

PART 2. Roles (custom roles with chosen access)
All under the workspace-scoped /api/v1/settings/team routes; require settings.manage (or members.manage where it already applies); write an audit entry for each change.
5. GET /api/v1/settings/team: each role adds description (string) and member_count (active members); each member adds email (primary verified login email, masked is fine for non-owners if your privacy rules require it) and staff_member_id (nullable).
6. POST /api/v1/settings/team/roles  body {name, description?, permissions: string[]} → {role}. Create a non-system role for this workspace; code = slug of name, unique per workspace. Reject unknown permission codes (use the backend permission catalogue; the web list is in web/src/lib/role-permissions.ts). Never allow "*".
7. PATCH /api/v1/settings/team/roles/:roleId  body {name?, description?} → {role}. System roles keep their name (422 with a clear message).
8. DELETE /api/v1/settings/team/roles/:roleId → 204. Only non-system roles with no active members and no pending invitations (409 otherwise).
9. PATCH /settings/team/roles/:roleId/permissions already exists; make it reject the owner role and unknown codes.

PART 3. Members and seats
10. PATCH /api/v1/settings/team/members/:memberId/role  body {role_id} → {member}. Not the owner. The role must belong to this workspace or be a system role. The member's next request sees the new permissions.
11. DELETE /api/v1/settings/team/members/:memberId → 204. Sets membership status 'removed'. Not the owner, and an owner can't remove themselves. Ends that user's access to this workspace right away (invalidate cached permissions). Their records stay. The payroll record (staff_members) is untouched.
12. Seats: business.staff.active.max counts active non-owner memberships plus pending invitations. Payroll staff never count. Enforce it when creating an invitation AND when accepting one (409 with code SEAT_LIMIT_REACHED and a message like "All 5 login seats are in use. Add seats or remove a member."). The addon_staff add-on adds 1 seat per unit. The usage endpoint (GET /api/v1/billing-subjects/:id/usage) must report this meter's consumed and limit (-1 = unlimited), because the Members page shows it.

PART 4. Staff ↔ login, and people who already use Rekordly
13. Migration: add staff_members.membership_id BIGINT NULL REFERENCES memberships(id) ON DELETE SET NULL, and invitations.staff_member_id BIGINT NULL REFERENCES staff_members(id) ON DELETE SET NULL.
14. POST /api/v1/workspaces/:id/invitations accepts optional staff_member_id (same workspace, active). When the invite is accepted, link staff_members.membership_id to the new membership. The staff detail page has a "Give app access" action that opens the invite drawer with the staff email.
15. Existing users: when the invited email already belongs to a Rekordly user (with their own personal and/or business workspaces), accepting adds one membership to this business and creates no new account. The user then has another workspace in their switcher. Their own workspaces are untouched and stay invisible to this business. Accepting requires being signed in as a user whose verified email matches the invite. Check the existing accept flow does this end to end and fix any gap.

PART 5. Roles are made by the business (update, 26 Nov 2026)
16. New businesses start with NO assignable roles: only the owner membership. Stop seeding or offering the built-in roles (admin, accountant, sales, cashier, …) for new invitations. The web app offers role templates client-side and calls POST /settings/team/roles to create the business's own role.
17. Existing members and pending invites keep their built-in role and keep working. GET /settings/team still returns those system roles, with member_count, so the app can show them.
18. POST /api/v1/workspaces/:id/invitations must accept a custom role's code (role_code = the slug from step 6). Reject role_code "owner".
19. Tests: a new business's team response has only the owner role; inviting with a freshly created custom role works; inviting with "owner" is rejected.
20. The Settings → Taxes page was removed from the web app (it wasn't used by any form). Leave the /api/v1/settings/taxes endpoints as they are.

TESTS (integration, rekordly_test only)
- Plans: ListPlans returns all 4 periods for each paid tier with correct prices, tier fields, limits and features; free is included; -1 means unlimited in limit checks.
- Checkout and renewal set paid_through_at correctly for quarterly and half_yearly; Paystack mapping exists for each new plan.
- Roles: create (bad code → 422, duplicate name → 409), rename (system → 422), delete (with members → 409, empty → 204), permissions update rejects owner and unknown codes; audit rows written.
- Members: change role (owner → 403/422), remove (owner/self → 422), removed member's next request is denied for that workspace.
- Seats: with limit 2, a third invite → 409 SEAT_LIMIT_REACHED; accepting when full → 409; removing a member frees a seat; owner and payroll staff don't count; addon_staff raises the limit.
- Staff link: invite with staff_member_id then accept → staff_members.membership_id set.
- Roles start empty: see PART 5 tests.
- Existing user: user A (own personal + business) accepts an invite from business B → A has 3 workspaces; A's own data isn't visible from B; wrong signed-in email → rejected.
Run: go test ./... (against rekordly_test), plus go vet. Then run the web checks from implementation/web: npx tsc --noEmit, npm test, npm run build. All must pass.

EXPECTED OUTPUT (reply in exactly this shape)
1. Summary: 3–5 lines on what changed.
2. Migrations: file names and one line each.
3. Endpoints: a table with method, path, request body, response, errors.
4. Plan catalogue: a table with tier × period → price (₦) and the key limits.
5. Tests: the commands you ran and their pass/fail counts (paste the final lines).
6. Manual check: steps you followed in the app (invite, accept as an existing user, seat limit, change role, remove, pricing periods) and what you saw.
7. Open questions: anything the owner must decide (for example final prices).
8. Commits: hashes and messages. Nothing pushed.
```
