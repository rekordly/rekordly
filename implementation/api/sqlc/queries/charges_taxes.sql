-- ==================== Charge presets ====================

-- name: ListChargePresets :many
SELECT * FROM charge_presets
WHERE workspace_id = $1
ORDER BY position ASC, id ASC
LIMIT 100;

-- name: GetChargePreset :one
SELECT * FROM charge_presets
WHERE workspace_id = $1 AND id = $2;

-- name: CreateChargePreset :one
INSERT INTO charge_presets (
    workspace_id, preset_key, name, kind, direction, flat_minor, percent_bps, cap_minor, tiers,
    min_amount_minor, add_vat, account_types, money_account_ids, exempt_purposes, category_key, is_active, position
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
)
ON CONFLICT (workspace_id, preset_key) WHERE preset_key IS NOT NULL DO NOTHING
RETURNING *;

-- name: UpdateChargePreset :one
UPDATE charge_presets
SET name = $3,
    kind = $4,
    direction = $5,
    flat_minor = $6,
    percent_bps = $7,
    cap_minor = $8,
    tiers = $9,
    min_amount_minor = $10,
    add_vat = $11,
    account_types = $12,
    money_account_ids = $13,
    exempt_purposes = $14,
    category_key = $15,
    is_active = $16,
    position = $17,
    updated_at = now()
WHERE workspace_id = $1 AND id = $2
RETURNING *;

-- ==================== Payment charges ====================

-- name: CreatePaymentCharge :one
INSERT INTO payment_charges (
    workspace_id, money_transaction_id, payment_id, money_account_id, charge_preset_id,
    label, category_key, amount_minor, vat_minor, currency, currency_exponent, ledger_entry_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
)
RETURNING *;

-- name: ListPaymentChargesByTransaction :many
SELECT * FROM payment_charges
WHERE workspace_id = $1 AND money_transaction_id = $2
ORDER BY id ASC;

-- ==================== Workspace taxes ====================

-- name: ListWorkspaceTaxes :many
SELECT * FROM tax_codes
WHERE workspace_id = $1
ORDER BY is_active DESC, position ASC, id ASC
LIMIT 100;

-- name: GetWorkspaceTax :one
SELECT * FROM tax_codes
WHERE workspace_id = $1 AND id = $2;

-- name: CreateWorkspaceTax :one
INSERT INTO tax_codes (
    workspace_id, code, name, tax_type, classification, rate_bps,
    amount_type, fixed_minor, applies_to, price_includes_tax, is_default, position
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
)
ON CONFLICT (workspace_id, code) DO NOTHING
RETURNING *;

-- name: UpdateWorkspaceTax :one
UPDATE tax_codes
SET name = $3,
    tax_type = $4,
    classification = $5,
    rate_bps = $6,
    amount_type = $7,
    fixed_minor = $8,
    applies_to = $9,
    price_includes_tax = $10,
    is_default = $11,
    is_active = $12,
    position = $13,
    updated_at = now()
WHERE workspace_id = $1 AND id = $2
RETURNING *;
