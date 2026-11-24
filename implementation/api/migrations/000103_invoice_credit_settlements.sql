CREATE TABLE invoice_credit_settlements (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sales_return_id BIGINT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
    credit_minor BIGINT NOT NULL CHECK (credit_minor >= 0),
    owed_reduction_minor BIGINT NOT NULL CHECK (owed_reduction_minor >= 0),
    PRIMARY KEY (workspace_id, sales_return_id)
);
