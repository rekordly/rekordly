-- Migration 000091: Service jobs, customer deposits, job cost links, and consolidated ledger source types
-- Note: Background worker queue already uses table name `jobs` (000051), so service-business jobs use `service_jobs`.

CREATE TABLE IF NOT EXISTS service_job_sequences (
    workspace_id BIGINT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    last_number BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS service_jobs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    job_number TEXT NOT NULL,
    title TEXT NOT NULL,
    customer_id BIGINT REFERENCES counterparties(id) ON DELETE RESTRICT,
    customer_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
        CONSTRAINT service_jobs_status_check CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
    start_date DATE,
    due_date DATE,
    notes TEXT,
    estimate_id BIGINT REFERENCES estimates(id) ON DELETE SET NULL,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT service_jobs_ws_number_uidx UNIQUE (workspace_id, job_number)
);

CREATE INDEX IF NOT EXISTS idx_service_jobs_ws_status_id
    ON service_jobs (workspace_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_service_jobs_ws_customer
    ON service_jobs (workspace_id, customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_service_jobs_ws_idemp
    ON service_jobs (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE TABLE IF NOT EXISTS job_deposits (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    job_id BIGINT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    amount_minor BIGINT NOT NULL CONSTRAINT job_deposits_amount_check CHECK (amount_minor > 0),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    deposit_date DATE NOT NULL,
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    payment_id BIGINT REFERENCES payments(id) ON DELETE SET NULL,
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE SET NULL,
    applied_minor BIGINT NOT NULL DEFAULT 0
        CONSTRAINT job_deposits_applied_check CHECK (applied_minor >= 0 AND applied_minor <= amount_minor),
    notes TEXT,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_job_deposits_ws_job
    ON job_deposits (workspace_id, job_id, deposit_date DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_job_deposits_ws_idemp
    ON job_deposits (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE TABLE IF NOT EXISTS job_cost_links (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    job_id BIGINT NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL
        CONSTRAINT job_cost_links_source_type_check CHECK (source_type IN ('purchase', 'money_transaction', 'contractor_payout', 'supplier_bill')),
    source_id BIGINT NOT NULL,
    amount_minor BIGINT NOT NULL CONSTRAINT job_cost_links_amount_check CHECK (amount_minor >= 0),
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    linked_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT job_cost_links_ws_source_uidx UNIQUE (workspace_id, source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_job_cost_links_ws_job
    ON job_cost_links (workspace_id, job_id, id DESC);

ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS job_id BIGINT REFERENCES service_jobs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_ws_job ON invoices (workspace_id, job_id) WHERE job_id IS NOT NULL;

ALTER TABLE estimates
    ADD COLUMN IF NOT EXISTS job_id BIGINT REFERENCES service_jobs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_estimates_ws_job ON estimates (workspace_id, job_id) WHERE job_id IS NOT NULL;

-- Consolidated ledger_entries.source_type CHECK update for Jobs (Section 2) & People (Section 3)
ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS ledger_entries_source_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_source_type_check CHECK (source_type IN (
    'money_transaction','sale','purchase','invoice_payment','deposit','wallet_payment',
    'reversal','adjustment','goods_receipt','supplier_bill','supplier_advance',
    'supplier_advance_application','inventory_opening','cogs_sale','inventory_adjustment',
    'inventory_transfer_variance','stock_count_variance','supplier_return','supplier_credit',
    'supplier_refund','inventory_transfer','supplier_bill_reversal','supplier_credit_application',
    'opening_balance','loan_origination','loan_repayment','loan_reversal',
    'investment_event','asset_event','owner_transfer','manual_journal','tax_payment',
    'job_deposit','job_deposit_application',
    'pay_run','pay_run_reversal','contractor_payout','salary_slip','gig_payment'
));
