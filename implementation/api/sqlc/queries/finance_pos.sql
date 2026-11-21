-- name: CreatePosSession :one
INSERT INTO pos_sessions (
    workspace_id, outlet_id, cash_account_id, currency, currency_exponent, opened_by_user_id, opening_float_minor, note
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
) RETURNING *;

-- name: GetPosSession :one
SELECT * FROM pos_sessions
WHERE workspace_id = $1 AND id = $2;

-- name: GetPosSessionForUpdate :one
SELECT * FROM pos_sessions
WHERE workspace_id = $1 AND id = $2
FOR UPDATE;

-- name: GetCurrentPosSession :one
SELECT * FROM pos_sessions
WHERE workspace_id = @workspace_id
  AND opened_by_user_id = @user_id
  AND status = 'open'
  AND (sqlc.narg('outlet_id')::bigint IS NULL OR outlet_id = sqlc.narg('outlet_id')::bigint)
ORDER BY opened_at DESC, id DESC
LIMIT 1;

-- name: ClosePosSession :one
UPDATE pos_sessions
SET status = 'closed',
    closed_by_user_id = @closed_by_user_id,
    closed_at = now(),
    counted_cash_minor = @counted_cash_minor,
    expected_cash_minor = @expected_cash_minor,
    difference_minor = @difference_minor,
    note = COALESCE(sqlc.narg('note')::text, note),
    updated_at = now()
WHERE workspace_id = @workspace_id AND id = @id AND status = 'open'
RETURNING *;

-- name: GetFirstCashMoneyAccount :one
SELECT * FROM money_accounts
WHERE workspace_id = $1 AND account_type = 'cash' AND is_active = true AND archived_at IS NULL
ORDER BY display_order ASC, id ASC
LIMIT 1;

-- name: NextPosReceiptNumber :one
INSERT INTO pos_receipt_sequences (workspace_id, next_value)
VALUES ($1, 2)
ON CONFLICT (workspace_id) DO UPDATE SET next_value = pos_receipt_sequences.next_value + 1
RETURNING (next_value - 1)::bigint AS receipt_seq;

-- name: CreatePosSale :one
INSERT INTO pos_sales (
    workspace_id, sale_id, pos_session_id, cashier_user_id, receipt_number,
    subtotal_minor, line_discount_minor, order_discount_minor, total_minor,
    cash_tendered_minor, change_due_minor, idempotency_key
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
) RETURNING *;

-- name: GetPosSaleByIdempotency :one
SELECT * FROM pos_sales
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: GetPosSaleBySaleID :one
SELECT * FROM pos_sales
WHERE workspace_id = $1 AND sale_id = $2;

-- name: CreatePosSalePayment :one
INSERT INTO pos_sale_payments (
    workspace_id, pos_sale_id, pos_session_id, method, money_account_id, amount_minor
) VALUES (
    $1, $2, $3, $4, $5, $6
) RETURNING *;

-- name: ListPosSalePayments :many
SELECT p.id, p.method, p.money_account_id, p.amount_minor, a.name AS account_name
FROM pos_sale_payments p
JOIN money_accounts a ON a.id = p.money_account_id AND a.workspace_id = p.workspace_id
WHERE p.workspace_id = $1 AND p.pos_sale_id = $2
ORDER BY p.id;

-- name: GetPosReceipt :one
SELECT ps.id, ps.sale_id, ps.pos_session_id, ps.receipt_number,
       ps.subtotal_minor, ps.line_discount_minor, ps.order_discount_minor, ps.total_minor,
       ps.cash_tendered_minor, ps.change_due_minor, ps.created_at,
       s.customer_name, s.currency, s.currency_exponent, s.status AS sale_status,
       w.name AS business_name, w.address AS business_address, w.contact_phone AS business_phone,
       l.name AS outlet_name, l.address AS outlet_address, l.phone AS outlet_phone,
       COALESCE(u.display_name, '')::text AS cashier_name,
       COALESCE((
           SELECT ss.logo_url FROM storefront_settings ss
           WHERE ss.workspace_id = ps.workspace_id AND ss.logo_url IS NOT NULL AND ss.logo_url <> ''
           ORDER BY ss.storefront_id
           LIMIT 1
       ), '')::text AS logo_url
