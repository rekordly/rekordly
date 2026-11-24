CREATE TABLE invoice_stock_fulfillment (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    invoice_id BIGINT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    fulfilled_at TIMESTAMPTZ,
    PRIMARY KEY (workspace_id, invoice_id)
);
