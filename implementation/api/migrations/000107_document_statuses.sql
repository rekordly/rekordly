CREATE INDEX sales_returns_workspace_invoice_idx ON sales_returns (workspace_id, invoice_id);
CREATE INDEX debit_notes_workspace_invoice_idx ON debit_notes (workspace_id, invoice_id);
CREATE INDEX invoice_items_workspace_invoice_status_idx ON invoice_items (workspace_id, invoice_id);
CREATE INDEX sales_returns_workspace_return_sale_idx ON sales_returns (workspace_id, sale_id, id);

CREATE VIEW invoice_delivery_pending AS
SELECT DISTINCT f.workspace_id, f.invoice_id
FROM invoice_stock_fulfillment f
JOIN invoice_items i ON i.workspace_id = f.workspace_id AND i.invoice_id = f.invoice_id
JOIN products p ON p.workspace_id = i.workspace_id AND p.id = i.product_id
WHERE f.fulfilled_at IS NULL AND p.kind = 'stock_tracked';

CREATE VIEW customer_document_status_facts AS
SELECT 'invoice'::text AS document_type, i.workspace_id, i.id, i.status AS stage,
       i.total_amount_minor, i.paid_amount_minor, i.due_date,
       COALESCE(a.refunded, 0)::bigint AS refunded,
       COALESCE(a.reduction, 0)::bigint AS reduction,
       COALESCE(a.returned, 0)::bigint AS returned,
       l.sale_id IS NOT NULL AS converted_to_sale,
       pending.invoice_id IS NOT NULL AS awaiting_delivery,
       EXISTS (SELECT 1 FROM debit_notes d WHERE d.workspace_id = i.workspace_id AND d.invoice_id = i.id
               AND d.status IN ('issued', 'paid')) AS has_debit_note
FROM invoices i
LEFT JOIN invoice_sales l ON l.workspace_id = i.workspace_id AND l.invoice_id = i.id
LEFT JOIN invoice_delivery_pending pending ON pending.workspace_id = i.workspace_id AND pending.invoice_id = i.id
LEFT JOIN LATERAL (
    SELECT SUM(f.amount_minor) AS refunded,
           SUM(COALESCE(s.owed_reduction_minor, c.owed_reduction_minor, 0)) AS reduction,
           SUM(r.total_amount_minor) FILTER (
               WHERE EXISTS (SELECT 1 FROM sales_return_items x WHERE x.workspace_id = r.workspace_id AND x.sales_return_id = r.id)
                  OR EXISTS (SELECT 1 FROM sales_return_lines x WHERE x.workspace_id = r.workspace_id AND x.sales_return_id = r.id)
           ) AS returned
    FROM sales_returns r
    LEFT JOIN sales_return_refunds f ON f.workspace_id = r.workspace_id AND f.sales_return_id = r.id
    LEFT JOIN sales_return_settlements s ON s.workspace_id = r.workspace_id AND s.sales_return_id = r.id
    LEFT JOIN invoice_credit_settlements c ON c.workspace_id = r.workspace_id AND c.sales_return_id = r.id
    WHERE r.workspace_id = i.workspace_id AND r.invoice_id = i.id AND r.status NOT IN ('draft', 'voided')
) a ON true
UNION ALL
SELECT 'sale'::text, sale.workspace_id, sale.id, sale.status,
       sale.total_amount_minor, sale.paid_amount_minor, NULL::date,
       COALESCE(a.refunded, 0)::bigint, COALESCE(a.reduction, 0)::bigint, COALESCE(a.returned, 0)::bigint,
       false, pending.invoice_id IS NOT NULL,
       EXISTS (SELECT 1 FROM debit_notes d WHERE d.workspace_id = sale.workspace_id AND d.invoice_id = l.invoice_id
               AND d.status IN ('issued', 'paid'))
FROM sales sale
LEFT JOIN invoice_sales l ON l.workspace_id = sale.workspace_id AND l.sale_id = sale.id
LEFT JOIN invoice_delivery_pending pending ON pending.workspace_id = l.workspace_id AND pending.invoice_id = l.invoice_id
LEFT JOIN LATERAL (
    SELECT SUM(f.amount_minor) AS refunded,
           SUM(s.owed_reduction_minor) AS reduction,
           SUM(r.total_amount_minor) FILTER (
               WHERE EXISTS (SELECT 1 FROM sales_return_items x WHERE x.workspace_id = r.workspace_id AND x.sales_return_id = r.id)
                  OR EXISTS (SELECT 1 FROM sales_return_lines x WHERE x.workspace_id = r.workspace_id AND x.sales_return_id = r.id)
           ) AS returned
    FROM sales_returns r
    LEFT JOIN sales_return_refunds f ON f.workspace_id = r.workspace_id AND f.sales_return_id = r.id
    LEFT JOIN sales_return_settlements s ON s.workspace_id = r.workspace_id AND s.sales_return_id = r.id
    WHERE r.workspace_id = sale.workspace_id AND r.sale_id = sale.id AND r.status NOT IN ('draft', 'voided')
) a ON true;

CREATE VIEW customer_document_statuses AS
WITH facts AS (
    SELECT *,
           (due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date
               AND total_amount_minor - paid_amount_minor > reduction
               AND stage NOT IN ('draft', 'voided')) AS overdue,
           CASE WHEN refunded > 0 AND refunded >= paid_amount_minor THEN 'refunded'
                WHEN refunded > 0 THEN 'part_refunded'
                WHEN total_amount_minor - paid_amount_minor <= reduction THEN 'paid'
                WHEN paid_amount_minor > 0 THEN 'part_paid'
                ELSE 'unpaid' END AS payment_status
    FROM customer_document_status_facts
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
           CASE WHEN returned > 0 AND returned >= total_amount_minor THEN 'returned'
                WHEN returned > 0 THEN 'part_returned' END,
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
