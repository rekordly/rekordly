-- Unified Workspace Delta Change Feed for SSE live push & offline catch-up sync

CREATE TABLE IF NOT EXISTS workspace_change_events (
    seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL,
    entity_id BIGINT NOT NULL DEFAULT 0,
    action TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workspace_change_events_ws_seq_idx
    ON workspace_change_events (workspace_id, seq ASC);

-- Enable queued offline sync commands on Business and Pro account plans.
UPDATE plan_entitlement_definitions pe
SET text_value = 'queued_commands'
FROM plan_versions pv
WHERE pe.plan_version_id = pv.id
  AND pv.subject_type = 'account'
  AND pv.tier_code IN ('business', 'pro')
  AND pe.feature_key = 'offline.mode';
