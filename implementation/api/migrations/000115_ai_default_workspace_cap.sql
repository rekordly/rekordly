-- The workspace ceiling is a safety cap. The effective plan still sets the
-- allowance. Preserve values that differ from the previous seeded default.
ALTER TABLE workspace_ai_quotas ALTER COLUMN monthly_credit_limit SET DEFAULT 300;
UPDATE workspace_ai_quotas SET monthly_credit_limit = 300 WHERE monthly_credit_limit = 100;
