-- Migration 000119: Account-level billing subjects, 4-tier account plans, module entitlements & grandfathering

-- 1. Allow 'account' subject_type on plan_versions and billing_subjects; make billing_subjects.workspace_id nullable for account subjects
ALTER TABLE plan_versions
    DROP CONSTRAINT IF EXISTS plan_versions_subject_check;

ALTER TABLE plan_versions
    ADD CONSTRAINT plan_versions_subject_check
    CHECK (subject_type IN ('personal', 'business', 'account'));

ALTER TABLE billing_subjects
    DROP CONSTRAINT IF EXISTS billing_subjects_type_check;

ALTER TABLE billing_subjects
    ADD CONSTRAINT billing_subjects_type_check
    CHECK (subject_type IN ('personal', 'business', 'account'));

ALTER TABLE billing_subjects
    ALTER COLUMN workspace_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS billing_subjects_account_owner_uidx
    ON billing_subjects (owner_user_id)
    WHERE subject_type = 'account';

-- Track grandfathered price on migrated subscriptions until next renewal
ALTER TABLE subscriptions
    ADD COLUMN IF NOT EXISTS grandfathered_price_minor BIGINT;

-- 2. Mark all legacy non-account plan versions & standard add-ons unavailable
--    (keep rows so existing references remain valid; keep storefront theme add-ons available)
UPDATE plan_versions
SET is_available = false
WHERE plan_code <> 'free'
  AND subject_type IN ('personal', 'business')
  AND addon_type NOT LIKE 'storefront_theme%';

-- 3. Update 'free' v1 to the unified account Free tier
UPDATE plan_versions
SET display_name = 'Free',
    subject_type = 'account',
    billing_interval = 'monthly',
    price_minor = 0,
    is_available = true,
    is_addon = false,
    tier_code = 'free',
    tier_rank = 0,
    description = 'For getting started.',
    is_popular = false,
    fair_use_metadata = '{"fair_use_records":100}'
WHERE plan_code = 'free' AND version = 1;

