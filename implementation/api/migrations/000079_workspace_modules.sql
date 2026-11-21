-- Features (modules) switched on or off per workspace.
-- Rows hold only the owner's choices. A module with no row uses the default for
-- the workspace's kind and business type, worked out in code
-- (internal/finance/workspace_modules.go), so changing the business type later
-- moves every module the owner has not touched.

CREATE TABLE IF NOT EXISTS workspace_modules (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    module_key TEXT NOT NULL CHECK (module_key ~ '^[a-z][a-z0-9_]{1,47}$'),
    enabled BOOLEAN NOT NULL,
    updated_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, module_key)
);
