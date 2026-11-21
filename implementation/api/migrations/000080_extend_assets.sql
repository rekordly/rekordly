ALTER TABLE assets
    DROP CONSTRAINT assets_type_check,
    ADD CONSTRAINT assets_type_check CHECK (asset_type IN (
        'equipment_machinery', 'furniture_fittings', 'computers_phones',
        'vehicle', 'building', 'land', 'tools', 'property',
        'electronics_equipment', 'personal_item', 'other'
    )),
    ADD COLUMN useful_life_months INTEGER CHECK (useful_life_months > 0),
    ADD COLUMN residual_value_minor BIGINT NOT NULL DEFAULT 0 CHECK (residual_value_minor >= 0),
    ADD COLUMN depreciation_method TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN depreciation_start_date DATE,
    ADD COLUMN accumulated_depreciation_minor BIGINT NOT NULL DEFAULT 0 CHECK (accumulated_depreciation_minor >= 0),
    ADD COLUMN location_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
    ADD COLUMN serial_number TEXT,
    ADD COLUMN supplier_id BIGINT REFERENCES counterparties(id) ON DELETE RESTRICT,
    ADD COLUMN supplier_bill_id BIGINT REFERENCES supplier_bills(id) ON DELETE RESTRICT,
    ADD CONSTRAINT assets_depreciation_check CHECK (
        residual_value_minor <= acquisition_cost_minor
        AND accumulated_depreciation_minor <= acquisition_cost_minor - residual_value_minor
        AND (
            depreciation_method = 'none'
            OR (depreciation_method = 'straight_line' AND asset_type <> 'land'
                AND useful_life_months IS NOT NULL AND depreciation_start_date IS NOT NULL)
        )
    );

ALTER TABLE asset_events
    DROP CONSTRAINT asset_events_type_check,
    ADD CONSTRAINT asset_events_type_check CHECK (event_type IN (
        'acquisition', 'opening', 'disposal', 'reversal',
        'depreciation', 'rent_income', 'write_off', 'valuation_change'
    )),
    ADD COLUMN period_month DATE,
    ADD CONSTRAINT asset_events_period_month_check CHECK (
        (event_type = 'depreciation' AND period_month IS NOT NULL AND EXTRACT(DAY FROM period_month) = 1)
        OR (event_type <> 'depreciation' AND period_month IS NULL)
    );

CREATE UNIQUE INDEX asset_events_depreciation_period_uidx
    ON asset_events (workspace_id, asset_id, period_month)
    WHERE event_type = 'depreciation';

CREATE UNIQUE INDEX assets_supplier_bill_uidx
    ON assets (workspace_id, supplier_bill_id)
    WHERE supplier_bill_id IS NOT NULL;
