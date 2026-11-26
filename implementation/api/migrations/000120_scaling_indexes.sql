-- Migration 000120: Composite scaling indexes for high-volume multi-tenant queries & pooled meters

-- Fast monthly confirmed record counts per owner/workspace (avoids per-workspace table scan on every write)
CREATE INDEX IF NOT EXISTS money_transactions_ws_posted_idx
    ON money_transactions (workspace_id, posted_at DESC)
    WHERE reversal_of_id IS NULL AND posted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS money_records_ws_confirmed_idx
    ON money_records (workspace_id, confirmed_at DESC)
    WHERE confirmed_at IS NOT NULL;

-- Fast account-level workspace ownership & pooled seat lookups
CREATE INDEX IF NOT EXISTS workspaces_owner_kind_status_idx
    ON workspaces (owner_user_id, kind, status);

CREATE INDEX IF NOT EXISTS memberships_ws_active_non_owner_idx
    ON memberships (workspace_id, status)
    WHERE status = 'active' AND NOT is_owner;

CREATE INDEX IF NOT EXISTS invitations_ws_pending_exp_idx
    ON invitations (workspace_id, expires_at)
    WHERE status = 'pending';

-- Workspace-leading composite indexes for customer sales & supplier purchases lookups
CREATE INDEX IF NOT EXISTS sales_ws_customer_idx
    ON sales (workspace_id, customer_id)
    WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS purchases_ws_supplier_idx
    ON purchases (workspace_id, supplier_id)
    WHERE supplier_id IS NOT NULL;
