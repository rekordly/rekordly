CREATE VIEW posted_job_cost_links AS
SELECT l.workspace_id, l.job_id, l.source_type, l.amount_minor
FROM job_cost_links l
WHERE (l.source_type = 'purchase' AND EXISTS (
           SELECT 1 FROM purchases p WHERE p.workspace_id = l.workspace_id AND p.id = l.source_id
             AND p.status NOT IN ('draft', 'voided')
       )) OR (l.source_type = 'money_transaction' AND EXISTS (
           SELECT 1 FROM money_transactions t WHERE t.workspace_id = l.workspace_id AND t.id = l.source_id
             AND t.status = 'posted' AND NOT t.is_void
       )) OR (l.source_type = 'contractor_payout' AND EXISTS (
           SELECT 1 FROM contractor_payouts p WHERE p.workspace_id = l.workspace_id AND p.id = l.source_id
             AND p.status = 'paid'
       )) OR (l.source_type = 'supplier_bill' AND EXISTS (
           SELECT 1 FROM supplier_bills b WHERE b.workspace_id = l.workspace_id AND b.id = l.source_id
             AND b.status NOT IN ('draft', 'voided', 'reversed')
       ));
