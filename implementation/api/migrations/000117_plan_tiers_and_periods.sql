-- Plan catalogue: 5 tiers (Free, Personal Plus, Business Starter, Business Growth, Business Pro)
-- across 4 billing periods (monthly, quarterly -5%, half_yearly -10%, yearly -20%).
-- Existing subscribers on free, personal_plus_*, business_monthly, and business_yearly stay on their rows.

ALTER TABLE plan_versions
    DROP CONSTRAINT IF EXISTS plan_versions_interval_check;

ALTER TABLE plan_versions
    ADD CONSTRAINT plan_versions_interval_check
        CHECK (billing_interval IN ('monthly', 'quarterly', 'half_yearly', 'yearly', 'once'));

ALTER TABLE plan_versions
    ADD COLUMN IF NOT EXISTS tier_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS tier_rank INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS is_popular BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing rows cleanly
UPDATE plan_versions
SET tier_code = 'free',
    tier_rank = 0,
    description = 'Core tracking for getting started.',
    is_popular = false
WHERE plan_code = 'free' AND version = 1;

UPDATE plan_versions
SET tier_code = 'personal_plus',
    tier_rank = 10,
    description = 'Full personal finance, loans, investments and AI.',
    is_popular = false
WHERE plan_code IN ('personal_plus_monthly', 'personal_plus_yearly') AND version = 1;

UPDATE plan_versions
SET price_minor = 1440000
WHERE plan_code = 'personal_plus_yearly' AND version = 1;

UPDATE plan_versions
SET display_name = 'Business Starter (Monthly)',
    tier_code = 'business_starter',
    tier_rank = 20,
    description = 'Everything a small team needs to run daily accounts.',
    is_popular = false
WHERE plan_code = 'business_monthly' AND version = 1;

UPDATE plan_versions
SET display_name = 'Business Starter (Yearly)',
    tier_code = 'business_starter',
    tier_rank = 20,
    price_minor = 4800000,
    description = 'Everything a small team needs to run daily accounts.',
    is_popular = false
WHERE plan_code = 'business_yearly' AND version = 1;

-- Seed new plan versions (NGN prices in kobo: quarterly -5%, half_yearly -10%, yearly -20%)
INSERT INTO plan_versions (
    plan_code, version, display_name, subject_type, billing_interval,
    currency, price_minor, is_addon, addon_type, fair_use_metadata,
    tier_code, tier_rank, description, is_popular
) VALUES
    -- Personal Plus (remaining periods)
    ('personal_plus_quarterly', 1, 'Personal Plus (Quarterly)', 'personal', 'quarterly', 'NGN', 427500, false, '', '{"fair_use_records":5000}', 'personal_plus', 10, 'Full personal finance, loans, investments and AI.', false),
    ('personal_plus_half_yearly', 1, 'Personal Plus (6 months)', 'personal', 'half_yearly', 'NGN', 810000, false, '', '{"fair_use_records":5000}', 'personal_plus', 10, 'Full personal finance, loans, investments and AI.', false),

    -- Business Starter (remaining periods; monthly/yearly are business_monthly & business_yearly)
    ('business_starter_quarterly', 1, 'Business Starter (Quarterly)', 'business', 'quarterly', 'NGN', 1425000, false, '', '{"fair_use_records":25000}', 'business_starter', 20, 'Everything a small team needs to run daily accounts.', false),
    ('business_starter_half_yearly', 1, 'Business Starter (6 months)', 'business', 'half_yearly', 'NGN', 2700000, false, '', '{"fair_use_records":25000}', 'business_starter', 20, 'Everything a small team needs to run daily accounts.', false),

    -- Business Growth (4 periods, popular)
    ('business_growth_monthly', 1, 'Business Growth (Monthly)', 'business', 'monthly', 'NGN', 1200000, false, '', '{"fair_use_records":75000}', 'business_growth', 30, 'Multi-outlet operations, more staff logins and higher AI limits.', true),
    ('business_growth_quarterly', 1, 'Business Growth (Quarterly)', 'business', 'quarterly', 'NGN', 3420000, false, '', '{"fair_use_records":75000}', 'business_growth', 30, 'Multi-outlet operations, more staff logins and higher AI limits.', true),
    ('business_growth_half_yearly', 1, 'Business Growth (6 months)', 'business', 'half_yearly', 'NGN', 6480000, false, '', '{"fair_use_records":75000}', 'business_growth', 30, 'Multi-outlet operations, more staff logins and higher AI limits.', true),
    ('business_growth_yearly', 1, 'Business Growth (Yearly)', 'business', 'yearly', 'NGN', 11520000, false, '', '{"fair_use_records":75000}', 'business_growth', 30, 'Multi-outlet operations, more staff logins and higher AI limits.', true),

    -- Business Pro (4 periods)
    ('business_pro_monthly', 1, 'Business Pro (Monthly)', 'business', 'monthly', 'NGN', 2500000, false, '', '{"fair_use_records":-1}', 'business_pro', 40, 'Unlimited records, multiple businesses and larger teams.', false),
    ('business_pro_quarterly', 1, 'Business Pro (Quarterly)', 'business', 'quarterly', 'NGN', 7125000, false, '', '{"fair_use_records":-1}', 'business_pro', 40, 'Unlimited records, multiple businesses and larger teams.', false),
    ('business_pro_half_yearly', 1, 'Business Pro (6 months)', 'business', 'half_yearly', 'NGN', 13500000, false, '', '{"fair_use_records":-1}', 'business_pro', 40, 'Unlimited records, multiple businesses and larger teams.', false),
    ('business_pro_yearly', 1, 'Business Pro (Yearly)', 'business', 'yearly', 'NGN', 24000000, false, '', '{"fair_use_records":-1}', 'business_pro', 40, 'Unlimited records, multiple businesses and larger teams.', false)
