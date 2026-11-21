ALTER TABLE budgets
    ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none'
        CHECK (repeat IN ('none', 'weekly', 'monthly', 'quarterly', 'yearly')),
    ADD COLUMN carry_over BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN outlet_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
    ALTER COLUMN alert_thresholds SET DEFAULT '[80, 100]'::jsonb,
    DROP CONSTRAINT budgets_period_check,
    ADD CONSTRAINT budgets_period_check CHECK (period IN ('weekly', 'monthly', 'quarterly', 'annual', 'custom'));

ALTER TABLE budget_lines
    ADD COLUMN category_group TEXT,
    ADD COLUMN is_everything_else BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN base_limit_minor BIGINT CHECK (base_limit_minor > 0),
    ADD CONSTRAINT budget_lines_scope_check CHECK (
        NOT (category_id IS NOT NULL AND category_group IS NOT NULL)
        AND (NOT is_everything_else OR (category_id IS NULL AND category_group IS NULL))
    );

CREATE UNIQUE INDEX budget_lines_group_uidx
    ON budget_lines (workspace_id, budget_id, category_group) WHERE category_group IS NOT NULL;
CREATE UNIQUE INDEX budget_lines_everything_else_uidx
    ON budget_lines (workspace_id, budget_id) WHERE is_everything_else;

INSERT INTO budget_lines (workspace_id, budget_id, category_id, limit_minor)
SELECT b.workspace_id, b.id, b.category_id, b.amount_minor
FROM budgets b
WHERE b.category_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM budget_lines l WHERE l.workspace_id = b.workspace_id AND l.budget_id = b.id);

CREATE UNIQUE INDEX budgets_repeated_period_uidx
    ON budgets (workspace_id, copied_from_budget_id, start_date)
    WHERE copied_from_budget_id IS NOT NULL AND repeat <> 'none';

ALTER TABLE budget_alert_events
    DROP CONSTRAINT budget_alert_events_dedup_uidx,
    ADD COLUMN budget_line_id BIGINT CHECK (budget_line_id > 0);

CREATE UNIQUE INDEX budget_alert_events_plan_dedup_uidx
    ON budget_alert_events (workspace_id, budget_id, threshold_percent) WHERE budget_line_id IS NULL;
CREATE UNIQUE INDEX budget_alert_events_line_dedup_uidx
    ON budget_alert_events (workspace_id, budget_id, budget_line_id, threshold_percent) WHERE budget_line_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS targets (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    metric TEXT NOT NULL CHECK (metric IN ('sales', 'gross_profit', 'net_profit', 'new_customers', 'collections')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL CHECK (end_date >= start_date),
    repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'weekly', 'monthly', 'quarterly', 'yearly')),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    currency_exponent INTEGER NOT NULL CHECK (currency_exponent BETWEEN 0 AND 4),
    outlet_id BIGINT REFERENCES inventory_locations(id) ON DELETE RESTRICT,
    staff_user_id BIGINT REFERENCES users(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
    idempotency_key TEXT,
    copied_from_target_id BIGINT REFERENCES targets(id) ON DELETE SET NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX targets_workspace_period_idx ON targets (workspace_id, status, start_date DESC, id DESC);
CREATE UNIQUE INDEX targets_workspace_key_uidx
    ON targets (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX targets_repeated_period_uidx
    ON targets (workspace_id, copied_from_target_id, start_date) WHERE copied_from_target_id IS NOT NULL;

-- Source dimensions are resolved here so status, hints and quick-start use
-- the same posting rules. Supplier bills currently carry an outlet and
-- account class, but no expense category.
CREATE VIEW budget_expense_postings AS
SELECT e.workspace_id, e.entry_date, e.currency,
       COALESCE(t.category_id, purchase.category_id, tagged_category.id) AS category_id,
       COALESCE(l.outlet_id, e.outlet_id, t.outlet_id, purchase.outlet_id, bill.outlet_id, original.outlet_id) AS outlet_id,
       l.debit_minor - l.credit_minor AS amount_minor
FROM ledger_entries e
JOIN ledger_lines l ON l.workspace_id = e.workspace_id AND l.ledger_entry_id = e.id
LEFT JOIN ledger_entries original ON original.workspace_id = e.workspace_id AND original.id = e.reversal_of_entry_id
LEFT JOIN money_transactions t ON t.workspace_id = e.workspace_id
    AND COALESCE(original.source_type, e.source_type) = 'money_transaction'
    AND t.id = COALESCE(original.source_id, e.source_id)
LEFT JOIN payments payment ON payment.workspace_id = e.workspace_id
    AND COALESCE(original.source_type, e.source_type) = 'sale'
    AND payment.id = COALESCE(original.source_id, e.source_id)
    AND payment.direction = 'outgoing' AND payment.linked_record_type = 'purchase'
LEFT JOIN inventory_movements movement ON movement.workspace_id = e.workspace_id
    AND COALESCE(original.source_type, e.source_type) = 'purchase'
    AND movement.id = COALESCE(original.source_id, e.source_id)
    AND movement.source_type = 'purchase'
LEFT JOIN purchases purchase ON purchase.workspace_id = e.workspace_id
    AND purchase.id = COALESCE(payment.linked_record_id, movement.source_id,
        CASE WHEN COALESCE(original.source_type, e.source_type) = 'purchase'
             THEN COALESCE(original.source_id, e.source_id) END)
LEFT JOIN supplier_bills bill ON bill.workspace_id = e.workspace_id
    AND COALESCE(original.source_type, e.source_type) IN ('supplier_bill', 'supplier_bill_reversal')
    AND bill.id = COALESCE(original.source_id, e.source_id)
LEFT JOIN categories tagged_category ON tagged_category.workspace_id = e.workspace_id
    AND tagged_category.id = CASE
        WHEN (l.dimension_tags->>'category_id') ~ '^[0-9]{1,18}$' THEN (l.dimension_tags->>'category_id')::bigint
    END
WHERE e.status IN ('posted', 'reversed') AND l.account_class = 'expense'
  -- Money record voids are excluded from legacy budget previews along with
  -- their reversal; independent journal corrections keep their posting dates.
  AND (t.id IS NULL OR t.status = 'posted')
  AND NOT (e.source_type = 'reversal' AND e.reversal_of_entry_id IS NULL
           AND COALESCE(e.description, '') LIKE 'Reversal of entry for txn #%')
  AND (payment.id IS NULL OR payment.status = 'posted');