FROM pos_sales ps
JOIN sales s ON s.id = ps.sale_id AND s.workspace_id = ps.workspace_id
JOIN workspaces w ON w.id = ps.workspace_id
JOIN pos_sessions pss ON pss.id = ps.pos_session_id AND pss.workspace_id = ps.workspace_id
JOIN inventory_locations l ON l.id = pss.outlet_id AND l.workspace_id = ps.workspace_id
LEFT JOIN users u ON u.id = ps.cashier_user_id
WHERE ps.workspace_id = $1 AND ps.sale_id = $2;

-- name: GetPosSessionSalesSummary :one
SELECT COUNT(*)::bigint AS sales_count,
       COALESCE(SUM(total_minor), 0)::bigint AS total_minor,
       COALESCE(SUM(line_discount_minor + order_discount_minor), 0)::bigint AS discount_minor
FROM pos_sales
WHERE workspace_id = $1 AND pos_session_id = $2;

-- name: ListPosSessionPaymentTotals :many
SELECT method, COALESCE(SUM(amount_minor), 0)::bigint AS total_minor, COUNT(*)::bigint AS payment_count
FROM pos_sale_payments
WHERE workspace_id = $1 AND pos_session_id = $2
GROUP BY method
ORDER BY method;

-- name: ListPosSessionRefundTotals :many
SELECT method, COALESCE(SUM(amount_minor), 0)::bigint AS total_minor, COUNT(*)::bigint AS refund_count
FROM sales_return_refunds
WHERE workspace_id = $1 AND pos_session_id = $2
GROUP BY method
ORDER BY method;

-- name: ListPosCatalogueProducts :many
SELECT p.id, p.name, p.kind, p.unit_name, p.image_urls,
       COALESCE((
           SELECT array_agg(ci.collection_id ORDER BY ci.collection_id)
           FROM product_collection_items ci
           WHERE ci.workspace_id = p.workspace_id AND ci.product_id = p.id
       ), '{}')::bigint[] AS collection_ids
FROM products p
WHERE p.workspace_id = @workspace_id
  AND p.status = 'active'
  AND p.archived_at IS NULL
  AND (sqlc.narg('search')::text IS NULL
       OR p.name ILIKE '%' || sqlc.narg('search')::text || '%'
       OR EXISTS (
           SELECT 1 FROM product_variants sv
           WHERE sv.workspace_id = p.workspace_id AND sv.product_id = p.id AND sv.is_active AND sv.archived_at IS NULL
             AND (sv.sku ILIKE '%' || sqlc.narg('search')::text || '%' OR sv.barcode = sqlc.narg('search')::text)))
  AND (sqlc.narg('barcode')::text IS NULL OR EXISTS (
           SELECT 1 FROM product_variants bv
           WHERE bv.workspace_id = p.workspace_id AND bv.product_id = p.id AND bv.is_active AND bv.archived_at IS NULL
             AND (lower(bv.barcode) = lower(sqlc.narg('barcode')::text) OR lower(bv.sku) = lower(sqlc.narg('barcode')::text))))
  AND (sqlc.narg('collection_id')::bigint IS NULL OR EXISTS (
           SELECT 1 FROM product_collection_items fc
           WHERE fc.workspace_id = p.workspace_id AND fc.product_id = p.id AND fc.collection_id = sqlc.narg('collection_id')::bigint))
  AND (sqlc.narg('before_id')::bigint IS NULL OR p.id < sqlc.narg('before_id')::bigint)
ORDER BY p.id DESC
LIMIT @row_limit;

