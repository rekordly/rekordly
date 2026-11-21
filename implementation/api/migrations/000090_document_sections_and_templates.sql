-- Migration 000090: Quote and invoice sections, private costs, customer view, deposit requests, and document templates

-- 1. Estimate items: section, private cost, ordering, and optional catalogue links
ALTER TABLE estimate_items
    ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT 'items'
        CONSTRAINT estimate_items_section_check CHECK (section IN ('items', 'materials', 'workmanship', 'other_costs', 'customer_funded')),
    ADD COLUMN IF NOT EXISTS cost_minor BIGINT
        CONSTRAINT estimate_items_cost_minor_check CHECK (cost_minor IS NULL OR cost_minor >= 0),
    ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_estimate_items_ws_est_pos
    ON estimate_items (workspace_id, estimate_id, position ASC, id ASC);

-- 2. Invoice items: section, private cost, ordering (product_id and variant_id already exist from 000059)
ALTER TABLE invoice_items
    ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT 'items'
        CONSTRAINT invoice_items_section_check CHECK (section IN ('items', 'materials', 'workmanship', 'other_costs', 'customer_funded')),
    ADD COLUMN IF NOT EXISTS cost_minor BIGINT
        CONSTRAINT invoice_items_cost_minor_check CHECK (cost_minor IS NULL OR cost_minor >= 0),
    ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_invoice_items_ws_inv_pos
    ON invoice_items (workspace_id, invoice_id, position ASC, id ASC);

-- 3. Estimates header: sections toggle, customer view mode, deposit request
ALTER TABLE estimates
    ADD COLUMN IF NOT EXISTS use_sections BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS customer_view TEXT NOT NULL DEFAULT 'full'
        CONSTRAINT estimates_customer_view_check CHECK (customer_view IN ('full', 'section_totals', 'total_only')),
    ADD COLUMN IF NOT EXISTS deposit_type TEXT
        CONSTRAINT estimates_deposit_type_check CHECK (deposit_type IS NULL OR deposit_type IN ('percent', 'amount')),
    ADD COLUMN IF NOT EXISTS deposit_value TEXT;

-- 4. Invoices header: sections toggle, customer view mode, deposit request
ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS use_sections BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS customer_view TEXT NOT NULL DEFAULT 'full'
        CONSTRAINT invoices_customer_view_check CHECK (customer_view IN ('full', 'section_totals', 'total_only')),
    ADD COLUMN IF NOT EXISTS deposit_type TEXT
        CONSTRAINT invoices_deposit_type_check CHECK (deposit_type IS NULL OR deposit_type IN ('percent', 'amount')),
    ADD COLUMN IF NOT EXISTS deposit_value TEXT;

-- 5. Saved document templates (estimates and invoices)
CREATE TABLE IF NOT EXISTS document_templates (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL
        CONSTRAINT document_templates_kind_check CHECK (kind IN ('estimate', 'invoice')),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_templates_ws_kind
    ON document_templates (workspace_id, kind, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_document_templates_ws_idemp
    ON document_templates (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
