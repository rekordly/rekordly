-- name: CreateRecurringBill :one
INSERT INTO recurring_bills (workspace_id, name, payee_name, party_id, category_id, amount_minor, currency, currency_exponent, amount_varies, frequency, interval_days, anchor_day, next_due_date, remind_days_before, default_money_account_id, end_date, notes, idempotency_key, created_by_user_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
RETURNING *;

-- name: GetRecurringBill :one
SELECT * FROM recurring_bills WHERE workspace_id = $1 AND id = $2;

-- name: LockRecurringBill :one
SELECT * FROM recurring_bills WHERE workspace_id = $1 AND id = $2 FOR UPDATE;

-- name: GetRecurringBillByKey :one
SELECT * FROM recurring_bills WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: UpdateRecurringBill :one
UPDATE recurring_bills
SET name = $1,
    payee_name = $2,
    party_id = $3,
    category_id = $4,
    amount_minor = $5,
    amount_varies = $6,
    frequency = $7,
    interval_days = $8,
    anchor_day = $9,
    next_due_date = $10,
    remind_days_before = $11,
    default_money_account_id = $12,
    status = $13,
    end_date = $14,
    notes = $15,
    version = version + 1, updated_at = now()
WHERE workspace_id = $16 AND id = $17 AND version = $18
RETURNING *;

-- name: AdvanceRecurringBill :one
UPDATE recurring_bills
SET next_due_date = $1, status = $2, version = version + 1, updated_at = now()
WHERE workspace_id = $3 AND id = $4
RETURNING *;

-- name: ListRecurringBills :many
SELECT b.* FROM recurring_bills b
WHERE b.workspace_id = sqlc.arg(workspace_id)
  AND (sqlc.narg('before_id')::bigint IS NULL OR
       (b.status <> 'active', b.next_due_date, b.id) >
       (SELECT c.status <> 'active', c.next_due_date, c.id
        FROM recurring_bills c WHERE c.workspace_id = b.workspace_id AND c.id = sqlc.narg('before_id')))
ORDER BY b.status <> 'active', b.next_due_date, b.id
LIMIT sqlc.arg(page_limit);

-- name: CreateRecurringBillPayment :one
INSERT INTO recurring_bill_payments (workspace_id, recurring_bill_id, due_date, paid_date, amount_minor, currency, currency_exponent, money_account_id, money_transaction_id, ledger_entry_id, status, idempotency_key, created_by_user_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
RETURNING *;

-- name: GetRecurringBillPaymentByKey :one
SELECT * FROM recurring_bill_payments WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListRecurringBillPayments :many
SELECT * FROM recurring_bill_payments
WHERE workspace_id = sqlc.arg(workspace_id) AND recurring_bill_id = sqlc.arg(recurring_bill_id)
  AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
ORDER BY id DESC LIMIT sqlc.arg('limit');

-- name: ListLastRecurringBillPayments :many
SELECT DISTINCT ON (recurring_bill_id) * FROM recurring_bill_payments
WHERE workspace_id = sqlc.arg(workspace_id) AND recurring_bill_id = ANY(sqlc.arg(bill_ids)::bigint[]) AND status = 'paid'
ORDER BY recurring_bill_id, due_date DESC;

-- name: SumRecurringBillPaid :one
SELECT COALESCE(SUM(p.amount_minor), 0)::bigint
FROM recurring_bill_payments p
JOIN money_transactions t ON t.workspace_id = p.workspace_id AND t.id = p.money_transaction_id
WHERE p.workspace_id = sqlc.arg(workspace_id) AND p.currency = sqlc.arg(currency) AND p.status = 'paid' AND t.status = 'posted'
  AND p.paid_date >= sqlc.arg(from_date)::date AND p.paid_date < sqlc.arg(to_date)::date;

-- name: ListRecurringBillForecast :many
SELECT date_trunc('month', day.date)::date AS month, SUM(b.amount_minor)::bigint AS amount_minor
FROM recurring_bills b
CROSS JOIN LATERAL generate_series(
    GREATEST(sqlc.arg(from_date)::date, b.next_due_date)::timestamp,
    LEAST(sqlc.arg(to_date)::date - 1, COALESCE(b.end_date, 'infinity'::date))::timestamp,
    '1 day'::interval
) AS day(date)
WHERE b.workspace_id = sqlc.arg(workspace_id) AND b.currency = sqlc.arg(currency) AND b.status = 'active'
  AND b.next_due_date < sqlc.arg(to_date)::date
  AND CASE b.frequency
      WHEN 'weekly' THEN (day.date::date - b.next_due_date) % 7 = 0
      WHEN 'custom_days' THEN (day.date::date - b.next_due_date) % b.interval_days = 0
      ELSE EXTRACT(DAY FROM day.date) =
           LEAST(b.anchor_day, EXTRACT(DAY FROM date_trunc('month', day.date) + INTERVAL '1 month - 1 day'))
        AND ((EXTRACT(YEAR FROM day.date)::int - EXTRACT(YEAR FROM b.next_due_date)::int) * 12
             + EXTRACT(MONTH FROM day.date)::int - EXTRACT(MONTH FROM b.next_due_date)::int)
          % CASE b.frequency WHEN 'quarterly' THEN 3 WHEN 'yearly' THEN 12 ELSE 1 END = 0
  END
GROUP BY 1 ORDER BY 1;

-- name: NotifyDueRecurringBills :exec
INSERT INTO notifications (
    workspace_id, user_id, category, template_key, template_version, severity,
    resource_type, resource_id, action_key, action_url, title, body, dedupe_key, metadata
)
SELECT b.workspace_id, sqlc.arg(user_id)::bigint, 'finance', 'recurring_bill_due', 'v1', 'info',
       'recurring_bill', b.id, 'open', '/subscriptions', 'Bill due',
       b.name || ' is due ' || to_char(b.next_due_date, 'DD Mon YYYY') || '.',
       'recurring-bill:' || b.workspace_id || ':' || b.id || ':' || to_char(b.next_due_date, 'YYYY-MM-DD'), '{}'::jsonb
FROM recurring_bills b
WHERE b.workspace_id = sqlc.arg(workspace_id) AND b.status = 'active'
  AND b.next_due_date <= sqlc.arg(today)::date + b.remind_days_before
  AND (b.end_date IS NULL OR b.next_due_date <= b.end_date)
ORDER BY b.next_due_date, b.id
ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND dedupe_key <> '' DO NOTHING;
