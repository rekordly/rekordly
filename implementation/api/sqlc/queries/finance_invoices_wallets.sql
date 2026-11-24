-- name: CreateInvoice :one
INSERT INTO invoices (
    workspace_id, customer_id, customer_name, invoice_number,
    issue_date, due_date, subtotal_minor, tax_amount_minor,
    total_amount_minor, paid_amount_minor, currency, currency_exponent,
    status, notes, terms, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
) RETURNING *;

-- name: GetInvoiceByID :one
SELECT * FROM invoices
WHERE id = $1 AND workspace_id = $2;

-- name: GetInvoiceByIDForUpdate :one
SELECT * FROM invoices
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetInvoiceByIdempotency :one
SELECT * FROM invoices
WHERE workspace_id = $1 AND idempotency_key = $2 AND status <> 'voided';

-- name: GetInvoiceByNumber :one
SELECT * FROM invoices
WHERE workspace_id = $1 AND lower(invoice_number) = lower($2);

-- name: ListInvoices :many
SELECT invoices.* FROM invoices
WHERE invoices.workspace_id = $1
  AND (sqlc.narg('from_date')::date IS NULL OR invoices.issue_date >= sqlc.narg('from_date'))
  AND (sqlc.narg('to_date')::date IS NULL OR invoices.issue_date <= sqlc.narg('to_date'))
  AND (sqlc.narg('status')::text IS NULL OR EXISTS (
      SELECT 1 FROM customer_document_statuses ds
      WHERE ds.workspace_id = invoices.workspace_id AND ds.id = invoices.id AND ds.document_type = 'invoice'
        AND (ds.display_status = sqlc.narg('status') OR sqlc.narg('status') = ANY(ds.status_tags)
             OR (sqlc.narg('status') IN ('voided', 'finalized', 'partially_paid') AND invoices.status = sqlc.narg('status')))
  ))
  AND (sqlc.narg('customer_id')::bigint IS NULL OR invoices.customer_id = sqlc.narg('customer_id'))
  AND (sqlc.narg('before_id')::bigint IS NULL OR invoices.id < sqlc.narg('before_id'))
  AND (sqlc.narg('search')::text IS NULL OR invoices.invoice_number ILIKE '%' || sqlc.narg('search')::text || '%' OR invoices.customer_name ILIKE '%' || sqlc.narg('search')::text || '%')
ORDER BY invoices.issue_date DESC, invoices.id DESC
LIMIT $2;

-- name: UpdateDraftInvoice :one
UPDATE invoices
SET customer_id = $3,
    customer_name = $4,
    issue_date = $5,
    due_date = $6,
    subtotal_minor = $7,
    tax_amount_minor = $8,
    total_amount_minor = $9,
    notes = $10,
    terms = $11,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'draft'
RETURNING *;

-- name: FinalizeInvoice :one
UPDATE invoices
SET status = 'finalized',
    finalized_at = now(),
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'draft'
RETURNING *;

-- name: UpdateInvoicePaidAmount :one
UPDATE invoices
SET paid_amount_minor = paid_amount_minor + $3,
    status = CASE
        WHEN paid_amount_minor + $3 >= total_amount_minor THEN 'paid'
        WHEN paid_amount_minor + $3 > 0 THEN 'partially_paid'
        ELSE status
    END,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: VoidInvoice :one
UPDATE invoices
SET status = 'voided',
    voided_at = now(),
    void_reason = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status <> 'voided'
RETURNING *;

-- name: CreateInvoiceItem :one
INSERT INTO invoice_items (
    invoice_id, workspace_id, description, quantity, unit_price_minor, amount_minor, product_id, variant_id
) VALUES (
    $1, $2, $3, $4, $5, $6, sqlc.narg('product_id'), sqlc.narg('variant_id')
) RETURNING *;

-- name: ListInvoiceItemsByInvoiceID :many
SELECT * FROM invoice_items
WHERE invoice_id = $1 AND workspace_id = $2
ORDER BY position ASC, id ASC;

-- name: DeleteInvoiceItemsByInvoiceID :execrows
DELETE FROM invoice_items
WHERE invoice_id = $1 AND workspace_id = $2;

-- name: GetOrCreateCustomerWallet :one
INSERT INTO customer_wallets (
    workspace_id, customer_id, currency, currency_exponent, balance_minor
) VALUES (
    $1, $2, $3, $4, 0
) ON CONFLICT (workspace_id, customer_id, currency)
DO UPDATE SET updated_at = now()
RETURNING *;

-- name: GetCustomerWallet :one
SELECT * FROM customer_wallets
WHERE workspace_id = $1 AND customer_id = $2 AND currency = $3;

-- name: UpdateCustomerWalletBalance :one
UPDATE customer_wallets
SET balance_minor = balance_minor + $4,
    updated_at = now()
WHERE workspace_id = $1 AND customer_id = $2 AND currency = $3
RETURNING *;

-- name: CreateWalletTransaction :one
INSERT INTO wallet_transactions (
    workspace_id, customer_id, transaction_type, amount_minor,
    balance_after_minor, money_account_id, invoice_id, notes, reference,
    idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
) RETURNING *;

-- name: ListWalletTransactions :many
SELECT * FROM wallet_transactions
WHERE workspace_id = $1 AND customer_id = $2
  AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
ORDER BY id DESC
LIMIT $3;

-- name: SetInvoiceCharges :one
UPDATE invoices
SET discount_minor = $3,
    delivery_fee_minor = $4,
    total_amount_minor = $5,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetInvoiceItemDiscount :one
UPDATE invoice_items
SET discount_minor = $3,
    amount_minor = $4
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetInvoiceSectionOptions :one
UPDATE invoices
SET use_sections = $3,
    customer_view = $4,
    deposit_type = $5,
    deposit_value = $6,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: SetInvoiceItemMeta :one
UPDATE invoice_items
SET section = $3,
    cost_minor = $4,
    position = $5
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: ListCustomerWallets :many
SELECT w.customer_id, cp.name AS customer_name, cp.phone AS customer_phone,
       w.currency, w.currency_exponent, w.balance_minor, w.updated_at
FROM customer_wallets w
JOIN counterparties cp ON cp.id = w.customer_id AND cp.workspace_id = w.workspace_id
WHERE w.workspace_id = $1
  AND (sqlc.narg('search')::text IS NULL OR cp.name ILIKE '%' || sqlc.narg('search')::text || '%')
ORDER BY w.balance_minor DESC, w.id DESC
LIMIT $2 OFFSET $3;

-- name: CustomerWalletTotals :many
SELECT w.currency, w.currency_exponent,
       COALESCE(SUM(w.balance_minor), 0)::bigint AS held_minor,
       COUNT(*) FILTER (WHERE w.balance_minor > 0)::bigint AS customers_with_balance,
       COALESCE((
           SELECT SUM(t.amount_minor) FROM wallet_transactions t
           WHERE t.workspace_id = w.workspace_id AND t.transaction_type = 'deposit'
             AND t.created_at >= date_trunc('month', now())
       ), 0)::bigint AS deposits_this_month_minor,
       COALESCE((
           SELECT SUM(t.amount_minor) FROM wallet_transactions t
           WHERE t.workspace_id = w.workspace_id AND t.transaction_type = 'invoice_payment'
             AND t.created_at >= date_trunc('month', now())
       ), 0)::bigint AS used_this_month_minor
FROM customer_wallets w
WHERE w.workspace_id = $1
GROUP BY w.workspace_id, w.currency, w.currency_exponent
ORDER BY w.currency;
