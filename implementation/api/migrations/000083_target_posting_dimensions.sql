-- Commercial documents share customer, outlet and staff dimensions. Provider
-- checkout can create a sale and an invoice for the same order, so sales
-- targets count that order once. Collections can still reference either.
CREATE VIEW target_commercial_documents AS
SELECT s.workspace_id, s.id, 'sale'::text AS document_type, s.sale_date AS document_date,
       s.created_at, s.customer_id, s.currency, s.total_amount_minor,
       COALESCE(s.outlet_id, o.outlet_id, s.location_id) AS outlet_id,
       s.created_by_user_id AS staff_user_id, true AS counts_as_sale
FROM sales s
LEFT JOIN storefront_orders o ON o.workspace_id = s.workspace_id AND o.id = s.storefront_order_id
WHERE s.status IN ('unpaid', 'partially_paid', 'paid')
UNION ALL
SELECT i.workspace_id, i.id, 'invoice'::text, i.issue_date, i.created_at, i.customer_id,
       i.currency, i.total_amount_minor, COALESCE(i.outlet_id, storefront.outlet_id), i.created_by_user_id,
       storefront.has_sale IS DISTINCT FROM true
FROM invoices i
LEFT JOIN LATERAL (
    SELECT o.outlet_id, s.id IS NOT NULL AS has_sale
    FROM storefront_orders o
    LEFT JOIN sales s ON s.workspace_id = o.workspace_id AND s.id = o.linked_sale_id
        AND s.status IN ('unpaid', 'partially_paid', 'paid')
    WHERE o.workspace_id = i.workspace_id AND o.linked_invoice_id = i.id
    ORDER BY (s.id IS NOT NULL) DESC, o.id
    LIMIT 1
) storefront ON true
WHERE i.document_kind = 'invoice' AND i.status IN ('finalized', 'partially_paid', 'paid');

-- Several older posting paths reuse source_type='sale'. The posting
-- descriptions written by those paths disambiguate invoice and payment IDs.
CREATE VIEW target_ledger_postings AS
SELECT e.workspace_id, e.entry_date, e.currency,
       COALESCE(l.outlet_id, e.outlet_id, root.outlet_id, tx.outlet_id, direct.outlet_id, legacy_invoice.outlet_id,
                legacy_sale.outlet_id, stock_doc.outlet_id, fulfilled.outlet_id, bill.outlet_id, purchase.outlet_id) AS outlet_id,
       COALESCE(root.posted_by_user_id, e.posted_by_user_id, tx.created_by_user_id, direct.staff_user_id, legacy_invoice.created_by_user_id,
                legacy_sale.created_by_user_id, stock_doc.staff_user_id, fulfilled.created_by_user_id,
                bill.created_by_user_id, purchase.created_by_user_id, payment.created_by_user_id) AS staff_user_id,
       l.credit_minor - l.debit_minor AS profit_minor,
       CASE WHEN l.account_class = 'expense' AND (COALESCE(root.source_type, e.source_type) = 'cogs_sale'
              OR chart.code = 'cogs'
              OR (e.source_type = 'reversal' AND movement.movement_type = 'return'))
            THEN l.debit_minor - l.credit_minor ELSE 0 END AS cost_minor
FROM ledger_entries e
JOIN ledger_lines l ON l.workspace_id = e.workspace_id AND l.ledger_entry_id = e.id
LEFT JOIN ledger_entries root ON root.workspace_id = e.workspace_id AND root.id = e.reversal_of_entry_id
LEFT JOIN chart_accounts chart ON chart.workspace_id = e.workspace_id AND chart.id = l.chart_account_id
LEFT JOIN money_transactions tx ON tx.workspace_id = e.workspace_id
    AND (
        COALESCE(root.source_type, e.source_type) = 'money_transaction'
        OR (e.source_type = 'reversal' AND e.reversal_of_entry_id IS NULL AND e.description LIKE 'Reversal of entry for txn #%')
    )
    AND tx.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN inventory_movements movement ON movement.workspace_id = e.workspace_id
    AND (
        (COALESCE(root.source_type, e.source_type) = 'cogs_sale' AND COALESCE(root.description, e.description) LIKE 'Cost of % sold')
        OR (e.source_type = 'reversal' AND e.description = 'Stock returned from a voided record')
    )
    AND movement.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN target_commercial_documents stock_doc ON stock_doc.workspace_id = e.workspace_id
    AND stock_doc.document_type = movement.source_type AND stock_doc.id = movement.source_id
LEFT JOIN storefront_fulfilments fulfilled ON fulfilled.workspace_id = e.workspace_id
    AND COALESCE(root.source_type, e.source_type) = 'cogs_sale'
    AND COALESCE(root.description, e.description) LIKE 'Storefront order fulfilment COGS:%'
    AND fulfilled.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN invoices legacy_invoice ON legacy_invoice.workspace_id = e.workspace_id
    AND (
        (COALESCE(root.source_type, e.source_type) = 'sale' AND COALESCE(root.description, e.description) LIKE 'Invoice #%')
        OR (e.source_type = 'reversal' AND e.description LIKE 'Void of invoice #%')
    )
    AND legacy_invoice.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN sales legacy_sale ON legacy_sale.workspace_id = e.workspace_id
    AND COALESCE(root.source_type, e.source_type) = 'sale' AND COALESCE(root.description, e.description) LIKE 'Storefront order %'
    AND legacy_sale.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN supplier_bills bill ON bill.workspace_id = e.workspace_id
    AND COALESCE(root.source_type, e.source_type) IN ('supplier_bill', 'supplier_bill_reversal')
    AND bill.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN payments payment ON payment.workspace_id = e.workspace_id
    AND COALESCE(root.source_type, e.source_type) = 'sale' AND legacy_invoice.id IS NULL AND legacy_sale.id IS NULL
    AND root.template_key IS NULL AND e.template_key IS NULL
    AND payment.id = COALESCE(root.source_id, e.source_id)
LEFT JOIN purchases purchase ON purchase.workspace_id = e.workspace_id
    AND payment.linked_record_type = 'purchase' AND purchase.id = payment.linked_record_id
LEFT JOIN target_commercial_documents direct ON direct.workspace_id = e.workspace_id
    AND direct.document_type = COALESCE(payment.linked_record_type, root.source_type, e.source_type)
    AND direct.id = COALESCE(payment.linked_record_id, root.source_id, e.source_id)
    AND (payment.id IS NOT NULL OR COALESCE(root.template_key, e.template_key) IS NOT NULL)
WHERE e.status IN ('posted', 'reversed') AND l.account_class IN ('revenue', 'expense');

CREATE INDEX IF NOT EXISTS storefront_orders_target_invoice_idx
    ON storefront_orders (workspace_id, linked_invoice_id, id) WHERE linked_invoice_id IS NOT NULL;
