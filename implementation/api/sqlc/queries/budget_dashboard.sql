-- name: ListDashboardBudgetLines :many
WITH active AS MATERIALIZED (
    SELECT b.id, b.workspace_id, b.name, b.start_date, b.end_date, b.currency, b.currency_exponent,
           b.outlet_id, b.category_id, b.amount_minor
    FROM budgets b WHERE b.workspace_id = sqlc.arg('workspace_id') AND b.status = 'active' AND b.is_active
      AND sqlc.arg('today')::date BETWEEN b.start_date AND b.end_date
), lines AS MATERIALIZED (
    SELECT b.id AS budget_id, l.id AS line_id, l.category_id, l.category_group, l.is_everything_else, l.limit_minor
    FROM active b JOIN budget_lines l ON l.workspace_id = b.workspace_id AND l.budget_id = b.id
    UNION ALL
    SELECT b.id, 0::bigint, b.category_id, NULL::text, b.category_id IS NULL, b.amount_minor
    FROM active b WHERE NOT EXISTS (
        SELECT 1 FROM budget_lines l WHERE l.workspace_id = b.workspace_id AND l.budget_id = b.id
    )
), spent AS (
    SELECT b.id AS budget_id, e.category_id, SUM(e.amount_minor) AS amount_minor
    FROM active b JOIN budget_expense_postings e ON e.workspace_id = b.workspace_id AND e.currency = b.currency
        AND e.entry_date BETWEEN b.start_date AND b.end_date
        AND (b.outlet_id IS NULL OR b.outlet_id = e.outlet_id)
    GROUP BY b.id, e.category_id
), line_totals AS (
    SELECT l.budget_id, l.line_id, l.category_id, l.category_group, l.limit_minor,
           COALESCE(SUM(s.amount_minor), 0)::bigint AS spent_minor
    FROM lines l
    LEFT JOIN spent s ON s.budget_id = l.budget_id AND (
        s.category_id = l.category_id OR (
            l.category_id IS NULL AND l.category_group IS NULL AND (
                NOT l.is_everything_else OR NOT EXISTS (
                    SELECT 1 FROM lines other WHERE other.budget_id = l.budget_id AND other.category_id = s.category_id
                )
            )
        )
    )
    GROUP BY l.budget_id, l.line_id, l.category_id, l.category_group, l.limit_minor
)
SELECT l.budget_id, l.line_id, COALESCE(c.name, l.category_group, 'Everything else')::text AS line_name,
       b.currency, b.currency_exponent, l.limit_minor, l.spent_minor,
       LEAST(9223372036854775807::numeric, GREATEST(-9223372036854775808::numeric,
           TRUNC(l.spent_minor::numeric * 10000 / l.limit_minor)))::bigint AS usage_basis_points
FROM line_totals l JOIN active b ON b.id = l.budget_id
LEFT JOIN categories c ON c.workspace_id = b.workspace_id AND c.id = l.category_id
ORDER BY usage_basis_points DESC, l.budget_id, l.line_id LIMIT 3;
