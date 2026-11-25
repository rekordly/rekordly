-- Store the linked customer/supplier contact ID on direct income and expense records.
ALTER TABLE money_transactions
    ADD COLUMN IF NOT EXISTS counterparty_id BIGINT REFERENCES counterparties(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS money_transactions_workspace_counterparty_idx
    ON money_transactions (workspace_id, counterparty_id)
    WHERE counterparty_id IS NOT NULL;
