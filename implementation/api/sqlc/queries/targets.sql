-- name: CreateTarget :one
INSERT INTO targets (workspace_id, name, metric, start_date, end_date, repeat, amount_minor, currency, currency_exponent, outlet_id, staff_user_id, status, idempotency_key, copied_from_target_id, created_by_user_id)
VALUES (sqlc.arg('workspace_id'), sqlc.arg('name'), sqlc.arg('metric'), sqlc.arg('start_date'), sqlc.arg('end_date'), sqlc.arg('repeat'), sqlc.arg('amount_minor'), sqlc.arg('currency'), sqlc.arg('currency_exponent'), sqlc.narg('outlet_id'), sqlc.narg('staff_user_id'), sqlc.arg('status'), sqlc.narg('idempotency_key'), sqlc.narg('copied_from_target_id'), sqlc.narg('created_by_user_id'))
RETURNING *;

-- name: GetTarget :one
SELECT * FROM targets WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id');

-- name: GetTargetByKey :one
SELECT * FROM targets WHERE workspace_id = sqlc.arg('workspace_id') AND idempotency_key = sqlc.narg('idempotency_key');

-- name: LockTarget :one
SELECT * FROM targets WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id') FOR UPDATE;

-- name: UpdateTarget :one
UPDATE targets
SET name = sqlc.arg('name'),
    metric = sqlc.arg('metric'),
    start_date = sqlc.arg('start_date'),
    end_date = sqlc.arg('end_date'),
    repeat = sqlc.arg('repeat'),
    amount_minor = sqlc.arg('amount_minor'),
    outlet_id = sqlc.narg('outlet_id'),
    staff_user_id = sqlc.narg('staff_user_id'),
    version = version + 1, updated_at = now()
WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id') AND version = sqlc.arg('version') AND status = 'active'
RETURNING *;

-- name: SetTargetStatus :one
UPDATE targets
SET status = sqlc.arg('status'), version = version + 1, updated_at = now()
WHERE workspace_id = sqlc.arg('workspace_id') AND id = sqlc.arg('id')
RETURNING *;

-- name: ListTargets :many
SELECT * FROM targets
WHERE workspace_id = sqlc.arg('workspace_id') AND status <> 'archived' AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
ORDER BY id DESC LIMIT sqlc.arg('page_limit');

-- name: ListTargetsDueToRepeat :many
SELECT t.* FROM targets t
WHERE t.workspace_id = sqlc.arg('workspace_id') AND t.status = 'active' AND t.repeat <> 'none' AND t.end_date < sqlc.arg('today')
  AND NOT EXISTS (
    SELECT 1 FROM targets child WHERE child.workspace_id = t.workspace_id AND child.copied_from_target_id = t.id
  )
ORDER BY t.end_date, t.id LIMIT 25;

-- name: ListTargetStaff :many
SELECT u.id AS user_id, COALESCE(NULLIF(u.display_name, ''), 'Team member')::text AS display_name
FROM (
    SELECT w.owner_user_id AS user_id
    FROM workspaces w
    WHERE w.id = sqlc.arg('workspace_id')
    UNION
    SELECT m.user_id
    FROM memberships m
    WHERE m.workspace_id = sqlc.arg('workspace_id') AND m.status = 'active'
) staff
JOIN users u ON u.id = staff.user_id
JOIN workspaces w ON w.id = sqlc.arg('workspace_id')
ORDER BY (u.id = w.owner_user_id) DESC, display_name, u.id
LIMIT 100;

-- name: IsTargetStaffMember :one
SELECT EXISTS (
    SELECT 1 FROM workspaces w WHERE w.id = sqlc.arg('workspace_id') AND (w.owner_user_id = sqlc.arg('user_id') OR EXISTS (
        SELECT 1 FROM memberships m WHERE m.workspace_id = w.id AND m.user_id = sqlc.arg('user_id') AND m.status = 'active'
    ))
);

