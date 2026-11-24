CREATE TABLE invoice_sales (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    invoice_id BIGINT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    sale_id BIGINT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    PRIMARY KEY (workspace_id, invoice_id),
    UNIQUE (workspace_id, sale_id)
);

CREATE FUNCTION sync_confirmed_invoice_sale() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE sales AS s
    SET paid_amount_minor = NEW.paid_amount_minor,
        total_amount_minor = NEW.total_amount_minor,
        status = CASE
            WHEN NEW.status = 'voided' THEN 'voided'
            WHEN NEW.paid_amount_minor >= NEW.total_amount_minor THEN 'paid'
            WHEN NEW.paid_amount_minor > 0 THEN 'partially_paid'
            ELSE 'unpaid'
        END,
        updated_at = now()
    FROM invoice_sales AS l
    WHERE l.workspace_id = NEW.workspace_id AND l.invoice_id = NEW.id
        AND s.workspace_id = l.workspace_id AND s.id = l.sale_id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER sync_confirmed_invoice_sale
AFTER UPDATE OF paid_amount_minor, total_amount_minor, status ON invoices
FOR EACH ROW EXECUTE FUNCTION sync_confirmed_invoice_sale();

ALTER TABLE sales_returns DROP CONSTRAINT sales_returns_action_check;
ALTER TABLE sales_returns ADD CONSTRAINT sales_returns_action_check
    CHECK (action_taken IN ('customer_credit', 'refund', 'invoice_reduction', 'refund_later'));

CREATE TABLE invoice_applied_debit_notes (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    debit_note_id BIGINT NOT NULL REFERENCES debit_notes(id) ON DELETE CASCADE,
    PRIMARY KEY (workspace_id, debit_note_id)
);
