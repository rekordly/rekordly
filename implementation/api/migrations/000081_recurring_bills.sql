CREATE TABLE IF NOT EXISTS recurring_bills (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    payee_name TEXT,
    party_id BIGINT REFERENCES counterparties(id) ON DELETE RESTRICT,
    category_id BIGINT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    currency_exponent INTEGER NOT NULL CHECK (currency_exponent BETWEEN 0 AND 4),
    amount_varies BOOLEAN NOT NULL DEFAULT false,
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'quarterly', 'yearly', 'custom_days')),
    interval_days INTEGER,
    anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
    next_due_date DATE NOT NULL,
    remind_days_before INTEGER NOT NULL DEFAULT 3 CHECK (remind_days_before BETWEEN 0 AND 90),
    default_money_account_id BIGINT REFERENCES money_accounts(id) ON DELETE RESTRICT,
    auto_mark BOOLEAN NOT NULL DEFAULT false CHECK (NOT auto_mark),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
    end_date DATE,
    notes TEXT,
    idempotency_key TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((frequency = 'custom_days' AND interval_days IS NOT NULL AND interval_days BETWEEN 1 AND 3650)
           OR (frequency <> 'custom_days' AND interval_days IS NULL)),
    CHECK (amount_varies OR amount_minor > 0),
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX recurring_bills_workspace_key_uidx
    ON recurring_bills (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX recurring_bills_workspace_due_idx
    ON recurring_bills (workspace_id, status, next_due_date, id);
CREATE INDEX recurring_bills_workspace_order_idx
    ON recurring_bills (workspace_id, (status <> 'active'), next_due_date, id);

CREATE TABLE IF NOT EXISTS recurring_bill_payments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    recurring_bill_id BIGINT NOT NULL,
    due_date DATE NOT NULL,
    paid_date DATE,
    amount_minor BIGINT NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    currency_exponent INTEGER NOT NULL CHECK (currency_exponent BETWEEN 0 AND 4),
    money_account_id BIGINT REFERENCES money_accounts(id) ON DELETE RESTRICT,
    money_transaction_id BIGINT REFERENCES money_transactions(id) ON DELETE RESTRICT,
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (status IN ('paid', 'skipped')),
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, recurring_bill_id) REFERENCES recurring_bills(workspace_id, id) ON DELETE CASCADE,
    UNIQUE (recurring_bill_id, due_date),
    CHECK (
        (status = 'paid' AND amount_minor > 0 AND paid_date IS NOT NULL AND money_account_id IS NOT NULL
            AND money_transaction_id IS NOT NULL AND ledger_entry_id IS NOT NULL)
        OR
        (status = 'skipped' AND amount_minor = 0 AND paid_date IS NULL AND money_account_id IS NULL
            AND money_transaction_id IS NULL AND ledger_entry_id IS NULL)
    )
);

CREATE UNIQUE INDEX recurring_bill_payments_workspace_key_uidx
    ON recurring_bill_payments (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX recurring_bill_payments_workspace_bill_idx
    ON recurring_bill_payments (workspace_id, recurring_bill_id, due_date DESC);
CREATE INDEX recurring_bill_payments_workspace_paid_idx
    ON recurring_bill_payments (workspace_id, currency, paid_date) WHERE status = 'paid';
