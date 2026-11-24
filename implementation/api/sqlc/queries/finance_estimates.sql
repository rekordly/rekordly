-- name: CreateEstimate :one
INSERT INTO estimates (
    workspace_id, estimate_number, customer_id, customer_name,
    issue_date, expiry_date, currency, currency_exponent,
    subtotal_minor, tax_amount_minor, total_amount_minor,
    status, notes, terms, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
) RETURNING *;

-- name: GetEstimateByID :one
SELECT * FROM estimates
WHERE id = $1 AND workspace_id = $2;

-- name: GetEstimateByIDForUpdate :one
SELECT * FROM estimates
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetEstimateByIdempotency :one
SELECT * FROM estimates
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: GetEstimateByNumber :one
SELECT * FROM estimates
WHERE workspace_id = $1 AND lower(estimate_number) = lower($2);

-- name: ListEstimates :many
SELECT estimates.* FROM estimates
WHERE estimates.workspace_id = $1
  AND (sqlc.narg('from_date')::date IS NULL OR estimates.issue_date >= sqlc.narg('from_date'))
  AND (sqlc.narg('to_date')::date IS NULL OR estimates.issue_date <= sqlc.narg('to_date'))
  AND (sqlc.narg('status')::text IS NULL OR EXISTS (
      SELECT 1 FROM customer_document_statuses ds
      WHERE ds.workspace_id = estimates.workspace_id AND ds.id = estimates.id AND ds.document_type = 'quote'
        AND (ds.display_status = sqlc.narg('status') OR sqlc.narg('status') = ANY(ds.status_tags)
             OR (sqlc.narg('status') IN ('voided', 'finalized', 'partially_paid') AND estimates.status = sqlc.narg('status')))
  ))
  AND (sqlc.narg('customer_id')::bigint IS NULL OR estimates.customer_id = sqlc.narg('customer_id'))
  AND (sqlc.narg('before_id')::bigint IS NULL OR estimates.id < sqlc.narg('before_id'))
  AND (sqlc.narg('search')::text IS NULL OR estimates.estimate_number ILIKE '%' || sqlc.narg('search')::text || '%' OR estimates.customer_name ILIKE '%' || sqlc.narg('search')::text || '%')
ORDER BY estimates.issue_date DESC, estimates.id DESC
LIMIT $2;

-- name: UpdateDraftEstimate :one
UPDATE estimates
SET customer_id = $3,
    customer_name = $4,
    issue_date = $5,
    expiry_date = $6,
    subtotal_minor = $7,
    tax_amount_minor = $8,
    total_amount_minor = $9,
    notes = $10,
    terms = $11,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'draft'
RETURNING *;

-- name: UpdateEstimateStatus :one
UPDATE estimates
SET status = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: MarkEstimateConverted :one
UPDATE estimates
SET status = 'converted',
    converted_invoice_id = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: CreateEstimateItem :one
INSERT INTO estimate_items (
    estimate_id, workspace_id, description, quantity,
    unit_price_minor, amount_minor
) VALUES (
    $1, $2, $3, $4, $5, $6
) RETURNING *;

-- name: ListEstimateItems :many
SELECT * FROM estimate_items
WHERE estimate_id = $1 AND workspace_id = $2
ORDER BY position ASC, id ASC;

-- name: DeleteEstimateItems :exec
DELETE FROM estimate_items
WHERE estimate_id = $1 AND workspace_id = $2;

-- name: SetEstimateCharges :one
UPDATE estimates
SET discount_minor = $3,
    delivery_fee_minor = $4,
    total_amount_minor = $5,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetEstimateItemDiscount :one
UPDATE estimate_items
SET discount_minor = $3,
    amount_minor = $4
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetEstimateSectionOptions :one
UPDATE estimates
SET use_sections = $3,
    customer_view = $4,
    deposit_type = $5,
    deposit_value = $6,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetEstimateItemMeta :one
UPDATE estimate_items
SET section = $3,
    cost_minor = $4,
    position = $5,
    product_id = $6,
    variant_id = $7
WHERE id = $1 AND workspace_id = $2
RETURNING *;