-- 4. Insert new account-level plan versions (4 tiers x 4 periods; quarterly -5%, half_yearly -10%, yearly -20%)
INSERT INTO plan_versions (
    plan_code, version, display_name, subject_type, billing_interval,
    currency, price_minor, is_available, is_addon, addon_type, fair_use_metadata,
    tier_code, tier_rank, description, is_popular
) VALUES
    -- Plus: 3,000/mo -> Q 8,550 · H 16,200 · Y 28,800
    ('plus_monthly', 1, 'Plus (Monthly)', 'account', 'monthly', 'NGN', 300000, true, false, '', '{"fair_use_records":1500}', 'plus', 10, 'For freelancers and solo businesses.', false),
    ('plus_quarterly', 1, 'Plus (Quarterly)', 'account', 'quarterly', 'NGN', 855000, true, false, '', '{"fair_use_records":1500}', 'plus', 10, 'For freelancers and solo businesses.', false),
    ('plus_half_yearly', 1, 'Plus (6 months)', 'account', 'half_yearly', 'NGN', 1620000, true, false, '', '{"fair_use_records":1500}', 'plus', 10, 'For freelancers and solo businesses.', false),
    ('plus_yearly', 1, 'Plus (Yearly)', 'account', 'yearly', 'NGN', 2880000, true, false, '', '{"fair_use_records":1500}', 'plus', 10, 'For freelancers and solo businesses.', false),

    -- Business (popular): 8,000/mo -> Q 22,800 · H 43,200 · Y 76,800
    ('account_business_monthly', 1, 'Business (Monthly)', 'account', 'monthly', 'NGN', 800000, true, false, '', '{"fair_use_records":5000}', 'business', 20, 'For shops with stock and staff.', true),
    ('account_business_quarterly', 1, 'Business (Quarterly)', 'account', 'quarterly', 'NGN', 2280000, true, false, '', '{"fair_use_records":5000}', 'business', 20, 'For shops with stock and staff.', true),
    ('account_business_half_yearly', 1, 'Business (6 months)', 'account', 'half_yearly', 'NGN', 4320000, true, false, '', '{"fair_use_records":5000}', 'business', 20, 'For shops with stock and staff.', true),
    ('account_business_yearly', 1, 'Business (Yearly)', 'account', 'yearly', 'NGN', 7680000, true, false, '', '{"fair_use_records":5000}', 'business', 20, 'For shops with stock and staff.', true),

    -- Pro: 20,000/mo -> Q 57,000 · H 108,000 · Y 192,000
    ('pro_monthly', 1, 'Pro (Monthly)', 'account', 'monthly', 'NGN', 2000000, true, false, '', '{"fair_use_records":-1}', 'pro', 30, 'For growing teams and branches.', false),
    ('pro_quarterly', 1, 'Pro (Quarterly)', 'account', 'quarterly', 'NGN', 5700000, true, false, '', '{"fair_use_records":-1}', 'pro', 30, 'For growing teams and branches.', false),
    ('pro_half_yearly', 1, 'Pro (6 months)', 'account', 'half_yearly', 'NGN', 10800000, true, false, '', '{"fair_use_records":-1}', 'pro', 30, 'For growing teams and branches.', false),
    ('pro_yearly', 1, 'Pro (Yearly)', 'account', 'yearly', 'NGN', 19200000, true, false, '', '{"fair_use_records":-1}', 'pro', 30, 'For growing teams and branches.', false),

    -- Account-level Add-ons
    ('account_addon_staff', 1, 'Extra Staff Login', 'account', 'monthly', 'NGN', 100000, true, true, 'extra_staff', '{}', 'addon', 100, 'Add one additional staff login seat across your businesses.', false),
    ('account_addon_outlet', 1, 'Extra Outlet', 'account', 'monthly', 'NGN', 150000, true, true, 'extra_outlet', '{}', 'addon', 101, 'Add one additional outlet per business.', false),
    ('account_addon_business', 1, 'Extra Business', 'account', 'monthly', 'NGN', 300000, true, true, 'additional_business', '{}', 'addon', 102, 'Add one additional business workspace to your account.', false),
    ('account_addon_custom_domain', 1, 'Extra Custom Domain', 'account', 'monthly', 'NGN', 100000, true, true, 'custom_domain', '{}', 'addon', 103, 'Connect an additional custom storefront domain.', false),
    ('account_addon_storage_pack', 1, '10 GB Storage', 'account', 'monthly', 'NGN', 100000, true, true, 'storage_pack', '{}', 'addon', 104, 'Add 10 GB of receipt and document storage.', false),
    ('account_addon_ai_pack', 1, '100 AI Credits', 'account', 'once', 'NGN', 100000, true, true, 'ai_credit_pack', '{}', 'addon', 105, 'One-time pack of 100 extra AI credits.', false)
ON CONFLICT (plan_code, version) DO NOTHING;