ON CONFLICT (plan_code, version) DO NOTHING;

-- Copy Personal Plus entitlements to quarterly & half_yearly
INSERT INTO plan_entitlement_definitions (plan_version_id, feature_key, grant_type, bool_value, int_value, text_value, period_model, definition_version)
SELECT target.id, src.feature_key, src.grant_type, src.bool_value, src.int_value, src.text_value, src.period_model, src.definition_version
FROM plan_versions target
JOIN plan_versions base ON base.plan_code = 'personal_plus_monthly' AND base.version = 1
JOIN plan_entitlement_definitions src ON src.plan_version_id = base.id
WHERE target.plan_code IN ('personal_plus_quarterly', 'personal_plus_half_yearly')
  AND target.version = 1
ON CONFLICT (plan_version_id, feature_key) DO NOTHING;

-- Copy Business Starter base entitlements from business_monthly to all new business plan versions
INSERT INTO plan_entitlement_definitions (plan_version_id, feature_key, grant_type, bool_value, int_value, text_value, period_model, definition_version)
SELECT target.id, src.feature_key, src.grant_type, src.bool_value, src.int_value, src.text_value, src.period_model, src.definition_version
FROM plan_versions target
JOIN plan_versions base ON base.plan_code = 'business_monthly' AND base.version = 1
JOIN plan_entitlement_definitions src ON src.plan_version_id = base.id
WHERE target.tier_code IN ('business_starter', 'business_growth', 'business_pro')
  AND target.version = 1
  AND target.id <> base.id
ON CONFLICT (plan_version_id, feature_key) DO NOTHING;

-- Apply Business Starter overrides across all 4 periods
UPDATE plan_entitlement_definitions ped
SET int_value = v.val
FROM plan_versions pv,
     (VALUES
        ('business.staff.active.max', 2::bigint),
        ('business.outlets.active.max', 1::bigint),
        ('ai.draft.monthly', 300::bigint),
        ('records.confirmed.monthly', 25000::bigint)
     ) AS v(feature_key, val)
WHERE ped.plan_version_id = pv.id
  AND pv.tier_code = 'business_starter'
  AND pv.version = 1
  AND ped.feature_key = v.feature_key;

-- Apply Business Growth overrides across all 4 periods
UPDATE plan_entitlement_definitions ped
SET int_value = v.val
FROM plan_versions pv,
     (VALUES
        ('business.staff.active.max', 5::bigint),
        ('business.outlets.active.max', 3::bigint),
        ('ai.draft.monthly', 1000::bigint),
        ('records.confirmed.monthly', 75000::bigint),
        ('business.custom_domain.active.max', 1::bigint)
     ) AS v(feature_key, val)
WHERE ped.plan_version_id = pv.id
  AND pv.tier_code = 'business_growth'
  AND pv.version = 1
  AND ped.feature_key = v.feature_key;

-- Apply Business Pro overrides across all 4 periods (-1 = unlimited)
UPDATE plan_entitlement_definitions ped
SET int_value = v.val
FROM plan_versions pv,
     (VALUES
        ('business.staff.active.max', 15::bigint),
        ('business.outlets.active.max', 10::bigint),
        ('ai.draft.monthly', 3000::bigint),
        ('records.confirmed.monthly', -1::bigint),
        ('business.owned.max', 3::bigint),
        ('business.custom_domain.active.max', 3::bigint)
     ) AS v(feature_key, val)
WHERE ped.plan_version_id = pv.id
  AND pv.tier_code = 'business_pro'
  AND pv.version = 1
  AND ped.feature_key = v.feature_key;
