package db

import "context"

func (q *Queries) InvoiceIDForSale(ctx context.Context, workspaceID, saleID int64) (int64, error) {
	var id int64
	err := q.db.QueryRow(ctx, "SELECT invoice_id FROM invoice_sales WHERE workspace_id = $1 AND sale_id = $2", workspaceID, saleID).Scan(&id)
	return id, err
}

func (q *Queries) SaleIDForInvoice(ctx context.Context, workspaceID, invoiceID int64) (int64, error) {
	var id int64
	err := q.db.QueryRow(ctx, "SELECT sale_id FROM invoice_sales WHERE workspace_id = $1 AND invoice_id = $2", workspaceID, invoiceID).Scan(&id)
	return id, err
}

func (q *Queries) InvoiceStockPending(ctx context.Context, workspaceID, invoiceID int64) (bool, error) {
	var pending bool
	err := q.db.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM invoice_stock_fulfillment f
			JOIN invoice_items i ON i.workspace_id = f.workspace_id AND i.invoice_id = f.invoice_id
			JOIN products p ON p.workspace_id = i.workspace_id AND p.id = i.product_id
			WHERE f.workspace_id = $1 AND f.invoice_id = $2 AND f.fulfilled_at IS NULL AND p.kind = 'stock_tracked'
		)
	`, workspaceID, invoiceID).Scan(&pending)
	return pending, err
}

func (q *Queries) InvoiceBalanceReduction(ctx context.Context, workspaceID, invoiceID int64) (int64, error) {
	var amount int64
	err := q.db.QueryRow(ctx, `
		SELECT COALESCE(SUM(COALESCE(s.owed_reduction_minor, c.owed_reduction_minor)), 0)::bigint
		FROM sales_returns r
		LEFT JOIN sales_return_settlements s ON s.workspace_id = r.workspace_id AND s.sales_return_id = r.id
		LEFT JOIN invoice_credit_settlements c ON c.workspace_id = r.workspace_id AND c.sales_return_id = r.id
		WHERE r.workspace_id = $1 AND r.invoice_id = $2 AND r.status NOT IN ('draft', 'voided')
	`, workspaceID, invoiceID).Scan(&amount)
	return amount, err
}
