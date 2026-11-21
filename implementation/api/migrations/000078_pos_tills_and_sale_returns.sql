-- Point of sale: till sessions, counter sales with receipts, and returns linked to sale lines.

-- A sale rung up at the counter is a normal sale with source 'pos'.
ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_source_check;
ALTER TABLE sales ADD CONSTRAINT sales_source_check
    CHECK (source IN ('in_person', 'online_store', 'pos'));

-- A till session: opened with a cash float, closed with a cash count.
CREATE TABLE IF NOT EXISTS pos_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    outlet_id BIGINT NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
    cash_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    currency_exponent INTEGER NOT NULL DEFAULT 2 CHECK (currency_exponent >= 0 AND currency_exponent <= 4),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    opened_by_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    opening_float_minor BIGINT NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
    closed_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    closed_at TIMESTAMPTZ,
    counted_cash_minor BIGINT CHECK (counted_cash_minor IS NULL OR counted_cash_minor >= 0),
    expected_cash_minor BIGINT,
    difference_minor BIGINT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (status = 'open' AND closed_at IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL AND counted_cash_minor IS NOT NULL
            AND expected_cash_minor IS NOT NULL AND difference_minor IS NOT NULL)
    )
);
-- At most one open till per person per outlet.
CREATE UNIQUE INDEX IF NOT EXISTS pos_sessions_one_open_uidx
    ON pos_sessions (workspace_id, outlet_id, opened_by_user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS pos_sessions_workspace_opened_idx ON pos_sessions (workspace_id, opened_at DESC, id DESC);

-- Receipt numbers run per workspace.
CREATE TABLE IF NOT EXISTS pos_receipt_sequences (
    workspace_id BIGINT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    next_value BIGINT NOT NULL DEFAULT 1 CHECK (next_value > 0)
);

-- The counter details of a sale: till, receipt, discount, cash tendered and change.
CREATE TABLE IF NOT EXISTS pos_sales (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sale_id BIGINT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
    pos_session_id BIGINT NOT NULL REFERENCES pos_sessions(id) ON DELETE RESTRICT,
    cashier_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    receipt_number TEXT NOT NULL,
    subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
    line_discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (line_discount_minor >= 0),
    order_discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (order_discount_minor >= 0),
    total_minor BIGINT NOT NULL CHECK (total_minor > 0),
    cash_tendered_minor BIGINT NOT NULL DEFAULT 0 CHECK (cash_tendered_minor >= 0),
    change_due_minor BIGINT NOT NULL DEFAULT 0 CHECK (change_due_minor >= 0),
    idempotency_key TEXT NOT NULL CHECK (length(btrim(idempotency_key)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, sale_id),
    UNIQUE (workspace_id, receipt_number),
    UNIQUE (workspace_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS pos_sales_session_idx ON pos_sales (workspace_id, pos_session_id, id);

-- How a counter sale was paid. Cash rows hold the cash kept (tendered minus change).
CREATE TABLE IF NOT EXISTS pos_sale_payments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    pos_sale_id BIGINT NOT NULL REFERENCES pos_sales(id) ON DELETE CASCADE,
    pos_session_id BIGINT NOT NULL REFERENCES pos_sessions(id) ON DELETE RESTRICT,
    method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'card', 'other')),
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_sale_payments_session_idx ON pos_sale_payments (workspace_id, pos_session_id, method);
CREATE INDEX IF NOT EXISTS pos_sale_payments_sale_idx ON pos_sale_payments (workspace_id, pos_sale_id);

-- Which sale line each returned item came from, so a line cannot be returned twice.
CREATE TABLE IF NOT EXISTS sales_return_lines (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sales_return_id BIGINT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
    sales_return_item_id BIGINT NOT NULL REFERENCES sales_return_items(id) ON DELETE CASCADE,
    sale_id BIGINT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
    sale_item_id BIGINT NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
    quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
    amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
    restocked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sales_return_item_id)
);
CREATE INDEX IF NOT EXISTS sales_return_lines_sale_idx ON sales_return_lines (workspace_id, sale_id, sale_item_id);

-- Money paid back for a return, and from which account. A cash refund during an open till counts against it.
CREATE TABLE IF NOT EXISTS sales_return_refunds (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sales_return_id BIGINT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
    sale_id BIGINT REFERENCES sales(id) ON DELETE RESTRICT,
    payment_id BIGINT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'card', 'other')),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    pos_session_id BIGINT REFERENCES pos_sessions(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sales_return_id)
);
CREATE INDEX IF NOT EXISTS sales_return_refunds_session_idx ON sales_return_refunds (workspace_id, pos_session_id, method);
CREATE INDEX IF NOT EXISTS sales_return_refunds_sale_idx ON sales_return_refunds (workspace_id, sale_id);

CREATE INDEX IF NOT EXISTS sales_returns_idempotency_idx
    ON sales_returns (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS sales_returns_sale_idx ON sales_returns (workspace_id, sale_id) WHERE sale_id IS NOT NULL;

-- Restocking a returned item is a stock movement of its own.
ALTER TABLE inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_source_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movements_source_check
    CHECK (source_type IN ('goods_receipt','inventory_opening','inventory_adjustment','inventory_transfer','sale','supplier_return','stock_count','invoice','purchase','sales_return'));

-- Ledger sources for refunds, restocked returns and till over/short.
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
        'sales_return','sales_return_stock','pos_till_variance'
    ));

-- How each sale return was settled: the part paid back as store credit, and
-- the part that only reduced what the customer still owed on the sale (that
-- part is added to the sale's paid amount). Refunds are in sales_return_refunds.
CREATE TABLE IF NOT EXISTS sales_return_settlements (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sales_return_id BIGINT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
    sale_id BIGINT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
    credit_minor BIGINT NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
    owed_reduction_minor BIGINT NOT NULL DEFAULT 0 CHECK (owed_reduction_minor >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sales_return_id)
);
CREATE INDEX IF NOT EXISTS sales_return_settlements_sale_idx ON sales_return_settlements (workspace_id, sale_id);
