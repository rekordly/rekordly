-- Charges on payments (bank fees, stamp duty, processor fees) and the
-- workspace's tax list. Plan: planning/44-money-modules-line-items-and-production.md §5 and §6.

-- Charge presets are suggestions only. The web works out the suggested
-- charges from them and fills the payment form; the API records only what the
-- form sends and never adds a charge on its own.
CREATE TABLE IF NOT EXISTS charge_presets (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    preset_key TEXT, -- set for Rekordly's defaults (transfer_fee, stamp_duty, card_fee, pos_terminal_fee)
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    kind TEXT NOT NULL CHECK (kind IN ('flat', 'percent', 'tiered')),
    direction TEXT NOT NULL CHECK (direction IN ('money_in', 'money_out', 'both')),
    flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (flat_minor >= 0),
    percent_bps INTEGER NOT NULL DEFAULT 0 CHECK (percent_bps >= 0 AND percent_bps <= 10000),
    cap_minor BIGINT CHECK (cap_minor IS NULL OR cap_minor >= 0),
    -- [{"up_to_minor": "500000", "amount_minor": "1000"}, {"up_to_minor": null, "amount_minor": "5000"}]
    tiers JSONB NOT NULL DEFAULT '[]'::jsonb,
    min_amount_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_amount_minor >= 0),
    add_vat BOOLEAN NOT NULL DEFAULT false,
    -- Empty means every kind of account.
    account_types TEXT[] NOT NULL DEFAULT '{}',
    money_account_ids BIGINT[] NOT NULL DEFAULT '{}',
    -- Purposes the preset skips (e.g. salary payments, own-account transfers).
    exempt_purposes TEXT[] NOT NULL DEFAULT '{}',
    category_key TEXT NOT NULL DEFAULT 'bank_charges'
        CHECK (category_key IN ('bank_charges', 'stamp_duty', 'processing_fees', 'pos_terminal_fees', 'other_charges')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS charge_presets_workspace_idx ON charge_presets (workspace_id, position, id);
CREATE UNIQUE INDEX IF NOT EXISTS charge_presets_workspace_key_uidx
    ON charge_presets (workspace_id, preset_key) WHERE preset_key IS NOT NULL;

-- Charges saved with a payment: only what the user kept on the form.
CREATE TABLE IF NOT EXISTS payment_charges (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    money_transaction_id BIGINT REFERENCES money_transactions(id) ON DELETE RESTRICT,
    payment_id BIGINT REFERENCES payments(id) ON DELETE RESTRICT,
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    charge_preset_id BIGINT REFERENCES charge_presets(id) ON DELETE SET NULL,
    label TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
    category_key TEXT NOT NULL
        CHECK (category_key IN ('bank_charges', 'stamp_duty', 'processing_fees', 'pos_terminal_fees', 'other_charges')),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0), -- includes vat_minor
    vat_minor BIGINT NOT NULL DEFAULT 0 CHECK (vat_minor >= 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    currency_exponent INTEGER NOT NULL DEFAULT 2 CHECK (currency_exponent BETWEEN 0 AND 4),
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (vat_minor <= amount_minor),
    CHECK (money_transaction_id IS NOT NULL OR payment_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS payment_charges_transaction_idx ON payment_charges (workspace_id, money_transaction_id) WHERE money_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_charges_payment_idx ON payment_charges (workspace_id, payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_charges_category_idx ON payment_charges (workspace_id, category_key, created_at DESC);

-- The tax list: percentage or fixed, for sales, purchases or both, included in
-- the price or added on top, and on by default for new lines.
ALTER TABLE tax_codes
    ADD COLUMN IF NOT EXISTS amount_type TEXT NOT NULL DEFAULT 'percent',
    ADD COLUMN IF NOT EXISTS fixed_minor BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS applies_to TEXT NOT NULL DEFAULT 'both',
    ADD COLUMN IF NOT EXISTS price_includes_tax BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE tax_codes DROP CONSTRAINT IF EXISTS tax_codes_amount_type_check;
ALTER TABLE tax_codes ADD CONSTRAINT tax_codes_amount_type_check CHECK (amount_type IN ('percent', 'fixed'));
ALTER TABLE tax_codes DROP CONSTRAINT IF EXISTS tax_codes_fixed_check;
ALTER TABLE tax_codes ADD CONSTRAINT tax_codes_fixed_check CHECK (fixed_minor >= 0);
ALTER TABLE tax_codes DROP CONSTRAINT IF EXISTS tax_codes_applies_to_check;
ALTER TABLE tax_codes ADD CONSTRAINT tax_codes_applies_to_check CHECK (applies_to IN ('sales', 'purchases', 'both'));
ALTER TABLE tax_codes DROP CONSTRAINT IF EXISTS tax_codes_type_check;
ALTER TABLE tax_codes ADD CONSTRAINT tax_codes_type_check CHECK (tax_type IN ('vat', 'wht', 'stamp_duty', 'levy', 'other'));

-- Ledger source for charges posted with a payment. The list is the one from
-- 000050 plus the POS branch's values (000078) plus payment_charge, so it is
-- safe whichever order the migrations run in.
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_entries_source_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_source_type_check
    CHECK (source_type IN (
        'money_transaction','sale','purchase','invoice_payment','deposit','wallet_payment',
        'reversal','adjustment','goods_receipt','supplier_bill','supplier_advance',
        'supplier_advance_application','inventory_opening','cogs_sale','inventory_adjustment',
        'inventory_transfer_variance','stock_count_variance','supplier_return','supplier_credit',
        'supplier_refund','inventory_transfer','supplier_bill_reversal','supplier_credit_application',
        'opening_balance','loan_origination','loan_repayment','loan_reversal',
        'investment_event','asset_event','owner_transfer','manual_journal','tax_payment',
        'sales_return','sales_return_stock','pos_till_variance',
        'payment_charge'
    ));
