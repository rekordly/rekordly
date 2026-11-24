ALTER TABLE sales DROP CONSTRAINT sales_source_check;
ALTER TABLE sales ADD CONSTRAINT sales_source_check
    CHECK (source IN ('in_person', 'online_store', 'pos', 'invoice'));

UPDATE sales AS s SET source = 'invoice'
FROM invoice_sales AS l
WHERE s.workspace_id = l.workspace_id AND s.id = l.sale_id;
