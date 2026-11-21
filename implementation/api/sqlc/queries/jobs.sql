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
