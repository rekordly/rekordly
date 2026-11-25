-- Category itemization flag + non-stock itemized line items on money_transactions and ai_drafts

ALTER TABLE categories
    ADD COLUMN IF NOT EXISTS supports_items BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS money_transaction_items (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    money_transaction_id BIGINT NOT NULL REFERENCES money_transactions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    item_name TEXT NOT NULL,
    quantity NUMERIC(14,4) NOT NULL DEFAULT 1
        CONSTRAINT money_tx_items_qty_check CHECK (quantity > 0),
    unit_rate_minor BIGINT NOT NULL DEFAULT 0
        CONSTRAINT money_tx_items_rate_check CHECK (unit_rate_minor >= 0),
    line_total_minor BIGINT NOT NULL DEFAULT 0
        CONSTRAINT money_tx_items_total_check CHECK (line_total_minor >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS money_tx_items_ws_tx_idx
    ON money_transaction_items (workspace_id, money_transaction_id, position ASC, id ASC);

ALTER TABLE ai_drafts
    ADD COLUMN IF NOT EXISTS line_items JSONB NOT NULL DEFAULT '[]'::jsonb;