-- name: CalculateTargetProgress :many
SELECT t.id,
    CASE t.metric
    WHEN 'new_customers' THEN (
        SELECT COUNT(*) FROM (
            SELECT DISTINCT ON (d.customer_id) d.customer_id, d.document_date, d.outlet_id, d.staff_user_id
            FROM target_commercial_documents d
            WHERE d.workspace_id = t.workspace_id AND d.customer_id IS NOT NULL AND d.counts_as_sale
              AND d.document_date <= LEAST(t.end_date, sqlc.arg('today')::date)
            ORDER BY d.customer_id, d.document_date, d.created_at, d.document_type, d.id
        ) first_purchase
        WHERE first_purchase.document_date >= t.start_date
          AND (t.outlet_id IS NULL OR t.outlet_id = first_purchase.outlet_id)
          AND (t.staff_user_id IS NULL OR t.staff_user_id = first_purchase.staff_user_id)
    )
    WHEN 'collections' THEN (
        SELECT COALESCE(SUM(allocated.amount_minor), 0)::bigint
        FROM payments p
        CROSS JOIN LATERAL (
            SELECT a.document_type, a.document_id, a.amount_minor
            FROM payment_allocations a
            WHERE a.workspace_id = p.workspace_id AND a.payment_id = p.id
            UNION ALL
            SELECT p.linked_record_type, p.linked_record_id, p.total_amount_minor
            WHERE p.linked_record_type IN ('sale', 'invoice') AND NOT EXISTS (
                SELECT 1 FROM payment_allocations a WHERE a.workspace_id = p.workspace_id AND a.payment_id = p.id
            )
        ) allocated
        JOIN target_commercial_documents d ON d.workspace_id = p.workspace_id
            AND d.document_type = allocated.document_type AND d.id = allocated.document_id AND d.currency = p.currency
        WHERE p.workspace_id = t.workspace_id AND p.direction = 'incoming' AND p.status = 'posted' AND p.currency = t.currency
          AND p.payment_date BETWEEN t.start_date AND LEAST(t.end_date, sqlc.arg('today')::date)
          AND (t.outlet_id IS NULL OR t.outlet_id = d.outlet_id)
          AND (t.staff_user_id IS NULL OR t.staff_user_id = COALESCE(d.staff_user_id, p.created_by_user_id))
    )
    WHEN 'net_profit' THEN (
        SELECT COALESCE(SUM(l.profit_minor), 0)::bigint
        FROM target_ledger_postings l
        WHERE l.workspace_id = t.workspace_id AND l.currency = t.currency
          AND l.entry_date BETWEEN t.start_date AND LEAST(t.end_date, sqlc.arg('today')::date)
          AND (t.outlet_id IS NULL OR t.outlet_id = l.outlet_id)
          AND (t.staff_user_id IS NULL OR t.staff_user_id = l.staff_user_id)
    )
    ELSE (
        SELECT COALESCE(SUM(d.total_amount_minor), 0)
        FROM target_commercial_documents d
        WHERE d.workspace_id = t.workspace_id AND d.currency = t.currency AND d.counts_as_sale
          AND d.document_date BETWEEN t.start_date AND LEAST(t.end_date, sqlc.arg('today')::date)
          AND (t.outlet_id IS NULL OR t.outlet_id = d.outlet_id)
          AND (t.staff_user_id IS NULL OR t.staff_user_id = d.staff_user_id)
    ) - CASE WHEN t.metric = 'gross_profit' THEN (
        SELECT COALESCE(SUM(l.cost_minor), 0)
        FROM target_ledger_postings l
        WHERE l.workspace_id = t.workspace_id AND l.currency = t.currency AND l.cost_minor <> 0
          AND l.entry_date BETWEEN t.start_date AND LEAST(t.end_date, sqlc.arg('today')::date)
          AND (t.outlet_id IS NULL OR t.outlet_id = l.outlet_id)
          AND (t.staff_user_id IS NULL OR t.staff_user_id = l.staff_user_id)
    ) ELSE 0 END
    END::bigint AS achieved_minor
FROM targets t
WHERE t.workspace_id = sqlc.arg('workspace_id') AND t.id = ANY(sqlc.arg('target_ids')::bigint[]);
