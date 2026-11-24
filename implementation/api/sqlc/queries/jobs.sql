-- name: NextServiceJobNumber :one
INSERT INTO service_job_sequences (workspace_id, last_number)
VALUES ($1, 1)
ON CONFLICT (workspace_id) DO UPDATE
SET last_number = service_job_sequences.last_number + 1
RETURNING last_number;

-- name: CreateServiceJob :one
INSERT INTO service_jobs (
    workspace_id, job_number, title, customer_id, customer_name,
    status, start_date, due_date, notes, estimate_id,
    idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
) RETURNING *;

-- name: GetServiceJobByID :one
SELECT * FROM service_jobs
WHERE id = $1 AND workspace_id = $2;

-- name: GetServiceJobByIdempotency :one
SELECT * FROM service_jobs
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListServiceJobs :many
SELECT * FROM service_jobs
WHERE workspace_id = $1
  AND (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
  AND (sqlc.narg('customer_id')::bigint IS NULL OR customer_id = sqlc.narg('customer_id'))
  AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
  AND (sqlc.narg('search')::text IS NULL OR job_number ILIKE '%' || sqlc.narg('search')::text || '%' OR title ILIKE '%' || sqlc.narg('search')::text || '%' OR customer_name ILIKE '%' || sqlc.narg('search')::text || '%')
ORDER BY id DESC
LIMIT $2;

-- name: UpdateServiceJob :one
UPDATE service_jobs
SET title = $3,
    customer_id = $4,
    customer_name = $5,
    status = $6,
    completed_at = CASE WHEN $6 = 'completed' THEN COALESCE(completed_at, now()) ELSE NULL END,
    start_date = $7,
    due_date = $8,
    notes = $9,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetEstimateJobID :one
UPDATE estimates
SET job_id = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetInvoiceJobID :one
UPDATE invoices
SET job_id = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: ListInvoicesByJobID :many
SELECT * FROM invoices
WHERE workspace_id = $1 AND job_id = $2
ORDER BY issue_date DESC, id DESC;

-- name: CreateJobDeposit :one
INSERT INTO job_deposits (
    workspace_id, job_id, amount_minor, currency, currency_exponent,
    deposit_date, money_account_id, payment_id, ledger_entry_id,
    notes, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
) RETURNING *;

-- name: GetJobDepositByIDForUpdate :one
SELECT * FROM job_deposits
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetJobDepositByIdempotency :one
SELECT * FROM job_deposits
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListJobDepositsByJobID :many
SELECT * FROM job_deposits
WHERE workspace_id = $1 AND job_id = $2
ORDER BY deposit_date DESC, id DESC;

-- name: IncrementJobDepositApplied :one
UPDATE job_deposits
SET applied_minor = applied_minor + $3
WHERE id = $1 AND workspace_id = $2 AND applied_minor + $3 <= amount_minor
RETURNING *;

-- name: CreateJobCostLink :one
INSERT INTO job_cost_links (
    workspace_id, job_id, source_type, source_id, amount_minor, linked_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6
) RETURNING *;

-- name: ListJobCostLinksByJobID :many
SELECT * FROM job_cost_links
WHERE workspace_id = $1 AND job_id = $2
ORDER BY id DESC;

-- name: DeleteJobCostLink :execrows
DELETE FROM job_cost_links
WHERE id = $1 AND job_id = $2 AND workspace_id = $3;

-- name: GetJobCostLinkBySource :one
SELECT * FROM job_cost_links
WHERE workspace_id = $1 AND source_type = $2 AND source_id = $3;

-- name: ListJobCostCandidates :many
WITH job AS (
    SELECT j.id, j.workspace_id, j.customer_name FROM service_jobs j WHERE j.workspace_id = $1 AND j.id = $2
), costs AS (
    SELECT p.workspace_id, 'purchase'::text AS source_type, p.id AS source_id,
           COALESCE(NULLIF(p.reference, ''), p.supplier_name) AS label, p.purchase_date AS date,
           p.total_amount_minor AS amount, p.currency::text AS currency, p.currency_exponent::integer AS exponent
    FROM purchases p WHERE p.workspace_id = $1 AND p.status <> 'voided'
    UNION ALL
    SELECT m.workspace_id, 'money_transaction', m.id,
           COALESCE(NULLIF(m.purpose, ''), m.counterparty_name, 'Expense'), m.effective_date,
           m.amount_minor, m.currency::text, m.currency_exponent::integer
    FROM money_transactions m WHERE m.workspace_id = $1 AND m.direction = 'money_out' AND m.status = 'posted' AND NOT m.is_void
    UNION ALL
    SELECT c.workspace_id, 'contractor_payout', c.id, c.person_name || ' · ' || c.work_description,
           c.payout_date, c.gross_minor, c.currency::text, c.currency_exponent::integer
    FROM contractor_payouts c WHERE c.workspace_id = $1 AND c.status = 'paid' AND c.job_id IS NULL
    UNION ALL
    SELECT b.workspace_id, 'supplier_bill', b.id, b.supplier_invoice_number || COALESCE(' · ' || b.description, ''),
           b.bill_date, b.total_minor, b.currency::text, b.currency_exponent::integer
    FROM supplier_bills b WHERE b.workspace_id = $1 AND b.status NOT IN ('voided', 'reversed')
)
SELECT costs.source_type::text AS source_type, costs.source_id, costs.label::text AS label, costs.date,
       costs.amount::text AS amount_minor, costs.currency::text AS currency, costs.exponent::integer AS exponent
FROM job JOIN costs ON costs.workspace_id = job.workspace_id
WHERE NOT EXISTS (SELECT 1 FROM job_cost_links l WHERE l.workspace_id = costs.workspace_id
                  AND l.source_type = costs.source_type AND l.source_id = costs.source_id)
  AND costs.label ILIKE '%' || sqlc.arg('search')::text || '%'
  AND costs.source_type = sqlc.arg('kind')::text
ORDER BY (job.customer_name <> '' AND costs.label ILIKE '%' || job.customer_name || '%') DESC, costs.date DESC, costs.source_id DESC
LIMIT 50;

-- name: GetJobsSummary :one
WITH completed AS (
    SELECT j.id, j.workspace_id FROM service_jobs j
    WHERE j.workspace_id = $1 AND j.status = 'completed'
      AND j.completed_at >= date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'
), revenue AS (
    SELECT SUM(GREATEST(i.subtotal_minor - COALESCE((
        SELECT SUM(x.amount_minor) FROM invoice_items x
        WHERE x.workspace_id = i.workspace_id AND x.invoice_id = i.id AND x.section = 'customer_funded'
    ), 0), 0)) AS amount
    FROM completed j JOIN invoices i ON i.workspace_id = j.workspace_id AND i.job_id = j.id
    WHERE i.status NOT IN ('draft','voided') AND i.document_kind <> 'proforma'
), costs AS (
    SELECT SUM(l.amount_minor) AS amount FROM completed j
    JOIN posted_job_cost_links l ON l.workspace_id = j.workspace_id AND l.job_id = j.id
)
SELECT COUNT(*) FILTER (WHERE j.status IN ('open','in_progress','on_hold'))::bigint AS open_jobs,
       COUNT(*) FILTER (WHERE j.status IN ('open','in_progress','on_hold')
          AND j.due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date)::bigint AS past_due,
       (COALESCE((SELECT amount FROM revenue),0) - COALESCE((SELECT amount FROM costs),0))::text AS profit_minor,
       COALESCE((SELECT SUM(d.amount_minor - d.applied_minor) FROM job_deposits d WHERE d.workspace_id = $1),0)::text AS deposits_minor
FROM service_jobs j WHERE j.workspace_id = $1;

-- name: GetJobEstimateForUpdate :one
SELECT * FROM estimates WHERE workspace_id = $1 AND id = $2 FOR UPDATE;

-- name: GetPostedJobCostTotals :many
SELECT source_type, SUM(amount_minor)::bigint AS total_minor, COUNT(*)::integer AS count
FROM posted_job_cost_links
WHERE workspace_id = $1 AND job_id = $2
GROUP BY source_type ORDER BY source_type;
