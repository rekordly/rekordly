CREATE TABLE staff_pay_setups (
    staff_member_id bigint NOT NULL REFERENCES staff_members(id) ON DELETE CASCADE,
    effective_on date NOT NULL,
    setup jsonb NOT NULL,
    PRIMARY KEY (staff_member_id, effective_on)
);
CREATE TABLE pay_run_line_items (
    pay_run_line_id bigint PRIMARY KEY REFERENCES pay_run_lines(id) ON DELETE CASCADE,
    items jsonb NOT NULL
);
CREATE TABLE salary_setups (
    workspace_id bigint PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    setup jsonb NOT NULL
);
CREATE TABLE salary_slip_details (
    salary_slip_id bigint PRIMARY KEY REFERENCES salary_slips(id) ON DELETE CASCADE,
    items jsonb NOT NULL,
    difference_reason text NOT NULL DEFAULT ''
);

