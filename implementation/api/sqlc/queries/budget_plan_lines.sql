-- name: UpdateBudgetLineLimit :one
UPDATE budget_lines SET limit_minor = sqlc.arg('limit_minor'), base_limit_minor = sqlc.narg('base_limit_minor'), version = version + 1, updated_at = now()
WHERE workspace_id = sqlc.arg('workspace_id') AND budget_id = sqlc.arg('budget_id') AND id = sqlc.arg('id')
RETURNING *;

-- name: DeleteBudgetPlanLine :exec
DELETE FROM budget_lines WHERE workspace_id = sqlc.arg('workspace_id') AND budget_id = sqlc.arg('budget_id') AND id = sqlc.arg('id');