-- name: ListPosCatalogueVariants :many
SELECT v.id, v.product_id, v.name, v.sku, v.barcode, v.selling_price_minor, v.currency, v.currency_exponent,
       v.is_default, v.position,
       COALESCE(b.quantity_on_hand - b.reserved_quantity, 0)::numeric AS available_quantity
FROM product_variants v
LEFT JOIN inventory_balances b
       ON b.workspace_id = v.workspace_id AND b.product_id = v.product_id AND b.variant_id = v.id AND b.location_id = @location_id
WHERE v.workspace_id = @workspace_id
  AND v.product_id = ANY(@product_ids::bigint[])
  AND v.is_active = true
  AND v.archived_at IS NULL
ORDER BY v.product_id, v.position, v.id;

-- name: LockSaleForReturn :one
SELECT id FROM sales
WHERE workspace_id = $1 AND id = $2
FOR UPDATE;

-- name: GetSalesReturnByIdempotency :one
SELECT * FROM sales_returns
WHERE workspace_id = $1 AND idempotency_key = $2
ORDER BY id DESC
LIMIT 1;

-- name: CreateSalesReturnLine :one
INSERT INTO sales_return_lines (
    workspace_id, sales_return_id, sales_return_item_id, sale_id, sale_item_id, quantity, amount_minor, restocked
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
) RETURNING *;

-- name: ListReturnedQuantitiesBySale :many
SELECT l.sale_item_id,
       COALESCE(SUM(l.quantity), 0)::numeric AS returned_quantity,
       COALESCE(SUM(l.amount_minor), 0)::bigint AS returned_amount_minor
FROM sales_return_lines l
JOIN sales_returns r ON r.id = l.sales_return_id AND r.workspace_id = l.workspace_id
WHERE l.workspace_id = $1 AND l.sale_id = $2 AND r.status <> 'voided'
GROUP BY l.sale_item_id;

-- name: GetRefundedTotalBySale :one
SELECT COALESCE(SUM(f.amount_minor), 0)::bigint AS refunded_minor
FROM sales_return_refunds f
JOIN sales_returns r ON r.id = f.sales_return_id AND r.workspace_id = f.workspace_id
WHERE f.workspace_id = $1 AND f.sale_id = $2 AND r.status <> 'voided';

-- name: CreateSalesReturnRefund :one
INSERT INTO sales_return_refunds (
    workspace_id, sales_return_id, sale_id, payment_id, money_account_id, method, amount_minor, pos_session_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
) RETURNING *;

-- name: ListSaleReturns :many
SELECT r.id, r.return_number, r.return_date, r.total_amount_minor, r.reason, r.action_taken, r.status, r.created_at,
       COALESCE(f.amount_minor, 0)::bigint AS refunded_minor,
       COALESCE(f.method, '')::text AS refund_method,
       COALESCE(a.name, '')::text AS refund_account_name
FROM sales_returns r
LEFT JOIN sales_return_refunds f ON f.sales_return_id = r.id AND f.workspace_id = r.workspace_id
LEFT JOIN money_accounts a ON a.id = f.money_account_id AND a.workspace_id = r.workspace_id
WHERE r.workspace_id = $1 AND r.sale_id = $2
ORDER BY r.id DESC
LIMIT 50;

-- name: CreateSalesReturnSettlement :one
INSERT INTO sales_return_settlements (
    workspace_id, sales_return_id, sale_id, credit_minor, owed_reduction_minor
) VALUES (
    $1, $2, $3, $4, $5
)
RETURNING *;

-- name: GetSaleReturnSettlementTotals :one
SELECT COALESCE(SUM(st.credit_minor), 0)::bigint AS credit_minor,
       COALESCE(SUM(st.owed_reduction_minor), 0)::bigint AS owed_reduction_minor
FROM sales_return_settlements st
JOIN sales_returns r ON r.id = st.sales_return_id AND r.workspace_id = st.workspace_id
WHERE st.workspace_id = $1 AND st.sale_id = $2 AND r.status <> 'voided';
