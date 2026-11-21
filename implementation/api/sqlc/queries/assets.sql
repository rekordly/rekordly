-- name: SumAssetRent :one
SELECT COALESCE(SUM(amount_minor), 0)::bigint
FROM asset_events
WHERE workspace_id = $1 AND asset_id = $2 AND event_type = 'rent_income';

-- name: AddAssetDepreciation :exec
UPDATE assets
SET accumulated_depreciation_minor = accumulated_depreciation_minor + sqlc.arg(amount_minor)::bigint,
    version = version + 1,
    updated_at = now()
WHERE workspace_id = sqlc.arg(workspace_id) AND id = sqlc.arg(asset_id);

-- name: ListDepreciatingAssetIDs :many
SELECT id FROM assets
WHERE workspace_id = sqlc.arg(workspace_id)
  AND status = 'active' AND depreciation_method = 'straight_line'
  AND depreciation_start_date <= sqlc.arg(through_date)
  AND accumulated_depreciation_minor < acquisition_cost_minor - residual_value_minor
  AND (sqlc.narg('before_id')::bigint IS NULL OR id < sqlc.narg('before_id'))
ORDER BY id DESC
LIMIT 201;

-- name: SetAssetSetup :exec
UPDATE assets
SET useful_life_months = sqlc.narg('useful_life_months'),
    residual_value_minor = sqlc.arg('residual_value_minor'),
    depreciation_method = sqlc.arg('depreciation_method'),
    depreciation_start_date = sqlc.narg('depreciation_start_date'),
    location_id = sqlc.narg('location_id'),
    serial_number = sqlc.narg('serial_number'),
    supplier_id = sqlc.narg('supplier_id'),
    supplier_bill_id = sqlc.narg('supplier_bill_id')
WHERE workspace_id = sqlc.arg(workspace_id) AND id = sqlc.arg(asset_id);

-- name: GetAssetSupplierBillLedgerID :one
SELECT id FROM ledger_entries
WHERE workspace_id = $1 AND source_type = 'supplier_bill' AND source_id = $2
ORDER BY id DESC LIMIT 1;

-- name: SupplierBillHasAsset :one
SELECT EXISTS (
    SELECT 1 FROM assets WHERE workspace_id = $1 AND supplier_bill_id = $2
);

-- name: GetAssetListTotals :one
SELECT
    COALESCE(SUM(a.acquisition_cost_minor) FILTER (WHERE a.status = 'active'), 0)::bigint AS cost_minor,
    COALESCE(SUM(a.acquisition_cost_minor - a.accumulated_depreciation_minor)
        FILTER (WHERE a.status = 'active'), 0)::bigint AS book_value_minor,
    (SELECT COALESCE(SUM(e.amount_minor), 0)::bigint
     FROM asset_events e JOIN assets source ON source.id = e.asset_id AND source.workspace_id = e.workspace_id
     WHERE e.workspace_id = sqlc.arg(workspace_id) AND source.currency = sqlc.arg(currency) AND e.event_type = 'rent_income'
       AND e.effective_date BETWEEN sqlc.arg(from_date) AND sqlc.arg(to_date)) AS rent_this_year_minor
FROM assets a WHERE a.workspace_id = sqlc.arg(workspace_id) AND a.currency = sqlc.arg(currency);

-- name: ListAssetPageFacts :many
SELECT a.id, COALESCE(l.name, '')::text AS outlet_name,
       COALESCE(SUM(e.amount_minor), 0)::bigint AS rent_minor
FROM assets a
LEFT JOIN inventory_locations l ON l.workspace_id = a.workspace_id AND l.id = a.location_id
LEFT JOIN asset_events e ON e.workspace_id = a.workspace_id AND e.asset_id = a.id AND e.event_type = 'rent_income'
WHERE a.workspace_id = $1 AND a.id = ANY(sqlc.arg(asset_ids)::bigint[])
GROUP BY a.id, l.name;


-- name: GetAssetReceiptIDByPublicID :one
SELECT id FROM evidence_assets
WHERE workspace_id = $1 AND uploaded_by_user_id = $2
  AND storage_provider = 'cloudinary' AND status = 'verified' AND asset_id = $3;
