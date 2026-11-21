-- name: ListWorkspaceModuleSettings :many
SELECT * FROM workspace_modules
WHERE workspace_id = $1
ORDER BY module_key;

-- name: UpsertWorkspaceModuleSetting :one
INSERT INTO workspace_modules (workspace_id, module_key, enabled, updated_by_user_id)
VALUES ($1, $2, $3, $4)
ON CONFLICT (workspace_id, module_key) DO UPDATE
SET enabled = EXCLUDED.enabled,
    updated_by_user_id = EXCLUDED.updated_by_user_id,
    updated_at = now()
RETURNING *;

-- name: DeleteWorkspaceModuleSetting :exec
DELETE FROM workspace_modules
WHERE workspace_id = $1 AND module_key = $2;
