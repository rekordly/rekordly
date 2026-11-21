-- Migration 000092: People — business payroll & contractors, personal salary slips & gigs

-- 1. Business: Staff members
CREATE TABLE IF NOT EXISTS staff_members (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    phone TEXT,
    email TEXT,
    pay_type TEXT NOT NULL DEFAULT 'monthly'
        CONSTRAINT staff_members_pay_type_check CHECK (pay_type IN ('monthly', 'weekly', 'daily')),
    base_pay_minor BIGINT NOT NULL DEFAULT 0
        CONSTRAINT staff_members_base_pay_check CHECK (base_pay_minor >= 0),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    bank_name TEXT,
    bank_account_number TEXT,
    bank_account_name TEXT,
    start_date DATE,
    end_date DATE,
    status TEXT NOT NULL DEFAULT 'active'
        CONSTRAINT staff_members_status_check CHECK (status IN ('active', 'left')),
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_members_ws_status
    ON staff_members (workspace_id, status, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_staff_members_ws_idemp
    ON staff_members (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- 2. Business: Pay runs & lines
CREATE TABLE IF NOT EXISTS pay_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    pay_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft'
        CONSTRAINT pay_runs_status_check CHECK (status IN ('draft', 'paid', 'voided')),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    money_account_id BIGINT REFERENCES money_accounts(id) ON DELETE RESTRICT,
    gross_total_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_runs_gross_check CHECK (gross_total_minor >= 0),
    deductions_total_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_runs_deductions_check CHECK (deductions_total_minor >= 0),
    net_total_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_runs_net_check CHECK (net_total_minor >= 0),
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE SET NULL,
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pay_runs_ws_date
    ON pay_runs (workspace_id, pay_date DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_pay_runs_ws_idemp
    ON pay_runs (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE TABLE IF NOT EXISTS pay_run_lines (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    pay_run_id BIGINT NOT NULL REFERENCES pay_runs(id) ON DELETE CASCADE,
    staff_member_id BIGINT NOT NULL REFERENCES staff_members(id) ON DELETE RESTRICT,
    staff_name TEXT NOT NULL,
    base_pay_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_base_check CHECK (base_pay_minor >= 0),
    bonus_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_bonus_check CHECK (bonus_minor >= 0),
    paye_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_paye_check CHECK (paye_minor >= 0),
    pension_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_pension_check CHECK (pension_minor >= 0),
    nhf_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_nhf_check CHECK (nhf_minor >= 0),
    other_deductions_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_other_check CHECK (other_deductions_minor >= 0),
    net_pay_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT pay_run_lines_net_check CHECK (net_pay_minor >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pay_run_lines_ws_run
    ON pay_run_lines (workspace_id, pay_run_id, id ASC);

-- 3. Business: Contractor / casual helper payouts
CREATE TABLE IF NOT EXISTS contractor_payouts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    counterparty_id BIGINT REFERENCES counterparties(id) ON DELETE SET NULL,
    person_name TEXT NOT NULL,
    work_description TEXT NOT NULL,
    payout_date DATE NOT NULL,
    gross_minor BIGINT NOT NULL CONSTRAINT contractor_payouts_gross_check CHECK (gross_minor > 0),
    wht_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT contractor_payouts_wht_check CHECK (wht_minor >= 0 AND wht_minor <= gross_minor),
    net_minor BIGINT NOT NULL CONSTRAINT contractor_payouts_net_check CHECK (net_minor >= 0),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    job_id BIGINT REFERENCES service_jobs(id) ON DELETE SET NULL,
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'paid'
        CONSTRAINT contractor_payouts_status_check CHECK (status IN ('paid', 'voided')),
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contractor_payouts_ws_date
    ON contractor_payouts (workspace_id, payout_date DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_contractor_payouts_ws_idemp
    ON contractor_payouts (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- 4. Personal: Employers & salary slips
CREATE TABLE IF NOT EXISTS employers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    base_salary_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT employers_base_salary_check CHECK (base_salary_minor >= 0),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    pay_day SMALLINT CONSTRAINT employers_pay_day_check CHECK (pay_day IS NULL OR (pay_day >= 1 AND pay_day <= 31)),
    notes TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employers_ws_id
    ON employers (workspace_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_employers_ws_idemp
    ON employers (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE TABLE IF NOT EXISTS salary_slips (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    employer_id BIGINT REFERENCES employers(id) ON DELETE SET NULL,
    employer_name TEXT NOT NULL,
    period_start DATE,
    period_end DATE,
    pay_date DATE NOT NULL,
    gross_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT salary_slips_gross_check CHECK (gross_minor >= 0),
    tax_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT salary_slips_tax_check CHECK (tax_minor >= 0),
    pension_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT salary_slips_pension_check CHECK (pension_minor >= 0),
    nhf_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT salary_slips_nhf_check CHECK (nhf_minor >= 0),
    other_deductions_minor BIGINT NOT NULL DEFAULT 0 CONSTRAINT salary_slips_other_check CHECK (other_deductions_minor >= 0),
    net_minor BIGINT NOT NULL CONSTRAINT salary_slips_net_check CHECK (net_minor > 0),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    money_account_id BIGINT NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
    money_transaction_id BIGINT REFERENCES money_transactions(id) ON DELETE SET NULL,
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE SET NULL,
    notes TEXT,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_salary_slips_ws_date
    ON salary_slips (workspace_id, pay_date DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_salary_slips_ws_idemp
    ON salary_slips (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- 5. Personal: Gig clients & gigs
CREATE TABLE IF NOT EXISTS gig_clients (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    notes TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gig_clients_ws_id
    ON gig_clients (workspace_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_gig_clients_ws_idemp
    ON gig_clients (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE TABLE IF NOT EXISTS gigs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    gig_client_id BIGINT REFERENCES gig_clients(id) ON DELETE SET NULL,
    client_name TEXT NOT NULL,
    title TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CONSTRAINT gigs_amount_check CHECK (amount_minor > 0),
    platform_fee_minor BIGINT NOT NULL DEFAULT 0
        CONSTRAINT gigs_platform_fee_check CHECK (platform_fee_minor >= 0 AND platform_fee_minor <= amount_minor),
    currency TEXT NOT NULL DEFAULT 'NGN',
    currency_exponent SMALLINT NOT NULL DEFAULT 2,
    status TEXT NOT NULL DEFAULT 'promised'
        CONSTRAINT gigs_status_check CHECK (status IN ('promised', 'invoiced', 'paid', 'cancelled')),
    due_date DATE,
    paid_date DATE,
    money_account_id BIGINT REFERENCES money_accounts(id) ON DELETE RESTRICT,
    money_transaction_id BIGINT REFERENCES money_transactions(id) ON DELETE SET NULL,
    ledger_entry_id BIGINT REFERENCES ledger_entries(id) ON DELETE SET NULL,
    notes TEXT,
    idempotency_key TEXT,
    created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gigs_ws_status_id
    ON gigs (workspace_id, status, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_gigs_ws_idemp
    ON gigs (workspace_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
