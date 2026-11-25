ALTER TABLE workspace_ai_quotas ADD COLUMN period_start DATE;
UPDATE workspace_ai_quotas
SET period_start = date_trunc('month', updated_at AT TIME ZONE 'UTC')::date;
ALTER TABLE workspace_ai_quotas
    ALTER COLUMN period_start SET DEFAULT date_trunc('month', now() AT TIME ZONE 'UTC')::date,
    ALTER COLUMN period_start SET NOT NULL;
