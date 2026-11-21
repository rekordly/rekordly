-- name: GroupBudgetSpending :many
SELECT COALESCE(e.category_id, 0)::bigint AS category_id, COALESCE(c.name, '')::text AS category_name, SUM(e.amount_minor)::bigint AS amount_minor
FROM budget_expense_postings e
LEFT JOIN categories c ON c.workspace_id = e.workspace_id AND c.id = e.category_id
WHERE e.workspace_id = sqlc.arg('workspace_id') AND e.currency = sqlc.arg('currency')
  AND e.entry_date BETWEEN sqlc.arg('from_date') AND sqlc.arg('to_date')
  AND (sqlc.narg('outlet_id')::bigint IS NULL OR e.outlet_id = sqlc.narg('outlet_id'))
GROUP BY e.category_id, c.name
ORDER BY e.category_id;

-- name: CreateBudgetPlan :one
INSERT INTO budgets (workspace_id, name, scope, period, amount_minor, currency, currency_exponent, start_date, end_date, is_active, notes, idempotency_key, created_by_user_id, status, income_goal_minor, alert_thresholds, copied_from_budget_id, timezone, repeat, carry_over, outlet_id)
VALUES (sqlc.arg('workspace_id'), sqlc.arg('name'), sqlc.arg('scope'), sqlc.arg('period'), sqlc.arg('amount_minor'), sqlc.arg('currency'), sqlc.arg('currency_exponent'), sqlc.arg('start_date'), sqlc.arg('end_date'), sqlc.arg('is_active'), sqlc.narg('notes'), sqlc.narg('idempotency_key'), sqlc.narg('created_by_user_id'), sqlc.arg('status'), sqlc.arg('income_goal_minor'), sqlc.arg('alert_thresholds'), sqlc.narg('copied_from_budget_id'), sqlc.arg('timezone'), sqlc.arg('repeat'), sqlc.arg('carry_over'), sqlc.narg('outlet_id'))
RETURNING *;

-- name: UpdateBudgetPlan :one
UPDATE budgets
SET name = sqlc.arg('name'),
    period = sqlc.arg('period'),
    amount_minor = sqlc.arg('amount_minor'),
    start_date = sqlc.arg('start_date'),
    end_date = sqlc.arg('end_date'),
    is_active = sqlc.arg('is_active'),
    notes = sqlc.narg('notes'),
    status = sqlc.arg('status'),
    repeat = sqlc.arg('repeat'),
    carry_over = sqlc.arg('carry_over'),
    outlet_id = sqlc.narg('outlet_id'),
    category_id = NULL, version = version + 1, updated_at = now()
WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id') AND version = sqlc.arg('version')
RETURNING *;

-- name: LockBudgetPlan :one
SELECT * FROM budgets WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id') FOR UPDATE;

-- name: ListBudgetPlans :many
SELECT * FROM budgets
WHERE workspace_id = sqlc.arg('workspace_id') AND status <> 'archived' AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
ORDER BY id DESC LIMIT sqlc.arg('page_limit');

-- name: ListBudgetsDueToRepeat :many
SELECT b.* FROM budgets b
WHERE b.workspace_id = sqlc.arg('workspace_id') AND b.status = 'active' AND b.is_active AND b.repeat <> 'none' AND b.end_date < sqlc.arg('today')
  AND NOT EXISTS (
      SELECT 1 FROM budgets child
      WHERE child.workspace_id = b.workspace_id AND child.copied_from_budget_id = b.id AND child.repeat <> 'none'
  )
ORDER BY b.end_date, b.id LIMIT 25;

-- name: CompleteBudgetPlan :exec
UPDATE budgets
SET is_active = false, status = 'completed', version = version + 1, updated_at = now()
WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id') AND status = 'active';

-- name: FindBudgetHint :one
WITH candidate AS (
    SELECT b.id AS budget_id, b.workspace_id, b.start_date, b.end_date, b.currency, b.alert_thresholds,
           l.id AS budget_line_id, l.category_id, l.is_everything_else, l.limit_minor
    FROM budgets b
    JOIN workspaces w ON w.id = b.workspace_id AND w.base_currency = b.currency
    JOIN budget_lines l ON l.workspace_id = b.workspace_id AND l.budget_id = b.id
    WHERE b.workspace_id = sqlc.arg('workspace_id') AND b.status = 'active' AND b.is_active AND b.outlet_id IS NULL
      AND sqlc.arg('today')::date BETWEEN b.start_date AND b.end_date
      AND (l.category_id = sqlc.narg('category_id')::bigint OR l.is_everything_else)
      AND (sqlc.narg('category_id')::bigint IS NULL OR EXISTS (
          SELECT 1 FROM categories supplied WHERE supplied.workspace_id = b.workspace_id AND supplied.id = sqlc.narg('category_id')
      ))
    ORDER BY (l.category_id IS NOT NULL) DESC, b.start_date DESC, b.id DESC
    LIMIT 1
)
SELECT c.budget_id, c.budget_line_id, COALESCE(cat.name, 'Everything else')::text AS line_name,
       c.limit_minor, COALESCE(spending.spent, 0)::bigint AS spent_minor, c.alert_thresholds
FROM candidate c
LEFT JOIN categories cat ON cat.workspace_id = c.workspace_id AND cat.id = c.category_id
CROSS JOIN LATERAL (
    SELECT SUM(e.amount_minor) AS spent
    FROM budget_expense_postings e
    WHERE e.workspace_id = c.workspace_id AND e.currency = c.currency
      AND e.entry_date BETWEEN c.start_date AND c.end_date
      AND (e.category_id = c.category_id OR (c.is_everything_else AND NOT EXISTS (
          SELECT 1 FROM budget_lines other
          WHERE other.workspace_id = c.workspace_id AND other.budget_id = c.budget_id AND other.category_id = e.category_id
      )))
) spending;

-- name: NotifyBudgetLineThreshold :exec
WITH new_alert AS (
    INSERT INTO budget_alert_events (workspace_id, budget_id, budget_line_id, threshold_percent,
        actual_minor, limit_minor, usage_basis_points, message)
    VALUES (sqlc.arg('workspace_id'), sqlc.arg('budget_id'), sqlc.narg('budget_line_id'), sqlc.arg('threshold_percent'), sqlc.arg('actual_minor'), sqlc.arg('limit_minor'), sqlc.arg('usage_basis_points'), sqlc.arg('message'))
    ON CONFLICT (workspace_id, budget_id, budget_line_id, threshold_percent)
        WHERE budget_line_id IS NOT NULL DO NOTHING
    RETURNING workspace_id, budget_id, budget_line_id, threshold_percent, message
)
INSERT INTO notifications (workspace_id, user_id, category, template_key, template_version,
    severity, resource_type, resource_id, action_key, action_url, title, body, dedupe_key)
SELECT a.workspace_id, w.owner_user_id, 'finance', 'budget_line_threshold', 'v1',
       'info', 'budget', a.budget_id, 'open', '/budgets', 'Budget alert', a.message,
       'budget-line:' || a.workspace_id || ':' || a.budget_id || ':' || a.budget_line_id || ':' || a.threshold_percent
FROM new_alert a JOIN workspaces w ON w.id = a.workspace_id
ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND dedupe_key <> '' DO NOTHING;