-- 5. Seed complete entitlements for all 4 account tiers (free, plus, business, pro) across all periods
WITH tier_plans AS (
    SELECT id, tier_code
    FROM plan_versions
    WHERE subject_type = 'account' AND is_addon = false AND version = 1
      AND tier_code IN ('free', 'plus', 'business', 'pro')
),
defs(tier_code, feature_key, grant_type, bool_val, int_val, text_val, period_model) AS (
    VALUES
        -- ═══ FREE ═══
        ('free', 'records.confirmed.monthly', 'metered', NULL, 100::bigint, NULL, 'calendar_month'),
        ('free', 'ai.draft.monthly', 'metered', NULL, 10::bigint, NULL, 'calendar_month'),
        ('free', 'ai.draft.pack_balance', 'metered', NULL, 0::bigint, NULL, 'stored_balance'),
        ('free', 'business.staff.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('free', 'business.accountant.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('free', 'business.owned.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('free', 'business.outlets.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('free', 'business.storefront.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('free', 'business.custom_domain.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('free', 'attachments.storage.bytes', 'integer', NULL, 104857600::bigint, NULL, 'storage_snapshot'),
        ('free', 'history.interactive.months', 'integer', NULL, 12::bigint, NULL, 'lifetime_active'),
        ('free', 'accounts.active.max', 'integer', NULL, 5::bigint, NULL, 'lifetime_active'),
        ('free', 'categories.custom.active.max', 'integer', NULL, 15::bigint, NULL, 'lifetime_active'),
        ('free', 'budgets.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('free', 'exports.full.cooldown_days', 'config', NULL, 30::bigint, NULL, 'rolling_window'),
        ('free', 'offline.mode', 'enum', NULL, NULL, 'read_only', 'lifetime_active'),
        -- Modules (Free: ai_capture, salary, gigs, quotations)
        ('free', 'module.ai_capture.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('free', 'module.salary.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('free', 'module.gigs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('free', 'module.quotations.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('free', 'module.budgets.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.loans.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.investments.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.jobs.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.contractors.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.assets.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.subscriptions.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.pos.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.store.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.stock.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.purchases.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.payroll.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.wallets.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.automation.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'module.accounting.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        -- Feature booleans
        ('free', 'csv.import.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.insights.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.alerts.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.mixed_split.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.loans.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.assets.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'personal.investments.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'reports.personal.advanced', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.inventory.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.storefront.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.ai_document_draft.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.reports.financial', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('free', 'business.tax_readiness.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),

        -- ═══ PLUS ═══
        ('plus', 'records.confirmed.monthly', 'metered', NULL, 1500::bigint, NULL, 'calendar_month'),
        ('plus', 'ai.draft.monthly', 'metered', NULL, 150::bigint, NULL, 'calendar_month'),
        ('plus', 'ai.draft.pack_balance', 'metered', NULL, 0::bigint, NULL, 'stored_balance'),
        ('plus', 'business.staff.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('plus', 'business.accountant.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('plus', 'business.owned.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('plus', 'business.outlets.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('plus', 'business.storefront.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('plus', 'business.custom_domain.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('plus', 'attachments.storage.bytes', 'integer', NULL, 2147483648::bigint, NULL, 'storage_snapshot'),
        ('plus', 'history.interactive.months', 'integer', NULL, 60::bigint, NULL, 'lifetime_active'),
        ('plus', 'accounts.active.max', 'integer', NULL, 25::bigint, NULL, 'lifetime_active'),
        ('plus', 'categories.custom.active.max', 'integer', NULL, 100::bigint, NULL, 'lifetime_active'),
        ('plus', 'budgets.active.max', 'integer', NULL, 25::bigint, NULL, 'lifetime_active'),
        ('plus', 'exports.full.cooldown_days', 'config', NULL, 1::bigint, NULL, 'rolling_window'),
        ('plus', 'offline.mode', 'enum', NULL, NULL, 'draft_sync', 'lifetime_active'),
        -- Modules (Plus adds budgets, loans, investments, jobs, contractors, assets, subscriptions)
        ('plus', 'module.ai_capture.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.salary.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.gigs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.quotations.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.budgets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.jobs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.contractors.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.subscriptions.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.pos.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.store.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.stock.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.purchases.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.payroll.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.wallets.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.automation.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'module.accounting.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        -- Feature booleans
        ('plus', 'csv.import.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.insights.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.alerts.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.mixed_split.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'personal.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'reports.personal.advanced', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.inventory.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.storefront.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.ai_document_draft.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.reports.financial', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('plus', 'business.tax_readiness.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),

        -- ═══ BUSINESS ═══
        ('business', 'records.confirmed.monthly', 'metered', NULL, 5000::bigint, NULL, 'calendar_month'),
        ('business', 'ai.draft.monthly', 'metered', NULL, 500::bigint, NULL, 'calendar_month'),
        ('business', 'ai.draft.pack_balance', 'metered', NULL, 0::bigint, NULL, 'stored_balance'),
        ('business', 'business.staff.active.max', 'integer', NULL, 3::bigint, NULL, 'lifetime_active'),
        ('business', 'business.accountant.active.max', 'integer', NULL, 2::bigint, NULL, 'lifetime_active'),
        ('business', 'business.owned.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('business', 'business.outlets.active.max', 'integer', NULL, 2::bigint, NULL, 'lifetime_active'),
        ('business', 'business.storefront.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('business', 'business.custom_domain.active.max', 'integer', NULL, 0::bigint, NULL, 'lifetime_active'),
        ('business', 'attachments.storage.bytes', 'integer', NULL, 10737418240::bigint, NULL, 'storage_snapshot'),
        ('business', 'history.interactive.months', 'integer', NULL, 120::bigint, NULL, 'lifetime_active'),
        ('business', 'accounts.active.max', 'integer', NULL, 50::bigint, NULL, 'lifetime_active'),
        ('business', 'categories.custom.active.max', 'integer', NULL, 200::bigint, NULL, 'lifetime_active'),
        ('business', 'budgets.active.max', 'integer', NULL, 50::bigint, NULL, 'lifetime_active'),
        ('business', 'exports.full.cooldown_days', 'config', NULL, 0::bigint, NULL, 'rolling_window'),
        ('business', 'offline.mode', 'enum', NULL, NULL, 'draft_sync', 'lifetime_active'),
        -- Modules (Business adds pos, store, stock, purchases, payroll, wallets, automation)
        ('business', 'module.ai_capture.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.salary.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.gigs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.quotations.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.budgets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.jobs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.contractors.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.subscriptions.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.pos.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.store.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.stock.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.purchases.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.payroll.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.wallets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.automation.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'module.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('business', 'module.accounting.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        -- Feature booleans
        ('business', 'csv.import.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.insights.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.alerts.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.mixed_split.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'personal.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'reports.personal.advanced', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'business.inventory.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'business.storefront.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'business.ai_document_draft.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('business', 'business.procurement.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('business', 'business.reports.financial', 'boolean', false, NULL, NULL, 'lifetime_active'),
        ('business', 'business.tax_readiness.enabled', 'boolean', false, NULL, NULL, 'lifetime_active'),

        -- ═══ PRO ═══
        ('pro', 'records.confirmed.monthly', 'metered', NULL, -1::bigint, NULL, 'calendar_month'),
        ('pro', 'ai.draft.monthly', 'metered', NULL, 2000::bigint, NULL, 'calendar_month'),
        ('pro', 'ai.draft.pack_balance', 'metered', NULL, 0::bigint, NULL, 'stored_balance'),
        ('pro', 'business.staff.active.max', 'integer', NULL, 10::bigint, NULL, 'lifetime_active'),
        ('pro', 'business.accountant.active.max', 'integer', NULL, 5::bigint, NULL, 'lifetime_active'),
        ('pro', 'business.owned.max', 'integer', NULL, 3::bigint, NULL, 'lifetime_active'),
        ('pro', 'business.outlets.active.max', 'integer', NULL, 10::bigint, NULL, 'lifetime_active'),
        ('pro', 'business.storefront.active.max', 'integer', NULL, 3::bigint, NULL, 'lifetime_active'),
        ('pro', 'business.custom_domain.active.max', 'integer', NULL, 1::bigint, NULL, 'lifetime_active'),
        ('pro', 'attachments.storage.bytes', 'integer', NULL, 53687091200::bigint, NULL, 'storage_snapshot'),
        ('pro', 'history.interactive.months', 'integer', NULL, -1::bigint, NULL, 'lifetime_active'),
        ('pro', 'accounts.active.max', 'integer', NULL, -1::bigint, NULL, 'lifetime_active'),
        ('pro', 'categories.custom.active.max', 'integer', NULL, -1::bigint, NULL, 'lifetime_active'),
        ('pro', 'budgets.active.max', 'integer', NULL, -1::bigint, NULL, 'lifetime_active'),
        ('pro', 'exports.full.cooldown_days', 'config', NULL, 0::bigint, NULL, 'rolling_window'),
        ('pro', 'offline.mode', 'enum', NULL, NULL, 'draft_sync', 'lifetime_active'),
        -- Modules (Pro unlocks all 20 including procurement & accounting)
        ('pro', 'module.ai_capture.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.salary.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.gigs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.quotations.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.budgets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.jobs.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.contractors.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.subscriptions.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.pos.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.store.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.stock.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.purchases.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.payroll.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.wallets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.automation.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.procurement.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'module.accounting.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        -- Feature booleans
        ('pro', 'csv.import.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.insights.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.alerts.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.mixed_split.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.loans.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.assets.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'personal.investments.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'reports.personal.advanced', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.inventory.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.storefront.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.ai_document_draft.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.procurement.enabled', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.reports.financial', 'boolean', true, NULL, NULL, 'lifetime_active'),
        ('pro', 'business.tax_readiness.enabled', 'boolean', true, NULL, NULL, 'lifetime_active')
)
INSERT INTO plan_entitlement_definitions (
    plan_version_id, feature_key, grant_type, bool_value, int_value, text_value, period_model
)
SELECT tp.id, d.feature_key, d.grant_type, d.bool_val, d.int_val, d.text_val, d.period_model
FROM defs d
JOIN tier_plans tp ON tp.tier_code = d.tier_code
ON CONFLICT (plan_version_id, feature_key) DO UPDATE
SET grant_type   = EXCLUDED.grant_type,
    bool_value   = EXCLUDED.bool_value,
    int_value    = EXCLUDED.int_value,
    text_value   = EXCLUDED.text_value,
    period_model = EXCLUDED.period_model;

-- 6. Backfill one 'account' billing subject per user who owns any workspace or legacy billing subject
INSERT INTO billing_subjects (subject_type, workspace_id, owner_user_id, billing_name, billing_email)
SELECT DISTINCT ON (u.id)
    'account',
    NULL,
    u.id,
    COALESCE(NULLIF(u.display_name, ''), 'Account'),
    COALESCE((
        SELECT ai.normalized_identifier
        FROM auth_identities ai
        WHERE ai.user_id = u.id AND ai.provider = 'email' AND ai.status = 'active'
        ORDER BY ai.id ASC
        LIMIT 1
    ), '')
FROM users u
WHERE EXISTS (SELECT 1 FROM workspaces w WHERE w.owner_user_id = u.id)
   OR EXISTS (SELECT 1 FROM billing_subjects bs WHERE bs.owner_user_id = u.id)
ORDER BY u.id
ON CONFLICT DO NOTHING;

-- 7. Merge each owner's legacy subscriptions into their single account subscription
--    Mapping: personal_plus -> plus; business_starter/monthly/yearly/growth -> business; business_pro -> pro; free -> free
--    Keep highest target tier, latest paid_through_at, and grandfather current price until next renewal.
DO $$
DECLARE
    acc RECORD;
    winner RECORD;
    max_paid TIMESTAMPTZ;
    target_pv_id BIGINT;
    target_interval TEXT;
    merged_codes TEXT[];
    merged_ids BIGINT[];
BEGIN
    FOR acc IN
        SELECT bs.id AS account_subject_id, bs.owner_user_id
        FROM billing_subjects bs
        WHERE bs.subject_type = 'account'
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.billing_subject_id = bs.id)
    LOOP
        -- Find all legacy subscriptions for this owner
        SELECT
            array_agg(pv.plan_code ORDER BY s.id),
            array_agg(bs.id ORDER BY s.id),
            MAX(s.paid_through_at)
        INTO merged_codes, merged_ids, max_paid
        FROM billing_subjects bs
        JOIN subscriptions s ON s.billing_subject_id = bs.id
        JOIN plan_versions pv ON pv.id = s.plan_version_id
        WHERE bs.owner_user_id = acc.owner_user_id
          AND bs.subject_type IN ('personal', 'business');

        IF merged_ids IS NULL OR array_length(merged_ids, 1) IS NULL THEN
            CONTINUE;
        END IF;

        -- Pick the highest-tier legacy subscription for this owner
        SELECT
            s.state,
            s.billing_interval,
            s.cancel_at_period_end,
            s.cancelled_at,
            s.provider_sub_ref,
            s.state_reason,
            s.last_event_at,
            pv.price_minor,
            pv.plan_code,
            CASE
                WHEN pv.tier_code = 'business_pro' OR pv.plan_code LIKE 'business_pro%' THEN 'pro'
                WHEN pv.tier_code IN ('business_growth', 'business_starter')
                  OR pv.plan_code LIKE 'business_%' THEN 'business'
                WHEN pv.tier_code = 'personal_plus' OR pv.plan_code LIKE 'personal_plus%' THEN 'plus'
                ELSE 'free'
            END AS target_tier,
            CASE
                WHEN pv.tier_code = 'business_pro' OR pv.plan_code LIKE 'business_pro%' THEN 30
                WHEN pv.tier_code IN ('business_growth', 'business_starter')
                  OR pv.plan_code LIKE 'business_%' THEN 20
                WHEN pv.tier_code = 'personal_plus' OR pv.plan_code LIKE 'personal_plus%' THEN 10
                ELSE 0
            END AS target_rank
        INTO winner
        FROM billing_subjects bs
        JOIN subscriptions s ON s.billing_subject_id = bs.id
        JOIN plan_versions pv ON pv.id = s.plan_version_id
        WHERE bs.owner_user_id = acc.owner_user_id
          AND bs.subject_type IN ('personal', 'business')
        ORDER BY target_rank DESC, s.paid_through_at DESC NULLS LAST, pv.price_minor DESC, s.id DESC
        LIMIT 1;

        target_interval := COALESCE(NULLIF(winner.billing_interval, ''), 'monthly');
        IF winner.target_tier = 'free' THEN
            target_interval := 'monthly';
        END IF;

        SELECT id INTO target_pv_id
        FROM plan_versions
        WHERE subject_type = 'account'
          AND is_addon = false
          AND version = 1
          AND tier_code = winner.target_tier
          AND billing_interval = target_interval
        LIMIT 1;

        IF target_pv_id IS NULL THEN
            SELECT id INTO target_pv_id
            FROM plan_versions
            WHERE subject_type = 'account'
              AND is_addon = false
              AND version = 1
              AND tier_code = winner.target_tier
            ORDER BY price_minor ASC
            LIMIT 1;
        END IF;

        IF target_pv_id IS NULL THEN
            SELECT id INTO target_pv_id FROM plan_versions WHERE plan_code = 'free' AND version = 1 LIMIT 1;
        END IF;

        INSERT INTO subscriptions (
            billing_subject_id, plan_version_id, state, billing_interval,
            paid_through_at, cancel_at_period_end, cancelled_at, provider_sub_ref,
            state_reason, last_event_at, grandfathered_price_minor
        ) VALUES (
            acc.account_subject_id,
            target_pv_id,
            winner.state,
            target_interval,
            max_paid,
            winner.cancel_at_period_end,
            winner.cancelled_at,
            winner.provider_sub_ref,
            CASE WHEN winner.state_reason = 'initial_workspace_grant' THEN 'initial_workspace_grant' ELSE 'account_migration_merged' END,
            winner.last_event_at,
            CASE WHEN winner.price_minor > 0 THEN winner.price_minor ELSE NULL END
        ) ON CONFLICT (billing_subject_id) DO NOTHING;

        -- Copy active add-ons from legacy subjects to the account subject
        INSERT INTO add_on_instances (
            billing_subject_id, addon_plan_version_id, quantity, is_recurring, state, effective_from, expires_at, idempotency_key
        )
        SELECT
            acc.account_subject_id, a.addon_plan_version_id, a.quantity, a.is_recurring, a.state, a.effective_from, a.expires_at,
            'migrated:' || a.id::text || ':' || a.idempotency_key
        FROM add_on_instances a
        WHERE a.billing_subject_id = ANY(merged_ids)
          AND a.state = 'active'
        ON CONFLICT (billing_subject_id, idempotency_key) DO NOTHING;

        -- Copy active entitlement overrides to the account subject
        INSERT INTO entitlement_overrides (
            billing_subject_id, feature_key, grant_source, grant_version, cohort,
            bool_value, int_value, text_value, priority, reason, issuer_user_id, audit_ref, effective_from, expires_at
        )
        SELECT
            acc.account_subject_id, eo.feature_key, eo.grant_source, eo.grant_version, eo.cohort,
            eo.bool_value, eo.int_value, eo.text_value, eo.priority, eo.reason, eo.issuer_user_id, eo.audit_ref, eo.effective_from, eo.expires_at
        FROM entitlement_overrides eo
        WHERE eo.billing_subject_id = ANY(merged_ids)
          AND (eo.expires_at IS NULL OR eo.expires_at > now());

        -- Record merge in audit_events (billing events trail)
        INSERT INTO audit_events (workspace_id, actor_user_id, event_type, subject_type, subject_id, metadata)
        VALUES (
            (SELECT id FROM workspaces WHERE owner_user_id = acc.owner_user_id ORDER BY id ASC LIMIT 1),
            acc.owner_user_id,
            'account_billing_migration_merged',
            'billing_subject',
            acc.account_subject_id::text,
            jsonb_build_object(
                'merged_legacy_subject_ids', merged_ids,
                'merged_legacy_plan_codes', merged_codes,
                'target_tier', winner.target_tier,
                'target_plan_version_id', target_pv_id,
                'grandfathered_price_minor', CASE WHEN winner.price_minor > 0 THEN winner.price_minor ELSE NULL END,
                'paid_through_at', max_paid
            )
        );
    END LOOP;
END $$;
