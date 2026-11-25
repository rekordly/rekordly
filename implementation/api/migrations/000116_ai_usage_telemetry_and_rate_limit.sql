-- Track prompt cache-hit tokens and estimated provider USD cost (micro-USD) per LLM call,
-- and index recent per-user AI requests for fast per-minute spam rate-limiting.
ALTER TABLE ai_provider_usage_logs
    ADD COLUMN IF NOT EXISTS cached_tokens INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS estimated_cost_micro_usd BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ai_requests_workspace_user_created_idx
    ON ai_requests (workspace_id, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ai_provider_usage_logs_workspace_created_idx
    ON ai_provider_usage_logs (workspace_id, created_at DESC);
