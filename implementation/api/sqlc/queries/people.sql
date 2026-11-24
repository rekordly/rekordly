-- Business: Staff
-- name: CreateStaffMember :one
INSERT INTO staff_members (
    workspace_id, full_name, role, phone, email, pay_type, base_pay_minor,
    currency, currency_exponent, bank_name, bank_account_number, bank_account_name,
    start_date, status, idempotency_key
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'active', $14
) RETURNING *;

-- name: GetStaffMemberByID :one
SELECT * FROM staff_members
WHERE id = $1 AND workspace_id = $2;

-- name: GetStaffMemberByIdempotency :one
SELECT * FROM staff_members
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListStaffMembers :many
SELECT * FROM staff_members
WHERE workspace_id = $1
  AND (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
ORDER BY status ASC, full_name ASC, id DESC
LIMIT $2;

-- name: UpdateStaffMember :one
UPDATE staff_members
SET full_name = $3,
    role = $4,
    phone = $5,
    email = $6,
    pay_type = $7,
    base_pay_minor = $8,
    bank_name = $9,
    bank_account_number = $10,
    bank_account_name = $11,
    start_date = $12,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: MarkStaffMemberLeft :one
UPDATE staff_members
SET status = 'left',
    end_date = $3,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- Business: Pay runs
-- name: CreatePayRun :one
INSERT INTO pay_runs (
    workspace_id, period_start, period_end, pay_date, status,
    currency, currency_exponent, money_account_id,
    gross_total_minor, deductions_total_minor, net_total_minor,
    idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, $10, $11, $12
) RETURNING *;

-- name: GetPayRunByID :one
SELECT * FROM pay_runs
WHERE id = $1 AND workspace_id = $2;

-- name: GetPayRunByIDForUpdate :one
SELECT * FROM pay_runs
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetPayRunByIdempotency :one
SELECT * FROM pay_runs
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListPayRuns :many
SELECT * FROM pay_runs
WHERE workspace_id = $1
ORDER BY pay_date DESC, id DESC
LIMIT $2;

-- name: UpdatePayRunTotals :one
UPDATE pay_runs
SET gross_total_minor = $3,
    deductions_total_minor = $4,
    net_total_minor = $5,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'draft'
RETURNING *;

-- name: MarkPayRunPaid :one
UPDATE pay_runs
SET status = 'paid',
    money_account_id = $3,
    pay_date = $4,
    ledger_entry_id = $5,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'draft'
RETURNING *;

-- name: MarkPayRunVoided :one
UPDATE pay_runs
SET status = 'voided',
    void_reason = $3,
    voided_at = now(),
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'paid'
RETURNING *;

-- name: CreatePayRunLine :one
INSERT INTO pay_run_lines (
    workspace_id, pay_run_id, staff_member_id, staff_name,
    base_pay_minor, bonus_minor, paye_minor, pension_minor,
    nhf_minor, other_deductions_minor, net_pay_minor, notes
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
) RETURNING *;

-- name: ListPayRunLines :many
SELECT * FROM pay_run_lines
WHERE workspace_id = $1 AND pay_run_id = $2
ORDER BY id ASC;

-- name: DeletePayRunLines :exec
DELETE FROM pay_run_lines
WHERE workspace_id = $1 AND pay_run_id = $2;

-- Business: Contractors
-- name: CreateContractorPayout :one
INSERT INTO contractor_payouts (
    workspace_id, counterparty_id, person_name, work_description, payout_date,
    gross_minor, wht_minor, net_minor, currency, currency_exponent,
    money_account_id, job_id, ledger_entry_id, status, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'paid', $14, $15
) RETURNING *;

-- name: GetContractorPayoutByIDForUpdate :one
SELECT * FROM contractor_payouts
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetContractorPayoutByIdempotency :one
SELECT * FROM contractor_payouts
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListContractorPayouts :many
SELECT * FROM contractor_payouts
WHERE workspace_id = $1
ORDER BY payout_date DESC, id DESC
LIMIT $2;

-- name: MarkContractorPayoutVoided :one
UPDATE contractor_payouts
SET status = 'voided',
    void_reason = $3,
    voided_at = now()
WHERE id = $1 AND workspace_id = $2 AND status = 'paid'
RETURNING *;

-- Personal: Employers & Salary Slips
-- name: CreateEmployer :one
INSERT INTO employers (
    workspace_id, name, role, base_salary_minor, currency, currency_exponent, pay_day, notes, idempotency_key
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9
) RETURNING *;

-- name: GetEmployerByID :one
SELECT * FROM employers
WHERE id = $1 AND workspace_id = $2;

-- name: GetEmployerByIdempotency :one
SELECT * FROM employers
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListEmployers :many
SELECT * FROM employers
WHERE workspace_id = $1
ORDER BY id DESC
LIMIT $2;

-- name: CreateSalarySlip :one
INSERT INTO salary_slips (
    workspace_id, employer_id, employer_name, period_start, period_end, pay_date,
    gross_minor, tax_minor, pension_minor, nhf_minor, other_deductions_minor, net_minor,
    currency, currency_exponent, money_account_id, money_transaction_id, ledger_entry_id,
    notes, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
) RETURNING *;

-- name: GetSalarySlipByIdempotency :one
SELECT * FROM salary_slips
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListSalarySlips :many
SELECT * FROM salary_slips
WHERE workspace_id = $1
ORDER BY pay_date DESC, id DESC
LIMIT $2;

-- Personal: Gig clients & Gigs
-- name: CreateGigClient :one
INSERT INTO gig_clients (
    workspace_id, name, phone, email, notes, idempotency_key
) VALUES (
    $1, $2, $3, $4, $5, $6
) RETURNING *;

-- name: GetGigClientByID :one
SELECT * FROM gig_clients
WHERE id = $1 AND workspace_id = $2;

-- name: GetGigClientByIdempotency :one
SELECT * FROM gig_clients
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListGigClients :many
SELECT * FROM gig_clients
WHERE workspace_id = $1
ORDER BY id DESC
LIMIT $2;

-- name: CreateGig :one
INSERT INTO gigs (
    workspace_id, gig_client_id, client_name, title, amount_minor, platform_fee_minor,
    currency, currency_exponent, status, due_date, notes, idempotency_key, created_by_user_id
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
) RETURNING *;

-- name: GetGigByID :one
SELECT * FROM gigs
WHERE id = $1 AND workspace_id = $2;

-- name: GetGigByIDForUpdate :one
SELECT * FROM gigs
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: GetGigByIdempotency :one
SELECT * FROM gigs
WHERE workspace_id = $1 AND idempotency_key = $2;

-- name: ListGigs :many
SELECT * FROM gigs
WHERE workspace_id = $1
  AND (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))
ORDER BY id DESC
LIMIT $2;

-- name: UpdateGig :one
UPDATE gigs
SET title = $3,
    client_name = $4,
    amount_minor = $5,
    platform_fee_minor = $6,
    status = $7,
    due_date = $8,
    notes = $9,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status <> 'paid'
RETURNING *;

-- name: MarkGigPaid :one
UPDATE gigs
SET status = 'paid',
    paid_date = $3,
    platform_fee_minor = $4,
    money_account_id = $5,
    money_transaction_id = $6,
    ledger_entry_id = $7,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND status <> 'paid'
RETURNING *;

-- name: GetLatestSalarySetup :one
SELECT setup FROM salary_setups
WHERE workspace_id = $1
ORDER BY updated_at DESC, employer_key
LIMIT 1;

-- name: ListSalarySetups :many
SELECT employer_key, setup FROM salary_setups
WHERE workspace_id = $1 AND employer_key > sqlc.arg(after_key)::text
ORDER BY employer_key
LIMIT 101;

-- name: UpsertSalarySetup :exec
INSERT INTO salary_setups (workspace_id, setup)
VALUES ($1, $2)
ON CONFLICT (workspace_id, employer_key) DO UPDATE
SET setup = excluded.setup, updated_at = clock_timestamp();
