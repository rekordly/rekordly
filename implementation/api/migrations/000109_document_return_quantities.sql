CREATE INDEX IF NOT EXISTS sales_return_items_workspace_parent_idx ON sales_return_items (workspace_id, sales_return_id);
CREATE INDEX IF NOT EXISTS sales_return_lines_workspace_parent_idx ON sales_return_lines (workspace_id, sales_return_id);
CREATE INDEX IF NOT EXISTS sale_items_workspace_parent_status_idx ON sale_items (workspace_id, sale_id);

CREATE OR REPLACE VIEW customer_document_statuses AS
WITH facts AS (
    SELECT facts.*,
           CASE WHEN COALESCE(invoice_link.sale_id, sale_link.sale_id) IS NOT NULL THEN
               EXISTS (SELECT 1 FROM sales_return_lines x
                       JOIN sales_returns r ON r.workspace_id = x.workspace_id AND r.id = x.sales_return_id
                       WHERE x.workspace_id = facts.workspace_id AND x.sale_id = COALESCE(invoice_link.sale_id, sale_link.sale_id) AND r.status NOT IN ('draft', 'voided'))
               AND NOT EXISTS (
                   SELECT 1 FROM sale_items item WHERE item.workspace_id = facts.workspace_id AND item.sale_id = COALESCE(invoice_link.sale_id, sale_link.sale_id)
                     AND item.quantity > COALESCE((
                         SELECT SUM(x.quantity) FROM sales_return_lines x
                         JOIN sales_returns r ON r.workspace_id = x.workspace_id AND r.id = x.sales_return_id
                         WHERE x.workspace_id = item.workspace_id AND x.sale_id = item.sale_id AND x.sale_item_id = item.id
                           AND r.status NOT IN ('draft', 'voided')
                     ), 0)
               )
           ELSE facts.returned > 0 AND facts.returned >= facts.total_amount_minor END AS fully_returned,
           (facts.due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date
               AND facts.total_amount_minor > facts.paid_amount_minor
               AND facts.stage NOT IN ('draft', 'voided')) AS overdue,
           CASE WHEN facts.refunded > 0 AND facts.refunded >= facts.paid_amount_minor - COALESCE(linked_facts.reduction, facts.reduction) THEN 'refunded'
                WHEN facts.refunded > 0 THEN 'part_refunded'
                WHEN facts.total_amount_minor <= facts.paid_amount_minor THEN 'paid'
                WHEN facts.paid_amount_minor > COALESCE(linked_facts.reduction, facts.reduction) THEN 'part_paid'
                ELSE 'unpaid' END AS payment_status
    FROM customer_document_status_facts facts
    LEFT JOIN invoice_sales invoice_link ON facts.document_type = 'invoice'
        AND invoice_link.workspace_id = facts.workspace_id AND invoice_link.invoice_id = facts.id
    LEFT JOIN (SELECT s.workspace_id, s.id AS sale_id FROM sales s) sale_link
        ON facts.document_type = 'sale' AND sale_link.workspace_id = facts.workspace_id AND sale_link.sale_id = facts.id
    LEFT JOIN invoice_sales invoice_from_sale ON facts.document_type = 'sale'
        AND invoice_from_sale.workspace_id = facts.workspace_id AND invoice_from_sale.sale_id = facts.id
    LEFT JOIN customer_document_status_facts linked_facts ON linked_facts.document_type = 'invoice'
        AND linked_facts.workspace_id = invoice_from_sale.workspace_id AND linked_facts.id = invoice_from_sale.invoice_id
)
SELECT document_type, workspace_id, id,
       CASE WHEN stage = 'voided' THEN 'void'
            WHEN stage = 'draft' THEN 'draft'
            WHEN overdue THEN 'overdue'
            WHEN document_type = 'invoice' AND payment_status = 'unpaid' THEN 'sent'
            ELSE payment_status END AS display_status,
       ARRAY_REMOVE(ARRAY[
           CASE WHEN overdue THEN 'overdue' END,
           CASE WHEN stage NOT IN ('draft','voided') THEN payment_status END,
           CASE WHEN converted_to_sale THEN 'converted_to_sale' END,
           CASE WHEN fully_returned THEN 'returned'
                WHEN returned > 0 OR EXISTS (
                    SELECT 1 FROM sales_return_lines x JOIN sales_returns r ON r.workspace_id=x.workspace_id AND r.id=x.sales_return_id
                    WHERE x.workspace_id=facts.workspace_id AND r.status NOT IN ('draft','voided')
                      AND ((facts.document_type='sale' AND x.sale_id=facts.id) OR (facts.document_type='invoice' AND r.invoice_id=facts.id))
                ) THEN 'part_returned' END,
           CASE WHEN awaiting_delivery AND stage <> 'voided' THEN 'awaiting_delivery' END,
           CASE WHEN has_debit_note THEN 'has_debit_note' END
       ], NULL)::text[] AS status_tags
FROM facts
UNION ALL
SELECT 'quote'::text, workspace_id, id,
       CASE WHEN status = 'converted' OR converted_invoice_id IS NOT NULL OR job_id IS NOT NULL THEN 'converted'
            WHEN status = 'sent' AND expiry_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date THEN 'expired'
            ELSE status END,
       ARRAY_REMOVE(ARRAY[
           CASE WHEN converted_invoice_id IS NOT NULL THEN 'converted_to_invoice' END,
           CASE WHEN job_id IS NOT NULL THEN 'converted_to_job' END
       ], NULL)::text[]
FROM estimates;
